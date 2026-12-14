import { route } from "@/lib/api";
import { read } from "@/lib/inbox";

export const dynamic = "force-dynamic";

// What needs the token's member to act: tasks for the whole group and tasks
// for them alone, oldest first.
export const GET = route(async ({ db, me }) => read(db, me));
