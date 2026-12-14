"use client";

import { Inbox } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import type { InboxView } from "@/lib/inbox";
import { cn } from "@/lib/utils";
import { SidePanel } from "../side-panel";

// The header's Inbox button and the panel it opens: what needs someone to
// act. Quiet is an outline icon; New adds the count. Worked out when the page
// is drawn, so it does not change under an open page. `?inbox=open` on any
// page opens the panel on load.
export function InboxButton({ view }: { view: InboxView }) {
  return (
    <Suspense fallback={<Panel view={view} asked={false} />}>
      <WithParam view={view} />
    </Suspense>
  );
}

function WithParam({ view }: { view: InboxView }) {
  return <Panel view={view} asked={useSearchParams().get("inbox") === "open"} />;
}

function Panel({ view, asked }: { view: InboxView; asked: boolean }) {
  const [open, setOpen] = useState(asked);
  // `?inbox=open` opens the panel, on load or when a link to it is followed
  // on the page, and is then taken out of the address so it can be asked
  // again and so a reload does not reopen it.
  useEffect(() => {
    if (!asked) return;
    setOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("inbox");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [asked]);
  const label = view.state === "new" ? `Inbox, ${view.count} need you` : "Inbox";

  return (
    <SidePanel
      open={open}
      onOpenChange={setOpen}
      triggerRender={<Button variant="outline" size="icon" aria-label={label} data-state={view.state} className="relative overflow-visible" />}
      trigger={
        <>
          <Inbox />
          {view.state === "new" && (
            <span
              aria-hidden="true"
              data-slot="inbox-count"
              className="absolute -top-1.5 -right-1.5 grid min-w-4.5 place-items-center rounded-full bg-primary px-1 text-[0.7rem] leading-4.5 font-semibold text-primary-foreground"
            >
              {view.count}
            </span>
          )}
        </>
      }
      title="Inbox"
    >
      {view.tasks.length === 0 ? (
        <p className="note my-0">Nothing needs you. Bills waiting for an amount, splits that need an income and bank logins to fix show up here.</p>
      ) : (
        <ul className="list-none divide-y divide-border/70 pl-0">
          {view.tasks.map((t) => (
            <li key={t.key} className="grid gap-2 py-3 first:pt-0">
              <strong className="[overflow-wrap:anywhere]">{t.title}</strong>
              {t.detail && <span className="text-muted-foreground [overflow-wrap:anywhere]">{t.detail}</span>}
              <Link href={t.link.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start")}>
                {t.link.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SidePanel>
  );
}
