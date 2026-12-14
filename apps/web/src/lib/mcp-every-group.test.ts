// /api/mcp for an agent token that reaches every group its person is in
// (docs/specs/2026-12-13-agent-token-every-group.md). Alex is in a household
// with Sam and, once Alex accepts an invitation, in a business too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import * as mcp from "@/app/api/mcp/route";
import { auditLog, expense, household, member, type Member } from "@/db/schema";
import { seedCategories } from "./categories";
import { createHousehold } from "./household-setup";
import { acceptInvitation, reinvite, removeMember } from "./membership";
import { createMcpToken, revokeMcpToken } from "./mcp-tokens";
import { resetMcpRateLimit } from "./mcp";
import { createWorld, type World } from "./testing/world";

let w: World;
let token: string;
let tokenId: string;

const alexSignsIn = { authUserId: "auth-alex", verifiedEmails: ["alex@example.com"] };

beforeEach(async () => {
  w = await createWorld();
  w.alex = (await w.db.update(member).set({ authUserId: "auth-alex" }).where(eq(member.id, w.alex.id)).returning())[0]!;
  (globalThis as { __abacusDb?: unknown }).__abacusDb = w.db;
  ({ token, row: { id: tokenId } } = await createMcpToken(w.db, w.alex, { name: "Everywhere agent", permission: "write" }));
  resetMcpRateLimit();
});

afterEach(() => {
  delete (globalThis as { __abacusDb?: unknown }).__abacusDb;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let nextId = 1;
const rpc = (method: string, params?: object) => ({ jsonrpc: "2.0", id: nextId++, method, ...(params ? { params } : {}) });

async function post(body: unknown, t: string = token) {
  const res = await mcp.POST(
    new Request("http://test/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
        authorization: `Bearer ${t}`,
      },
      body: JSON.stringify(body),
    }),
  );
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function callTool(name: string, args: object = {}, t: string = token) {
  const { status, json } = await post(rpc("tools/call", { name, arguments: args }), t);
  expect(status).toBe(200);
  const result = json.result as { isError?: boolean; content: { text: string }[] };
  return { isError: result.isError ?? false, text: result.content[0]!.text };
}

async function ok(name: string, args: object = {}, t: string = token) {
  const { isError, text } = await callTool(name, args, t);
  expect(isError, text).toBe(false);
  return JSON.parse(text);
}

async function refused(name: string, args: object = {}, t: string = token) {
  const { isError, text } = await callTool(name, args, t);
  expect(isError, text).toBe(true);
  return text;
}

const instructions = async (t: string = token) =>
  (await post(rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } }), t)).json
    .result.instructions as string;

const tools = async (t: string = token) =>
  (await post(rpc("tools/list"), t)).json.result.tools as { name: string; description: string; inputSchema: { properties?: object } }[];

// Alex is invited to a business in London and accepts.
async function joinBusiness(): Promise<{ biz: typeof household.$inferSelect; inBiz: Member }> {
  const [biz] = await w.db.insert(household).values({ name: "Alex Design LLC", kind: "business", timezone: "Europe/London" }).returning();
  await seedCategories(w.db, biz!.id, "business");
  const [invited] = await w.db.insert(member).values({ householdId: biz!.id, email: "alex@example.com", displayName: "Alex" }).returning();
  const inBiz = await acceptInvitation(w.db, alexSignsIn, invited!.id);
  return { biz: biz!, inBiz };
}

// Asking which group, as opposed to saying which group was used.
const ASKS = /which group (the|this) expense belongs to/i;

describe("an every-group token while its person is in one group", () => {
  it("works without group, as a one-group token does, and names the group in every result", async () => {
    const ctx = await ok("get_context");
    expect(ctx.group).toEqual({ id: w.householdId, name: "Test household", kind: "household", timezone: "America/New_York" });
    expect(ctx.you.id).toBe(w.alex.id);
    const added = await ok("add_expense", {
      description: "Groceries",
      totalCents: 10000,
      category: "groceries",
      payerId: w.alex.id,
      date: "2026-10-10",
    });
    expect(added.group).toEqual({ id: w.householdId, name: "Test household" });
    expect(added.expense.shares).toEqual({ [w.alex.id]: 5000, [w.sam.id]: 5000 });
    const listed = await ok("list_expenses", { month: "2026-10" });
    expect(listed.group).toEqual({ id: w.householdId, name: "Test household" });
    expect(listed.expenses).toHaveLength(1);
    expect((await ok("get_balance", { group: w.householdId })).group.id).toBe(w.householdId);
  });

  it("offers list_groups and a group argument on every other tool", async () => {
    const all = await tools();
    expect(all.map((t) => t.name).sort()).toEqual(
      ["add_expense", "edit_expense", "get_balance", "get_context", "list_attention", "list_expenses", "list_groups", "list_inbox", "preview_split", "void_expense"],
    );
    for (const t of all.filter((t) => t.name !== "list_groups")) expect(Object.keys(t.inputSchema.properties ?? {}), t.name).toContain("group");
    expect(await ok("list_groups")).toEqual({
      groups: [{ id: w.householdId, name: "Test household", kind: "household", memberId: w.alex.id }],
    });
  });

  it("does not tell the agent to ask which group, since there is only one", async () => {
    expect(await instructions()).toContain("list_groups");
    expect(await instructions()).not.toMatch(ASKS);
    for (const t of await tools()) expect(t.description, t.name).not.toMatch(ASKS);
  });
});

describe("an every-group token once its person joins a second group", () => {
  it("refuses a call without group, listing both groups by name and id", async () => {
    const { biz, inBiz } = await joinBusiness();
    for (const name of ["get_context", "list_attention", "get_balance"]) {
      const text = await refused(name);
      for (const s of ["Test household", w.householdId, "Alex Design LLC", biz.id]) expect(text, name).toContain(s);
    }
    expect(await ok("list_groups")).toEqual({
      groups: [
        { id: w.householdId, name: "Test household", kind: "household", memberId: w.alex.id },
        { id: biz.id, name: "Alex Design LLC", kind: "business", memberId: inBiz.id },
      ],
    });
    const ctx = await ok("get_context", { group: biz.id });
    expect(ctx.group).toMatchObject({ id: biz.id, name: "Alex Design LLC", kind: "business" });
    expect(ctx.you.id).toBe(inBiz.id);
    expect(ctx.members.map((m: { id: string }) => m.id)).toEqual([inBiz.id]);
  });

  it("tells the new group, in its activity log, that Alex has a token there, naming no other group", async () => {
    const { biz, inBiz } = await joinBusiness();
    const reaches = await w.db.select().from(auditLog).where(eq(auditLog.action, "mcp_token.reaches"));
    expect(reaches.map((e) => [e.householdId, e.actorMemberId, e.entityId, e.detail])).toEqual([
      [biz.id, inBiz.id, tokenId, { permission: "write" }],
    ]);
    expect(JSON.stringify(reaches)).not.toContain(w.householdId);
    expect(JSON.stringify(reaches)).not.toContain("Test household");
  });

  it("tells a group Alex starts, too, and says nothing for a revoked token", async () => {
    const reader = await createMcpToken(w.db, w.alex, { name: "Reader" });
    await revokeMcpToken(w.db, w.alex, reader.row.id);
    const mine = await createHousehold(
      w.db,
      { authUserId: "auth-alex", email: "alex@example.com" },
      { householdName: "Alex Design LLC", kind: "business", myName: "Alex", partnerName: "", partnerEmail: "", timezone: "Europe/London" },
      { openSignUp: true },
    );
    const reaches = await w.db.select().from(auditLog).where(eq(auditLog.action, "mcp_token.reaches"));
    expect(reaches.map((e) => [e.householdId, e.actorMemberId, e.entityId])).toEqual([[mine.householdId, mine.id, tokenId]]);
    expect((await ok("list_groups")).groups).toHaveLength(2);
  });

  it("tells the agent, in the instructions and the write tools, to ask which group when it is unclear", async () => {
    await joinBusiness();
    const text = await instructions();
    expect(text).toContain("Call list_groups first");
    expect(text).toMatch(/if what the person has said does not make clear which group the expense belongs to, ask them; never guess/);
    const described = Object.fromEntries((await tools()).map((t) => [t.name, t.description]));
    for (const name of ["add_expense", "edit_expense", "void_expense"]) expect(described[name], name).toMatch(ASKS);
  });

  it("refuses a group given by name, even the exact name of one of Alex's groups, listing names and ids", async () => {
    const { biz } = await joinBusiness();
    for (const group of ["Alex Design LLC", "Test household", "alex design llc"]) {
      const text = await refused("get_balance", { group });
      for (const s of ["Test household", w.householdId, "Alex Design LLC", biz.id]) expect(text, group).toContain(s);
    }
  });

  it("refuses a group Alex is not in, listing only Alex's groups", async () => {
    const { biz } = await joinBusiness();
    const [other] = await w.db.insert(household).values({ name: "Kim's flat" }).returning();
    const text = await refused("list_expenses", { group: other!.id, month: "2026-10" });
    expect(text).toContain(w.householdId);
    expect(text).toContain(biz.id);
    expect(text).not.toContain("Kim's flat");
    await refused("list_expenses", { group: "not-an-id", month: "2026-10" });
  });

  it("refuses a household payer sent to the business, and writes nothing", async () => {
    const { biz } = await joinBusiness();
    const before = (await w.db.select().from(expense)).length;
    await refused("add_expense", { group: biz.id, description: "Paper", totalCents: 2000, category: "supplies", payerId: w.sam.id });
    await refused("add_expense", { group: biz.id, description: "Paper", totalCents: 2000, category: "groceries", payerId: w.alex.id });
    expect((await w.db.select().from(expense)).length).toBe(before);
  });

  it("keeps each group's expenses apart, and works out today in each group's timezone", async () => {
    // 22:30 on the 14th in New York is 03:30 on the 15th in London.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-15T02:30:00Z"));
    const { biz, inBiz } = await joinBusiness();
    expect((await ok("get_context", { group: w.householdId })).today).toBe("2026-10-14");
    expect((await ok("get_context", { group: biz.id })).today).toBe("2026-10-15");

    const home = await ok("add_expense", {
      group: w.householdId,
      description: "Groceries",
      totalCents: 8000,
      category: "groceries",
      payerId: w.alex.id,
    });
    const work = await ok("add_expense", { group: biz.id, description: "Paper", totalCents: 2000, category: "supplies", payerId: inBiz.id });
    expect(home).toMatchObject({ group: { id: w.householdId, name: "Test household" }, expense: { date: "2026-10-14" } });
    expect(work).toMatchObject({ group: { id: biz.id, name: "Alex Design LLC" }, expense: { date: "2026-10-15" } });

    const inHome = await ok("list_expenses", { group: w.householdId, month: "2026-10" });
    const inWork = await ok("list_expenses", { group: biz.id, month: "2026-10" });
    expect(inHome.expenses.map((e: { id: string }) => e.id)).toEqual([home.expense.id]);
    expect(inWork.expenses.map((e: { id: string }) => e.id)).toEqual([work.expense.id]);
    expect(inWork.group).toEqual({ id: biz.id, name: "Alex Design LLC" });
  });

  it("edits and voids only in the group named", async () => {
    const { biz, inBiz } = await joinBusiness();
    const work = await ok("add_expense", { group: biz.id, description: "Paper", totalCents: 2000, category: "supplies", payerId: inBiz.id, date: "2026-10-10" });
    await refused("void_expense", { group: w.householdId, expenseId: work.expense.id });
    await refused("edit_expense", { group: w.householdId, expenseId: work.expense.id, totalCents: 3000 });
    const edited = await ok("edit_expense", { group: biz.id, expenseId: work.expense.id, totalCents: 3000 });
    expect(edited.group).toEqual({ id: biz.id, name: "Alex Design LLC" });
    const voided = await ok("void_expense", { group: biz.id, expenseId: edited.expense.id });
    expect(voided).toMatchObject({ group: { id: biz.id }, expense: { status: "void" } });
    const [entry] = await w.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "expense.voided"), eq(auditLog.householdId, biz.id)));
    expect(entry).toMatchObject({ actorMemberId: inBiz.id, actorTokenId: tokenId });
  });

  it("adds the same expense once per group, and a resent one once", async () => {
    const { biz, inBiz } = await joinBusiness();
    const bill = { description: "Electric bill", totalCents: 10000, category: "utilities", date: "2026-10-10" };
    const home = await ok("add_expense", { ...bill, group: w.householdId, payerId: w.alex.id });
    const work = await ok("add_expense", { ...bill, group: biz.id, payerId: inBiz.id });
    expect(work.expense.id).not.toBe(home.expense.id);
    expect(work).not.toHaveProperty("alreadyAdded");
    const again = await ok("add_expense", { ...bill, group: w.householdId, payerId: w.alex.id });
    expect(again).toMatchObject({ alreadyAdded: true, expense: { id: home.expense.id } });
    expect((await w.db.select().from(expense)).filter((e) => e.description === "Electric bill")).toHaveLength(2);
  });
});

describe("leaving and rejoining", () => {
  it("keeps the other group when Alex is removed from one, answers 401 when none is left, and works again once Alex is back", async () => {
    const { biz, inBiz } = await joinBusiness();
    await removeMember(w.db, w.sam, w.alex.id);
    expect(await ok("list_groups")).toEqual({ groups: [{ id: biz.id, name: "Alex Design LLC", kind: "business", memberId: inBiz.id }] });
    expect((await ok("get_balance")).group.id).toBe(biz.id);

    // Alex leaves the business: a second member removes Alex there.
    const [jordan] = await w.db
      .insert(member)
      .values({ householdId: biz.id, email: "jordan@example.com", displayName: "Jordan", linkedAt: new Date() })
      .returning();
    await removeMember(w.db, jordan!, inBiz.id);
    expect((await post(rpc("tools/list"))).status).toBe(401);

    await reinvite(w.db, w.sam, w.alex.id, "alex@example.com");
    await acceptInvitation(w.db, alexSignsIn, w.alex.id);
    expect((await ok("list_groups")).groups.map((g: { id: string }) => g.id)).toEqual([w.householdId]);
  });

  it("ends everywhere when revoked from either group, and both logs say so", async () => {
    const { biz, inBiz } = await joinBusiness();
    await revokeMcpToken(w.db, inBiz, tokenId);
    expect((await post(rpc("tools/list"))).status).toBe(401);
    const revoked = await w.db.select().from(auditLog).where(eq(auditLog.action, "mcp_token.revoked"));
    expect(revoked.map((e) => [e.householdId, e.actorMemberId, e.entityId]).sort()).toEqual(
      [
        [w.householdId, w.alex.id, tokenId],
        [biz.id, inBiz.id, tokenId],
      ].sort(),
    );
  });
});

describe("under the local sign-in stand-in", () => {
  it("reaches a group the person creates at /groups/new", async () => {
    const samsToken = (await createMcpToken(w.db, w.sam, { name: "Sam's agent" })).token;
    const studio = await createHousehold(
      w.db,
      { authUserId: null, email: "sam@example.com" },
      { householdName: "Sam's Studio", kind: "business", myName: "Sam", partnerName: "", partnerEmail: "", timezone: "Europe/London" },
      { openSignUp: true },
    );
    expect((await ok("list_groups", {}, samsToken)).groups.map((g: { id: string }) => g.id)).toEqual([w.householdId, studio.householdId]);
    const reaches = await w.db.select().from(auditLog).where(eq(auditLog.action, "mcp_token.reaches"));
    expect(reaches.map((e) => [e.householdId, e.actorMemberId])).toEqual([[studio.householdId, studio.id]]);
  });

  it("finds the person's groups by email when no account is linked, and never a row linked to an account", async () => {
    // Sam has no account: createWorld marks the row joined with linked_at alone.
    const samsToken = (await createMcpToken(w.db, w.sam, { name: "Sam's agent" })).token;
    const [biz] = await w.db.insert(household).values({ name: "Sam's Studio", kind: "business" }).returning();
    const [samInBiz] = await w.db
      .insert(member)
      .values({ householdId: biz!.id, email: "sam@example.com", displayName: "Sam", linkedAt: new Date() })
      .returning();
    // A row with Sam's address that a real account took up is not the stand-in's Sam.
    const [elsewhere] = await w.db.insert(household).values({ name: "Elsewhere" }).returning();
    await w.db.insert(member).values({ householdId: elsewhere!.id, email: "sam@example.com", displayName: "Sam", authUserId: "auth-someone" });

    expect(await ok("list_groups", {}, samsToken)).toEqual({
      groups: [
        { id: w.householdId, name: "Test household", kind: "household", memberId: w.sam.id },
        { id: biz!.id, name: "Sam's Studio", kind: "business", memberId: samInBiz!.id },
      ],
    });
  });
});
