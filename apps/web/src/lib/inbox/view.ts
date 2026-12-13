// What a person sees: the open tasks as they read them, the count, and
// whether the button is Quiet or New.
import type { InboxTaskRow } from "../../db/schema.ts";
import type { InboxItem, InboxKind, InboxView } from "./index.ts";

export function viewOf(rows: InboxTaskRow[]): InboxView {
  const tasks: InboxItem[] = rows.map((r) => ({
    key: r.key,
    kind: r.kind as InboxKind,
    title: r.title,
    detail: r.detail,
    link: { label: r.linkLabel, href: r.linkHref },
    postedAt: r.postedAt.toISOString(),
  }));
  return { tasks, count: tasks.length, state: tasks.length > 0 ? "new" : "quiet" };
}
