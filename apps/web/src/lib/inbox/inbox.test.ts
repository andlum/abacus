import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { bankConnection, bankTransaction, expense, inboxTask, type Expense } from "@/db/schema";
import { connectBank, matchBill, removeBankConnection, syncConnection, type BankDeps } from "../bank";
import { finishRelink } from "../bank-link";
import { submitReview } from "../card-review";
import { createExpense, editExpense, enterAmount, fixUnassigned, postDue, voidExpense } from "../expenses";
import { createTemplate } from "../templates";
import { fakePlaid, txn } from "../testing/fake-plaid";
import { agree, createWorld, type World } from "../testing/world";
import { post, read, resolve, type InboxTask } from "./index";

const FROM = "2027-03-01";
const TODAY = "2027-03-20";
const NOW = new Date("2027-03-20T15:00:00Z");

let w: World;
let fake: ReturnType<typeof fakePlaid>;
let bank: BankDeps;
let connectionId: string;
let cardId: string;

beforeEach(async () => {
  w = await createWorld();
  fake = fakePlaid();
  bank = { plaid: fake.plaid, key: randomBytes(32) };
  await agree(w, FROM, { rules: [{ scope: "household", rule: { kind: "even" } }] });
});

const open = () => w.db.select().from(inboxTask).where(isNull(inboxTask.resolvedAt));
const all = () => w.db.select().from(inboxTask);
const task = (over: Partial<InboxTask> = {}): InboxTask => ({
  key: "thing:1",
  kind: "bill_needs_amount",
  to: "group",
  title: "Water is waiting for its amount",
  link: { label: "Enter amount", href: "/expenses/1" },
  ...over,
});

const bill = (name = "Electricity", over: object = {}) =>
  createTemplate(w.db, w.alex, { name, amountCents: null, cadence: "monthly", dayOfMonth: 5, payerId: w.alex.id, startDate: FROM, ...over });
const waiting = async (name = "Electricity") => {
  await bill(name);
  const rows = await postDue(w.db, w.householdId, TODAY);
  return rows.find((r) => r.description === name)!;
};
// A manual expense split by income, with no income in force: it cannot be split.
const stuck = (description = "Dinner") =>
  createExpense(w.db, w.householdId, {
    kind: "manual",
    actor: w.sam,
    date: "2027-03-10",
    today: TODAY,
    description,
    category: "dining",
    totalCents: 9000,
    payerId: w.sam.id,
    rule: { kind: "income_proportional" },
  });
const keysOf = async () => (await open()).map((t) => t.key).sort();

async function connect() {
  const made = await connectBank(w.db, bank, w.alex, { publicToken: "alex", institutionName: "First Platypus Bank" }, FROM, NOW);
  connectionId = made.connection.id;
  cardId = made.accounts[0]!.id;
}

describe("post, resolve and read", () => {
  it("posting the same key twice leaves one open task with the newer words", async () => {
    await post(w.db, w.householdId, task());
    await post(w.db, w.householdId, task({ title: "Water (renamed) is waiting", detail: "Due 5 Mar" }));
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Water (renamed) is waiting", detail: "Due 5 Mar" });
  });

  it("resolve closes the task and keeps the row; resolving a key that is not open does nothing", async () => {
    await resolve(w.db, w.householdId, "nothing");
    await post(w.db, w.householdId, task());
    await resolve(w.db, w.householdId, "thing:1");
    await resolve(w.db, w.householdId, "thing:1");
    expect(await open()).toHaveLength(0);
    const rows = await all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.resolvedAt).not.toBeNull();
    // The same key can open again once it was closed.
    await post(w.db, w.householdId, task());
    expect(await open()).toHaveLength(1);
    expect(await all()).toHaveLength(2);
  });

  it("is New with one open task, Quiet with none, oldest first", async () => {
    expect(await read(w.db, w.alex)).toEqual({ tasks: [], count: 0, state: "quiet" });
    // Posted back to back, these can share an instant in PGlite; then key
    // order decides, so the order is the same on every run.
    await post(w.db, w.householdId, task({ key: "a", title: "First" }));
    await post(w.db, w.householdId, task({ key: "b", title: "Second" }));
    const view = await read(w.db, w.alex);
    expect(view).toMatchObject({ count: 2, state: "new" });
    expect(view.tasks.map((t) => t.title)).toEqual(["First", "Second"]);
    await resolve(w.db, w.householdId, "a");
    await resolve(w.db, w.householdId, "b");
    expect(await read(w.db, w.alex)).toMatchObject({ count: 0, state: "quiet" });
  });

  it("never shows a task for Sam to Alex, and shows a group task to both", async () => {
    await post(w.db, w.householdId, task({ key: "mine", to: { memberId: w.sam.id }, title: "For Sam" }));
    await post(w.db, w.householdId, task({ key: "ours", title: "For us" }));
    expect((await read(w.db, w.sam)).tasks.map((t) => t.title).sort()).toEqual(["For Sam", "For us"]);
    expect((await read(w.db, w.alex)).tasks.map((t) => t.title)).toEqual(["For us"]);
  });

  it("does not show another group's tasks", async () => {
    await post(w.db, w.householdId, task());
    const other = await createWorld();
    expect((await read(other.db, other.alex)).count).toBe(0);
  });

  it("leaves nothing behind when the transaction rolls back", async () => {
    await expect(
      w.db.transaction(async (tx) => {
        await post(tx, w.householdId, task());
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    expect(await open()).toHaveLength(0);
  });
});

describe("a bill waiting for its amount", () => {
  it("is posted once, to the group, by the insert", async () => {
    const b = await waiting();
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "bill_needs_amount",
      toMemberId: null,
      key: `expense:${b.templateLineageId}:${b.period}:needs_amount`,
      linkLabel: "Enter amount",
      linkHref: `/expenses/${b.id}`,
    });
    await postDue(w.db, w.householdId, TODAY);
    expect(await open()).toHaveLength(1);
  });

  it("is resolved by enterAmount", async () => {
    const b = await waiting();
    await enterAmount(w.db, w.sam, b.id, 12000);
    expect(await open()).toHaveLength(0);
  });

  it("is resolved by voiding the bill", async () => {
    const b = await waiting();
    expect((await read(w.db, w.alex)).tasks.map((t) => t.kind)).toEqual(["bill_needs_amount"]);
    await voidExpense(w.db, w.alex, b.id);
    expect(await read(w.db, w.alex)).toMatchObject({ tasks: [], count: 0, state: "quiet" });
    expect(await read(w.db, w.sam)).toMatchObject({ tasks: [], count: 0 });
  });

  it("is resolved by bank matching", async () => {
    await connect();
    const b = await waiting();
    const [t] = await w.db
      .insert(bankTransaction)
      .values({ householdId: w.householdId, connectionId, accountId: cardId, plaidTransactionId: "t1", date: "2027-03-12", amountCents: 12345, description: "Power Co" })
      .returning();
    await matchBill(w.db, w.alex, t!.id, b.id);
    expect(await open()).toHaveLength(0);
  });

  it("is resolved by card review", async () => {
    await connect();
    const b = await waiting();
    fake.hold("alex", txn("t1", { amount: 90, date: "2027-03-06", merchant_name: "Power Co" }));
    await submitReview(w.db, bank, w.alex, cardId, { items: [{ plaidTransactionId: "t1", tieTo: b.id }] }, NOW);
    expect((await w.db.select().from(expense).where(eq(expense.id, b.id)))[0]!.status).toBe("posted");
    expect(await open()).toHaveLength(0);
  });
});

describe("an expense whose split failed", () => {
  it("is posted once, to the group, with a link to the expense's page", async () => {
    const e = await stuck();
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "split_failed", toMemberId: null, key: `expense:${e.id}:split_failed` });
    expect(rows[0]!.linkHref).toBe(`/expenses/${e.id}`);
  });

  it("is resolved by fixUnassigned", async () => {
    const e = await stuck();
    await fixUnassigned(w.db, w.alex, e.id, TODAY);
    expect(await open()).toHaveLength(0);
  });

  it("is resolved by voiding", async () => {
    const e = await stuck();
    await voidExpense(w.db, w.alex, e.id);
    expect(await open()).toHaveLength(0);
  });

  it("follows an edit: resolved when the edit splits it, kept when it is still stuck", async () => {
    const e = await stuck();
    const edit = { date: e.date, description: "Dinner out", totalCents: 9000, payerId: e.payerId, category: "dining" };
    const still = await editExpense(w.db, w.sam, e.id, { ...edit, rule: { kind: "income_proportional" } }, TODAY);
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: `expense:${still.id}:split_failed`, title: "Dinner out could not be split" });
    await editExpense(w.db, w.sam, still.id, edit, TODAY);
    expect(await open()).toHaveLength(0);
  });
});

describe("a bank that needs signing in again", () => {
  it("is posted to the member who connected it, and resolved by a relink that works", async () => {
    await connect();
    fake.failNext("alex", "ITEM_LOGIN_REQUIRED");
    await syncConnection(w.db, bank, connectionId, NOW);
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "bank_relink", toMemberId: w.alex.id, key: `bank:${connectionId}:relink`, linkLabel: "Sign in again" });
    expect((await read(w.db, w.sam)).count).toBe(0);
    expect((await read(w.db, w.alex)).count).toBe(1);
    // Reported again: still one.
    fake.failNext("alex", "ITEM_LOGIN_REQUIRED");
    await syncConnection(w.db, bank, connectionId, NOW);
    expect(await open()).toHaveLength(1);
    await finishRelink(w.db, bank, w.alex, connectionId, NOW);
    expect(await open()).toHaveLength(0);
  });

  it("is resolved by the next sync that works", async () => {
    await connect();
    fake.failNext("alex", "ITEM_LOGIN_REQUIRED");
    await syncConnection(w.db, bank, connectionId, NOW);
    await syncConnection(w.db, bank, connectionId, NOW);
    expect((await w.db.select().from(bankConnection))[0]!.status).toBe("ok");
    expect(await open()).toHaveLength(0);
  });

  it("is resolved when the bank is disconnected", async () => {
    await connect();
    fake.failNext("alex", "ITEM_LOGIN_REQUIRED");
    await syncConnection(w.db, bank, connectionId, NOW);
    await removeBankConnection(w.db, bank, w.alex, connectionId);
    expect(await open()).toHaveLength(0);
  });
});

describe("the match test", () => {
  it("after a mixed run, open tasks match the waiting and unassigned expenses one for one", async () => {
    await connect();
    await bill("Electricity");
    await bill("Water");
    await bill("Gas");
    await bill("Internet");
    await postDue(w.db, w.householdId, TODAY);
    const byName = async (n: string) => (await w.db.select().from(expense).where(and(eq(expense.description, n), eq(expense.status, "needs_amount"))))[0]!;
    // Electricity and Water: entered directly. Gas and Internet stay waiting.
    // (Editing a bill that still has no amount fails on the table's
    // expense_total_present check, before the Inbox is touched.)
    await enterAmount(w.db, w.sam, (await byName("Electricity")).id, 8000);
    await enterAmount(w.db, w.sam, (await byName("Water")).id, 3000);
    // Manual expenses that cannot be split: one fixed, one voided, one edited, one left.
    const a = await stuck("A");
    const b = await stuck("B");
    const c = await stuck("C");
    await stuck("D");
    await fixUnassigned(w.db, w.alex, a.id, TODAY);
    await voidExpense(w.db, w.alex, b.id);
    await editExpense(w.db, w.sam, c.id, { date: c.date, description: "C2", totalCents: 9000, payerId: c.payerId, category: "dining", rule: { kind: "income_proportional" } }, TODAY);
    // Another bill, through bank matching and card review.
    await bill("Phone");
    await bill("Trash");
    await postDue(w.db, w.householdId, TODAY);
    const phone = await byName("Phone");
    const [t] = await w.db
      .insert(bankTransaction)
      .values({ householdId: w.householdId, connectionId, accountId: cardId, plaidTransactionId: "m1", date: "2027-03-12", amountCents: 7000, description: "Phone Co" })
      .returning();
    await matchBill(w.db, w.alex, t!.id, phone.id);
    const trash = await byName("Trash");
    fake.hold("alex", txn("r1", { amount: 30, date: "2027-03-06", merchant_name: "Bins" }));
    await submitReview(w.db, bank, w.alex, cardId, { items: [{ plaidTransactionId: "r1", tieTo: trash.id }] }, NOW);

    const keyOf = (e: Expense, kind: string) => `expense:${e.templateLineageId && e.period ? `${e.templateLineageId}:${e.period}` : e.id}:${kind}`;
    const rows = await w.db.select().from(expense);
    const expected = rows.flatMap((e) => (e.status === "needs_amount" ? [keyOf(e, "needs_amount")] : e.status === "unassigned" ? [keyOf(e, "split_failed")] : [])).sort();
    expect(expected).toHaveLength(4);
    expect(await keysOf()).toEqual(expected);
  });
});

describe("the boundary", () => {
  it("lets nothing outside lib/inbox and app/inbox import the store or the view", () => {
    const src = join(__dirname, "../..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name)) files.push(p);
      }
    };
    walk(src);
    const inside = (p: string) => p.startsWith(join(src, "lib/inbox") + "/") || p.startsWith(join(src, "app/inbox") + "/");
    const offenders = files.filter((p) => !inside(p) && /from\s+["'][^"']*lib\/inbox\/(store|view)(\.ts)?["']|from\s+["']\.{1,2}\/(?:[^"']*\/)?inbox\/(store|view)(\.ts)?["']/.test(readFileSync(p, "utf8")));
    expect(offenders).toEqual([]);
    expect(files.some((p) => p.endsWith("lib/inbox/store.ts"))).toBe(true);
  });
});

describe("the backfill migration", () => {
  it("posts the tasks the app would have", async () => {
    await connect();
    await waiting();
    await stuck();
    fake.failNext("alex", "ITEM_LOGIN_REQUIRED");
    await syncConnection(w.db, bank, connectionId, NOW);
    const before = (await open()).map(({ id: _i, postedAt: _p, updatedAt: _u, ...rest }) => rest).sort((a, b) => a.key.localeCompare(b.key));
    expect(before).toHaveLength(3);
    await w.db.delete(inboxTask);
    const migration = readFileSync(join(__dirname, "../../../drizzle/0034_inbox_backfill.sql"), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) await w.db.execute(sql.raw(statement));
    const after = (await open()).map(({ id: _i, postedAt: _p, updatedAt: _u, ...rest }) => rest).sort((a, b) => a.key.localeCompare(b.key));
    expect(after).toEqual(before);
  });
});
