import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { auditLog, household, mcpToken, member } from "@/db/schema";
import { createApiToken, memberForToken } from "./api-tokens";
import {
  authenticateMcpToken,
  createMcpToken,
  listMcpTokens,
  MAX_LIVE_MCP_TOKENS,
  revokeMcpToken,
} from "./mcp-tokens";
import { createWorld, oneGroupMcpToken, type World } from "./testing/world";

let w: World;
beforeEach(async () => {
  w = await createWorld();
  // Alex has signed in with an account; Sam's row has none linked yet.
  w.alex = (await w.db.update(member).set({ authUserId: "auth-alex" }).where(eq(member.id, w.alex.id)).returning())[0]!;
});

const reader = { name: "Receipts agent" };

// Alex's row in a second group, a business.
async function alexInBusiness() {
  const [biz] = await w.db.insert(household).values({ name: "Corner Bakery", kind: "business" }).returning();
  const [row] = await w.db
    .insert(member)
    .values({ householdId: biz!.id, email: w.alex.email, displayName: "Alex", authUserId: w.alex.authUserId, linkedAt: new Date() })
    .returning();
  return row!;
}

describe("agent tokens", () => {
  it("are shown once as abm_ and 43 characters, and stored only as a hash", async () => {
    const { token, row } = await createMcpToken(w.db, w.alex, reader);
    expect(token).toMatch(/^abm_[A-Za-z0-9_-]{43}$/);
    expect(row).toMatchObject({
      name: "Receipts agent",
      permission: "read",
      reach: "all",
      authUserId: "auth-alex",
      memberId: w.alex.id,
      householdId: w.householdId,
    });
    const [stored] = await w.db.select().from(mcpToken);
    expect(stored!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(token.slice(4));
  });

  it("need a name of 80 characters or fewer", async () => {
    await expect(createMcpToken(w.db, w.alex, { ...reader, name: "  " })).rejects.toThrow(/name/);
    await createMcpToken(w.db, w.alex, { ...reader, name: "x".repeat(80) });
    await expect(createMcpToken(w.db, w.alex, { ...reader, name: "x".repeat(81) })).rejects.toThrow("keep it to 80 characters or fewer");
  });

  it(`are capped at ${MAX_LIVE_MCP_TOKENS} live per person, and a revoked one frees a place`, async () => {
    const made = await Promise.all(
      Array.from({ length: MAX_LIVE_MCP_TOKENS }, (_, i) => createMcpToken(w.db, w.alex, { ...reader, name: `agent ${i}` })),
    );
    await expect(createMcpToken(w.db, w.alex, reader)).rejects.toThrow(/at most/);
    // Sam has a cap of his own.
    await createMcpToken(w.db, w.sam, reader);
    await revokeMcpToken(w.db, w.alex, made[0]!.row.id);
    await createMcpToken(w.db, w.alex, reader);
  });

  it("list a one-group token in its group only, and one that reaches every group in each of its person's groups", async () => {
    const mine = await createMcpToken(w.db, w.alex, reader);
    const old = await oneGroupMcpToken(w.db, w.alex, { ...reader, name: "Old household agent" });
    await createMcpToken(w.db, w.sam, { ...reader, name: "Sam's agent" });
    const business = await alexInBusiness();
    await oneGroupMcpToken(w.db, business, { ...reader, name: "Old bakery agent" });
    await revokeMcpToken(w.db, w.alex, mine.row.id);

    const listed = await listMcpTokens(w.db, w.alex);
    expect(listed.map((t) => [t.name, t.reach])).toEqual([
      ["Old household agent", "group"],
      ["Receipts agent", "all"],
    ]);
    expect(listed.find((t) => t.id === mine.row.id)!.revokedAt).not.toBeNull();
    expect(listed[0]).not.toHaveProperty("tokenHash");
    expect((await listMcpTokens(w.db, business)).map((t) => t.name)).toEqual(["Old bakery agent", "Receipts agent"]);
    expect((await listMcpTokens(w.db, w.sam)).map((t) => t.name)).toEqual(["Sam's agent"]);
    expect(old.row.reach).toBe("group");
  });

  it("list, under the stand-in, the tokens of rows with the same email and no account", async () => {
    const samsToken = await createMcpToken(w.db, w.sam, reader);
    expect(samsToken.row.authUserId).toBeNull();
    const [biz] = await w.db.insert(household).values({ name: "Corner Bakery", kind: "business" }).returning();
    const [samInBiz] = await w.db.insert(member).values({ householdId: biz!.id, email: w.sam.email, displayName: "Sam", linkedAt: new Date() }).returning();
    expect((await listMcpTokens(w.db, samInBiz!)).map((t) => t.id)).toEqual([samsToken.row.id]);
    // Alex has an account, so Alex's rows never see Sam's stand-in tokens, nor the reverse.
    expect(await listMcpTokens(w.db, w.alex)).toEqual([]);
  });

  it("can be revoked by their owner only, once", async () => {
    const { token, row } = await createMcpToken(w.db, w.alex, reader);
    await expect(revokeMcpToken(w.db, w.sam, row.id)).rejects.toThrow(/no such token/);
    const old = await oneGroupMcpToken(w.db, w.alex, reader);
    await expect(revokeMcpToken(w.db, await alexInBusiness(), old.row.id)).rejects.toThrow(/no such token/);
    await expect(revokeMcpToken(w.db, w.alex, "not-an-id")).rejects.toThrow(/no such token/);
    expect(await authenticateMcpToken(w.db, token)).not.toBeNull();
    await revokeMcpToken(w.db, w.alex, row.id);
    await expect(revokeMcpToken(w.db, w.alex, row.id)).rejects.toThrow(/already/);
  });
});

describe("authenticateMcpToken", () => {
  it("finds the member and token, and records when it was last used", async () => {
    const { token, row } = await createMcpToken(w.db, w.alex, { name: "Bookkeeper" });
    expect(row.lastUsedAt).toBeNull();
    const found = await authenticateMcpToken(w.db, token);
    expect(found?.members.map((m) => m.id)).toEqual([w.alex.id]);
    expect(found?.token).toMatchObject({ id: row.id, permission: "read", householdId: w.householdId });
    const [listed] = await listMcpTokens(w.db, w.alex);
    expect(listed!.lastUsedAt).not.toBeNull();
  });

  it("still accepts a propose token made before agents could only read", async () => {
    const { token, row } = await createMcpToken(w.db, w.alex, reader);
    await w.db.update(mcpToken).set({ permission: "propose" }).where(eq(mcpToken.id, row.id));
    expect((await authenticateMcpToken(w.db, token))?.token).toMatchObject({ id: row.id, permission: "propose" });
  });

  it("is made read-only unless write is asked for", async () => {
    expect((await createMcpToken(w.db, w.alex, { name: "Reader" })).row.permission).toBe("read");
    const { token, row } = await createMcpToken(w.db, w.alex, { name: "Bookkeeper", permission: "write" });
    expect(row.permission).toBe("write");
    expect((await authenticateMcpToken(w.db, token))?.token.permission).toBe("write");
  });

  it("can be stored as write, and the database refuses a made-up permission", async () => {
    const { row } = await createMcpToken(w.db, w.alex, reader);
    await w.db.update(mcpToken).set({ permission: "write" }).where(eq(mcpToken.id, row.id));
    await expect(w.db.update(mcpToken).set({ permission: "admin" as "write" }).where(eq(mcpToken.id, row.id))).rejects.toThrow();
    const [stored] = await w.db.select().from(mcpToken).where(eq(mcpToken.id, row.id));
    expect(stored!.permission).toBe("write");
  });

  it("writes when it was last used at most once a minute", async () => {
    const { token } = await createMcpToken(w.db, w.alex, reader);
    await authenticateMcpToken(w.db, token);
    const [first] = await listMcpTokens(w.db, w.alex);
    await new Promise((r) => setTimeout(r, 5));
    await authenticateMcpToken(w.db, token);
    const [second] = await listMcpTokens(w.db, w.alex);
    expect(second!.lastUsedAt).toEqual(first!.lastUsedAt);
  });

  it("accepts a member joined under the local sign-in stand-in, which marks linked_at and no account", async () => {
    // createWorld marks Sam joined as e2e/reset-db.ts does: linked_at only.
    expect(w.sam).toMatchObject({ authUserId: null, linkedAt: expect.any(Date) });
    const { token } = await createMcpToken(w.db, w.sam, reader);
    expect((await authenticateMcpToken(w.db, token))?.members.map((m) => m.id)).toEqual([w.sam.id]);
  });

  it("refuses a token whose member has never joined", async () => {
    const { token } = await createMcpToken(w.db, w.sam, reader);
    await w.db.update(member).set({ linkedAt: null }).where(eq(member.id, w.sam.id));
    expect(await authenticateMcpToken(w.db, token)).toBeNull();
  });

  it("refuses a token whose member's invitation was cancelled, however the row is marked", async () => {
    const { token } = await createMcpToken(w.db, w.alex, reader);
    const { token: samToken } = await createMcpToken(w.db, w.sam, reader);
    await w.db.update(member).set({ inviteCancelledAt: new Date() });
    expect(await authenticateMcpToken(w.db, token)).toBeNull();
    expect(await authenticateMcpToken(w.db, samToken)).toBeNull();
  });

  it("refuses a revoked, unknown, malformed or empty token", async () => {
    const { token, row } = await createMcpToken(w.db, w.alex, reader);
    expect(await authenticateMcpToken(w.db, "abm_" + "x".repeat(43))).toBeNull();
    expect(await authenticateMcpToken(w.db, "garbage")).toBeNull();
    expect(await authenticateMcpToken(w.db, "")).toBeNull();
    await revokeMcpToken(w.db, w.alex, row.id);
    expect(await authenticateMcpToken(w.db, token)).toBeNull();
  });

  it("refuses a device token, and the device path refuses an agent token", async () => {
    const device = await createApiToken(w.db, w.alex, "phone");
    const agent = await createMcpToken(w.db, w.alex, reader);
    expect(await authenticateMcpToken(w.db, device.token)).toBeNull();
    expect(await memberForToken(w.db, agent.token)).toBeNull();
    // Even with the other prefix, the hash names no row in the other table.
    expect(await authenticateMcpToken(w.db, "abm_" + device.token.slice(4))).toBeNull();
    expect(await memberForToken(w.db, "abk_" + agent.token.slice(4))).toBeNull();
  });
});

describe("audit", () => {
  it("records making and revoking a token, with its permission and never the token", async () => {
    const { token, row } = await createMcpToken(w.db, w.alex, { name: "Bookkeeper" });
    await revokeMcpToken(w.db, w.alex, row.id);
    const entries = await w.db.select().from(auditLog).where(eq(auditLog.entityType, "mcp_token"));
    expect(entries.map((e) => [e.action, e.actorMemberId, e.entityId, e.detail])).toEqual([
      ["mcp_token.created", w.alex.id, row.id, { permission: "read", reach: "all" }],
      ["mcp_token.revoked", w.alex.id, row.id, { permission: "read" }],
    ]);
    expect(JSON.stringify(entries)).not.toContain(token);
  });

  it("records making and revoking an every-group token in each of its person's groups, by their member there", async () => {
    const business = await alexInBusiness();
    const { row } = await createMcpToken(w.db, w.alex, { name: "Bookkeeper", permission: "write" });
    await revokeMcpToken(w.db, business, row.id);
    const entries = await w.db.select().from(auditLog).where(eq(auditLog.entityType, "mcp_token"));
    const sorted = (rows: unknown[][]) => rows.map((r) => JSON.stringify(r)).sort();
    expect(sorted(entries.map((e) => [e.action, e.householdId, e.actorMemberId]))).toEqual(
      sorted([
        ["mcp_token.created", w.householdId, w.alex.id],
        ["mcp_token.created", business.householdId, business.id],
        ["mcp_token.revoked", w.householdId, w.alex.id],
        ["mcp_token.revoked", business.householdId, business.id],
      ]),
    );
    // No entry names the other group.
    for (const e of entries) {
      const other = e.householdId === w.householdId ? business.householdId : w.householdId;
      expect(JSON.stringify(e)).not.toContain(other);
    }
  });

  it("is counted against the member who made it", async () => {
    const business = await alexInBusiness();
    await Promise.all(Array.from({ length: MAX_LIVE_MCP_TOKENS }, (_, i) => createMcpToken(w.db, w.alex, { ...reader, name: `agent ${i}` })));
    await expect(createMcpToken(w.db, w.alex, reader)).rejects.toThrow(/at most/);
    await createMcpToken(w.db, business, reader);
  });

});

describe("migration 0032", () => {
  it("marks every token made before it as reaching its one group, and leaves no default for new ones", async () => {
    // Back to the table as it was, with a token made the old way.
    for (const undo of ["alter table mcp_token drop constraint mcp_token_reach", "drop index mcp_token_auth_user_id", "alter table mcp_token drop column reach", "alter table mcp_token drop column auth_user_id"]) {
      await w.db.execute(sql.raw(undo));
    }
    await w.db.execute(
      sql`insert into mcp_token (member_id, household_id, name, permission, token_hash) values (${w.alex.id}, ${w.householdId}, 'Old agent', 'write', ${"a".repeat(64)})`,
    );
    for (const step of readFileSync("./drizzle/0032_agent_token_every_group.sql", "utf8").split("--> statement-breakpoint")) {
      await w.db.execute(sql.raw(step));
    }
    const [old] = await w.db.select().from(mcpToken);
    expect(old).toMatchObject({ name: "Old agent", reach: "group", authUserId: null, permission: "write" });
    await expect(
      w.db.execute(
        sql`insert into mcp_token (member_id, household_id, name, permission, token_hash) values (${w.alex.id}, ${w.householdId}, 'New', 'read', ${"b".repeat(64)})`,
      ),
    ).rejects.toThrow();
    await expect(w.db.update(mcpToken).set({ reach: "some" as "all" })).rejects.toThrow();
  });
});

