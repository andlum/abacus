// Tokens for agents. A token belongs to a person: it reaches every group
// they are in, worked out on each call, and acts for their member in each
// (`reach` all). Tokens made before that reach their maker's one group
// (`reach` group) and keep working until revoked. A `read` token only reads.
// A `write` token can also add, edit and void expenses, at once, as its
// member. A `propose` token is from when an agent's writes waited for a
// person to confirm them; it only reads, since its owner agreed to proposals
// and not to writes. As with device tokens (api-tokens.ts), the token is
// shown once and only its SHA-256 is kept. The two kinds never stand in for
// each other: each looks only for its own prefix, in its own table.
import { and, asc, count, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { UserError } from "@abacus/core/errors";
import { isUuid } from "./ids.ts";
import { mcpToken, member, type McpToken, type Member } from "../db/schema.ts";
import type { Db } from "../db/types.ts";
import { hashToken, newToken, tokenMember } from "./api-tokens.ts";
import { writeAudit } from "./audit.ts";

const TOKEN = /^abm_[A-Za-z0-9_-]{43}$/;
const MAX_NAME = 80;

// The most unrevoked agent tokens one person can make from one group.
export const MAX_LIVE_MCP_TOKENS = 10;

export type McpTokenListing = Omit<McpToken, "tokenHash">;

// Whether a token may add, edit and void expenses. Only `write`: an old
// `propose` token reads.
export const canWrite = (t: Pick<McpToken, "permission">) => t.permission === "write";

const { tokenHash: _hash, ...listed } = getTableColumns(mcpToken);

// Who a person is, across their member rows: their account, or, under the
// local sign-in stand-in where nobody has one, their email (as whoIsAsking
// in session.ts). A row an account has taken up is never the stand-in's.
type Person = { authUserId: string | null; email: string };

const rowsOf = (p: Person) => (p.authUserId ? eq(member.authUserId, p.authUserId) : and(isNull(member.authUserId), eq(member.email, p.email)));

// Rows that count as being in the group: as tokenMember, joined (an account
// linked, or linked_at under the stand-in), not removed, not cancelled.
const joined = and(or(isNotNull(member.authUserId), isNotNull(member.linkedAt)), isNull(member.inviteCancelledAt), isNull(member.removedAt));

// The person's member rows in every group they are in, oldest first.
async function groupsOf(db: Db, p: Person): Promise<Member[]> {
  return db
    .select()
    .from(member)
    .where(and(rowsOf(p), joined))
    .orderBy(asc(member.createdAt), asc(member.id));
}

// The groups an entry about this person's every-group token is written in:
// each one they are in, and always the one they are working in.
async function auditRows(db: Db, actor: Member): Promise<Member[]> {
  const rows = await groupsOf(db, actor);
  return rows.some((r) => r.id === actor.id) ? rows : [actor, ...rows];
}

// Every-group tokens that belong to the person behind this member row.
const ownedBy = (actor: Person): SQL =>
  actor.authUserId
    ? and(eq(mcpToken.reach, "all"), eq(mcpToken.authUserId, actor.authUserId))!
    : and(
        eq(mcpToken.reach, "all"),
        isNull(mcpToken.authUserId),
        inArray(mcpToken.memberId, sql`(select ${member.id} from ${member} where ${rowsOf(actor)})`),
      )!;

// A one-group token made by this member row, in its group.
const madeHere = (actor: Member): SQL =>
  and(eq(mcpToken.reach, "group"), eq(mcpToken.memberId, actor.id), eq(mcpToken.householdId, actor.householdId))!;

export async function createMcpToken(
  db: Db,
  actor: Member,
  input: { name: string; permission?: "read" | "write" },
): Promise<{ token: string; row: McpTokenListing }> {
  const label = input.name.trim();
  if (!label) throw new UserError("give the token a name, such as the agent it is for");
  if (label.length > MAX_NAME) throw new UserError(`that name is too long; keep it to ${MAX_NAME} characters or fewer`);
  const token = newToken("abm");
  const row = await db.transaction(async (tx) => {
    // One at a time per person, so two requests cannot both see room for one more.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"abacus.mcp-tokens." + actor.id}))`);
    const [live] = await tx
      .select({ n: count() })
      .from(mcpToken)
      .where(and(eq(mcpToken.memberId, actor.id), isNull(mcpToken.revokedAt)));
    if (live!.n >= MAX_LIVE_MCP_TOKENS) {
      throw new UserError(`you can have at most ${MAX_LIVE_MCP_TOKENS} agent tokens; revoke one you no longer use first`);
    }
    const [row] = await tx
      .insert(mcpToken)
      .values({
        memberId: actor.id,
        householdId: actor.householdId,
        name: label,
        permission: input.permission === "write" ? "write" : "read",
        reach: "all",
        authUserId: actor.authUserId,
        tokenHash: hashToken(token),
      })
      .returning(listed);
    // One entry in each of the person's groups, naming none of the others.
    for (const here of await auditRows(tx, actor)) {
      await writeAudit(tx, {
        householdId: here.householdId,
        actor: { kind: "member", memberId: here.id },
        action: "mcp_token.created",
        entity: { type: "mcp_token", id: row!.id },
        detail: { permission: row!.permission, reach: "all" },
      });
    }
    return row!;
  });
  return { token, row };
}

// The person's own tokens, newest first: those that reach every group, seen
// from any of their groups, and their one-group tokens for this group.
// Nobody else in the group sees them here.
export async function listMcpTokens(db: Db, actor: Member): Promise<McpTokenListing[]> {
  return db
    .select(listed)
    .from(mcpToken)
    .where(or(madeHere(actor), ownedBy(actor)))
    .orderBy(desc(mcpToken.createdAt), desc(mcpToken.id));
}

// Only the token's owner can revoke it: a one-group token from its group,
// one that reaches every group from any of them. Either ends it everywhere.
export async function revokeMcpToken(db: Db, actor: Member, tokenId: string): Promise<void> {
  if (!isUuid(tokenId)) throw new UserError("there is no such token");
  const mine = and(eq(mcpToken.id, tokenId), or(madeHere(actor), ownedBy(actor)));
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(mcpToken)
      .set({ revokedAt: new Date() })
      .where(and(mine, isNull(mcpToken.revokedAt)))
      .returning(listed);
    if (!row) {
      // Nothing changed: say whether the token is unknown or already revoked.
      const [known] = await tx.select({ id: mcpToken.id }).from(mcpToken).where(mine);
      throw new UserError(known ? "that token is already revoked" : "there is no such token");
    }
    for (const here of row.reach === "all" ? await auditRows(tx, actor) : [actor]) {
      await writeAudit(tx, {
        householdId: here.householdId,
        actor: { kind: "member", memberId: here.id },
        action: "mcp_token.revoked",
        entity: { type: "mcp_token", id: tokenId },
        detail: { permission: row.permission },
      });
    }
  });
}

// Called in the transaction that puts a person in a group (acceptInvitation,
// createHousehold): their every-group tokens reach it from the next call, so
// the group's log says so now, one entry per live token, naming no other
// group. Nothing for a row that has not joined: no token reaches it.
export async function noteTokensReach(tx: Db, joinedRow: Member): Promise<void> {
  if ((joinedRow.authUserId === null && joinedRow.linkedAt === null) || joinedRow.removedAt || joinedRow.inviteCancelledAt) return;
  const live = await tx
    .select({ id: mcpToken.id, permission: mcpToken.permission })
    .from(mcpToken)
    .where(and(ownedBy(joinedRow), isNull(mcpToken.revokedAt)))
    .orderBy(asc(mcpToken.createdAt), asc(mcpToken.id));
  for (const t of live) {
    await writeAudit(tx, {
      householdId: joinedRow.householdId,
      actor: { kind: "member", memberId: joinedRow.id },
      action: "mcp_token.reaches",
      entity: { type: "mcp_token", id: t.id },
      detail: { permission: t.permission },
    });
  }
}

// The token behind a bearer token and the member rows it acts as, one per
// group it reaches: for a one-group token, its member, if still in the
// token's group; for one that reaches every group, the person's row in each
// group they are in now. Null for any token that is unknown, malformed,
// revoked, or reaches no group. Joined is either marker: an account linked
// by accepting an invitation or founding the group (both set), or
// `linked_at` alone, which is how the local sign-in stand-in marks it
// (e2e/reset-db.ts). A cancelled invitation never counts. Marks the token as
// used, at most once a minute.
export async function authenticateMcpToken(db: Db, bearer: string): Promise<{ members: Member[]; token: McpTokenListing } | null> {
  if (!TOKEN.test(bearer)) return null;
  const [found] = await db
    .select({ maker: member, token: listed })
    .from(mcpToken)
    .innerJoin(member, eq(member.id, mcpToken.memberId))
    .where(and(eq(mcpToken.tokenHash, hashToken(bearer)), isNull(mcpToken.revokedAt)));
  if (!found) return null;
  const members =
    found.token.reach === "all"
      ? await groupsOf(db, { authUserId: found.token.authUserId, email: found.maker.email })
      : (await db.select({ member }).from(mcpToken).innerJoin(member, tokenMember(mcpToken)).where(eq(mcpToken.id, found.token.id))).map(
          (r) => r.member,
        );
  if (members.length === 0) return null;
  const now = new Date();
  const [touched] = await db
    .update(mcpToken)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(mcpToken.id, found.token.id),
        or(isNull(mcpToken.lastUsedAt), lt(mcpToken.lastUsedAt, new Date(now.getTime() - 60_000))),
      ),
    )
    .returning({ lastUsedAt: mcpToken.lastUsedAt });
  return { members, token: touched ? { ...found.token, lastUsedAt: touched.lastUsedAt } : found.token };
}
