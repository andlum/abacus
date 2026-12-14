import { redirect } from "next/navigation";

// This used to be its own page, then a card on Home. It is the Inbox now.
export default function Moved() {
  redirect("/?inbox=open");
}
