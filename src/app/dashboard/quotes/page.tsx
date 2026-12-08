import Link from "next/link";
import { formatMoney, isCurrency } from "@/lib/money";
import { deactivateClosedLinks, expireQuotes, listQuotes, QUOTE_STATUS_LABELS, type QuoteFilter } from "@/lib/quotes";
import { sellerEnv } from "@/lib/settings";
import { shopCheckoutGateway } from "@/lib/stripe";
import { getDb, getDemoMerchant } from "@/server/db";
import { AutoRefresh } from "../auto-refresh";
import { CHANNEL_LABELS, dateTime } from "../labels";

export const metadata = { title: "Quotes · Dealwise AI Assistant" };

const FILTERS: { value: QuoteFilter; label: string }[] = [
  { value: "pending", label: "Waiting for you" },
  { value: "open", label: "Open" },
  { value: "all", label: "All" },
];

const money = (minor: number, currency: string) => formatMoney(minor, isCurrency(currency) ? currency : "USD");

export default async function QuotesPage({ searchParams }: PageProps<"/dashboard/quotes">) {
  const { filter: raw } = await searchParams;
  const filter = FILTERS.find((f) => f.value === raw)?.value ?? "pending";
  const merchant = await getDemoMerchant();
  const db = getDb();
  // Housekeeping on each visit: out-of-date quotes expire, and closed quotes' links are switched off.
  await expireQuotes(db, merchant.id);
  try {
    await deactivateClosedLinks(db, shopCheckoutGateway(await sellerEnv(db, merchant.id)), { merchantId: merchant.id });
  } catch {
    // Retried on the next visit and after the next Stripe webhook.
  }
  const rows = await listQuotes(db, merchant.id, { filter });
  return (
    <div className="flex flex-col gap-4">
      <AutoRefresh />
      <div>
        <h1 className="text-xl font-semibold">Quotes</h1>
        <p className="text-sm text-muted-foreground">Bulk, custom and special-price requests from the assistant. Nothing reaches the buyer until you approve it.</p>
      </div>
      <nav aria-label="Filter quotes" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "pending" ? "/dashboard/quotes" : `/dashboard/quotes?filter=${f.value}`}
            aria-current={f.value === filter ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${f.value === filter ? "bg-foreground text-background" : "hover:bg-muted"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">No quotes here.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {rows.map((q) => (
            <li key={q.id}>
              <Link href={`/dashboard/quotes/${q.id}`} className="flex flex-col gap-0.5 p-3 hover:bg-muted/40" data-testid="quote-row">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{q.number}</span>
                  <span className="rounded bg-muted px-1.5 text-xs">{QUOTE_STATUS_LABELS[q.status]}</span>
                </span>
                <span className="text-sm text-muted-foreground">
                  {q.customerName} · {CHANNEL_LABELS[q.channel]} · {q.pieces} {q.pieces === 1 ? "piece" : "pieces"} · {money(q.total, q.currency)} · {dateTime.format(q.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
