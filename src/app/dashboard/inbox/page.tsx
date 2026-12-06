import Link from "next/link";
import { whatsappMode } from "@/lib/channels/whatsapp";
import { listInbox, type InboxFilter } from "@/lib/inbox";
import { getDb, getDemoMerchant } from "@/server/db";
import { AutoRefresh } from "../auto-refresh";
import { CHANNEL_LABELS, dateTime, STAGE_LABELS } from "../labels";

export const metadata = { title: "Inbox · Dealwise AI Assistant" };

const FILTERS: { value: InboxFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "needs_reply", label: "Needs reply" },
  { value: "handed_off", label: "You're replying" },
  { value: "test", label: "Test chats" },
];

export default async function InboxPage({ searchParams }: PageProps<"/dashboard/inbox">) {
  const { filter: raw } = await searchParams;
  const filter = FILTERS.find((f) => f.value === raw)?.value ?? "all";
  const merchant = await getDemoMerchant();
  const rows = await listInbox(getDb(), merchant.id, { filter });
  return (
    <div className="flex flex-col gap-4">
      <AutoRefresh />
      <div>
        <h1 className="text-xl font-semibold">Inbox</h1>
        <p className="text-sm text-muted-foreground">Web and WhatsApp chats, newest first. The list refreshes every 10 seconds.</p>
      </div>
      {whatsappMode() === "mock" ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="whatsapp-mock">
          <span className="font-medium">WhatsApp mock.</span> Replies in WhatsApp chats are recorded here, not sent to phones.
        </p>
      ) : null}
      <nav aria-label="Filter chats" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "all" ? "/dashboard/inbox" : `/dashboard/inbox?filter=${f.value}`}
            aria-current={f.value === filter ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${f.value === filter ? "bg-foreground text-background" : "hover:bg-muted"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">No chats here.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/dashboard/inbox/${r.id}`} className="flex flex-col gap-1 p-3 hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-4" data-testid="inbox-row">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    {r.phone ? <span className="text-xs text-muted-foreground">{r.phone}</span> : null}
                    <span className="rounded bg-muted px-1.5 text-xs">{CHANNEL_LABELS[r.channel]}</span>
                    <span className="rounded bg-muted px-1.5 text-xs">{STAGE_LABELS[r.stage]}</span>
                    {r.isTest ? <span className="rounded bg-sky-100 px-1.5 text-xs text-sky-900">Test chat</span> : null}
                    {r.status === "seller" ? <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900">You&apos;re replying</span> : null}
                  </span>
                  <span className="truncate text-sm text-muted-foreground">{r.lastMessage ?? "No messages yet"}</span>
                </span>
                <span className="flex items-center gap-3 text-xs text-muted-foreground">
                  {r.lastMessageAt ? dateTime.format(r.lastMessageAt) : null}
                  {r.unread > 0 ? (
                    <span className="rounded-full bg-primary px-2 py-0.5 font-semibold text-primary-foreground" aria-label={`${r.unread} unread`}>
                      {r.unread}
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
