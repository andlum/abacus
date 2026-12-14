// The inbox_task table: one open row per key per group. Resolved rows stay.
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { inboxTask, type InboxTaskRow } from "../../db/schema.ts";
import type { Db } from "../../db/types.ts";
import type { InboxTask } from "./index.ts";

export async function upsertOpen(tx: Db, householdId: string, task: InboxTask): Promise<void> {
  const words = {
    kind: task.kind,
    toMemberId: task.to === "group" ? null : task.to.memberId,
    title: task.title,
    detail: task.detail ?? null,
    linkLabel: task.link.label,
    linkHref: task.link.href,
  };
  await tx
    .insert(inboxTask)
    // clock_timestamp, not now(): tasks posted in one transaction (postDue
    // catching up several months) keep the order they were posted in.
    .values({ householdId, key: task.key, ...words, postedAt: sql`clock_timestamp()` })
    .onConflictDoUpdate({
      target: [inboxTask.householdId, inboxTask.key],
      targetWhere: isNull(inboxTask.resolvedAt),
      set: { ...words, updatedAt: sql`now()` },
    });
}

export async function closeOpen(tx: Db, householdId: string, key: string): Promise<void> {
  await tx
    .update(inboxTask)
    .set({ resolvedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(inboxTask.householdId, householdId), eq(inboxTask.key, key), isNull(inboxTask.resolvedAt)));
}

// The open tasks for the whole group and for one member, oldest first. Two
// posted in the same instant come in key order, so the list never shuffles.
export async function openFor(db: Db, householdId: string, memberId: string): Promise<InboxTaskRow[]> {
  return db
    .select()
    .from(inboxTask)
    .where(
      and(
        eq(inboxTask.householdId, householdId),
        isNull(inboxTask.resolvedAt),
        or(isNull(inboxTask.toMemberId), eq(inboxTask.toMemberId, memberId)),
      ),
    )
    .orderBy(asc(inboxTask.postedAt), asc(inboxTask.key));
}
