// The Inbox: what needs a person to act, in one place. Features call `post`
// and `resolve` inside the transaction that changes the thing; the header's
// button, GET /api/v1/inbox and the MCP tool `list_inbox` call `read`. This is
// the only file the rest of the app imports (inbox.test.ts keeps it so).
//
// A thing goes in only if all three hold:
//   1. Something is stuck or wrong until a person acts.
//   2. There is one clear way out, and a link can lead to it.
//   3. The app can tell when it is dealt with, so code can call `resolve`.
// Anything that only says something happened is a notification, not a task.
import type { Member } from "../../db/schema.ts";
import type { Db } from "../../db/types.ts";
import { closeOpen, openFor, upsertOpen } from "./store.ts";
import { viewOf } from "./view.ts";

// Every kind of task. Adding one is a change to this list, so a reviewer can
// apply the test above.
export const INBOX_KINDS = ["bill_needs_amount", "split_failed", "bank_relink"] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export type InboxTask = {
  // Names the thing, so posting again updates the task instead of adding a
  // second one: "expense:<lineage>:<period>:needs_amount".
  key: string;
  kind: InboxKind;
  // The whole group, or one member.
  to: "group" | { memberId: string };
  title: string;
  detail?: string;
  // The way out.
  link: { label: string; href: string };
};

export type InboxItem = {
  key: string;
  kind: InboxKind;
  title: string;
  detail: string | null;
  link: { label: string; href: string };
  // ISO instant; the list is oldest first.
  postedAt: string;
};

export type InboxView = {
  tasks: InboxItem[];
  count: number;
  state: "quiet" | "new";
};

// Opens a task, or updates the open one with the same key in place. Takes the
// transaction, so a rollback takes the task with it.
export async function post(tx: Db, householdId: string, task: InboxTask): Promise<void> {
  if (!(INBOX_KINDS as readonly string[]).includes(task.kind)) throw new Error(`unknown inbox kind ${task.kind}`);
  await upsertOpen(tx, householdId, task);
}

// Closes the open task with this key. Does nothing if none is open.
export async function resolve(tx: Db, householdId: string, key: string): Promise<void> {
  await closeOpen(tx, householdId, key);
}

// What `me` has to act on: tasks for the whole group and tasks for them alone.
export async function read(db: Db, me: Pick<Member, "id" | "householdId">): Promise<InboxView> {
  return viewOf(await openFor(db, me.householdId, me.id));
}
