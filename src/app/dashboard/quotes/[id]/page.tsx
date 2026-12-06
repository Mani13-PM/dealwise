import Link from "next/link";
import { notFound } from "next/navigation";
import { formatMoney, isCurrency } from "@/lib/money";
import { expireQuotes, getQuote, QUOTE_STATUS_LABELS } from "@/lib/quotes";
import { getDb, getDemoMerchant } from "@/server/db";
import { CHANNEL_LABELS, dateTime } from "../../labels";
import { DecideQuote, EditQuoteForm, SendLinkForm } from "../quote-forms";

export const metadata = { title: "Quote · Dealwise AI Assistant" };

/** What happened, shown after the decision (the approve and reject forms are gone by then). */
const OUTCOMES: Partial<Record<string, string>> = {
  sent: "Approved and sent: the payment link is in the buyer's chat.",
  rejected: "Rejected: the buyer got your message, not the quote.",
  paid: "Paid through the payment link.",
  expired: "Expired: the payment link is switched off.",
  cancelled: "Cancelled with its order: the payment link is switched off.",
};

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

export default async function QuotePage({ params }: PageProps<"/dashboard/quotes/[id]">) {
  const { id } = await params;
  const merchant = await getDemoMerchant();
  const db = getDb();
  await expireQuotes(db, merchant.id);
  const view = await getQuote(db, merchant.id, id);
  if (!view) notFound();
  const { quote, lines } = view;
  const money = (minor: number) => formatMoney(minor, isCurrency(quote.currency) ? quote.currency : "USD");
  const pending = quote.status === "pending_approval";
  const label = (l: (typeof lines)[number]) => `${l.name} · ${l.size} · ${l.colour}`;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/quotes" className="text-sm text-muted-foreground hover:text-foreground">
        ← Quotes
      </Link>
      <div>
        <h1 className="text-xl font-semibold">Quote {quote.number}</h1>
        <p className="text-sm text-muted-foreground" data-testid="quote-status">
          {QUOTE_STATUS_LABELS[quote.status]} · {view.customerName} · {CHANNEL_LABELS[view.channel]} · asked {dateTime.format(quote.createdAt)}
        </p>
        <Link href={`/dashboard/inbox/${quote.conversationId}`} className="text-sm underline">
          Open the chat
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <section aria-label="Quote lines" className="flex flex-col gap-3">
          <ul className="flex flex-col divide-y rounded-lg border">
            {lines.map((l) => (
              <li key={l.id} className="flex flex-col gap-0.5 p-3 text-sm" data-testid="quote-line">
                <span className="font-medium">{label(l)}</span>
                <span className="text-muted-foreground">
                  {l.quantity} × {money(l.unitPrice)}
                  {l.discountBps ? ` less ${pct(l.discountBps)}` : ""} = {money(l.lineTotal)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-2 gap-1 rounded-lg border p-3 text-sm">
            <dt>Subtotal</dt>
            <dd className="text-right">{money(quote.subtotal)}</dd>
            <dt>Discount</dt>
            <dd className="text-right">−{money(quote.discountTotal)}</dd>
            <dt className="font-semibold">Total, free delivery</dt>
            <dd className="text-right font-semibold" data-testid="quote-total">
              {money(quote.total)}
            </dd>
            <dt>Valid until</dt>
            <dd className="text-right">{quote.validUntil}</dd>
            {view.orderNumber ? (
              <>
                <dt>Order</dt>
                <dd className="text-right">{view.orderNumber}</dd>
              </>
            ) : null}
          </dl>
          {view.payPath ? (
            <p className="text-sm">
              Buyer&apos;s payment link:{" "}
              <a href={view.payPath} className="underline" target="_blank" rel="noreferrer">
                {view.payPath}
              </a>
            </p>
          ) : null}
        </section>

        <aside className="flex flex-col gap-3">
          <section aria-label="Why it needs you" className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
            <h2 className="font-semibold">Why it needs you</h2>
            <ul className="list-disc pl-5" data-testid="quote-reasons">
              {quote.reasons.map((r, i) => (
                <li key={i}>{r.message}</li>
              ))}
            </ul>
            {quote.buyerNote ? (
              <p>
                <span className="font-medium">Buyer asked: </span>
                {quote.buyerNote}
              </p>
            ) : null}
          </section>
          {pending ? (
            <>
              <DecideQuote quoteId={quote.id} number={quote.number} totalFormatted={money(quote.total)} />
              <EditQuoteForm quoteId={quote.id} lines={lines.map((l) => ({ id: l.id, label: label(l), quantity: l.quantity }))} sellerNote={quote.sellerNote ?? ""} />
            </>
          ) : null}
          {OUTCOMES[quote.status] ? (
            <p role="status" className="rounded-lg border p-3 text-sm" data-testid="quote-outcome">
              {OUTCOMES[quote.status]}
            </p>
          ) : null}
          {quote.status === "approved" ? <SendLinkForm quoteId={quote.id} /> : null}
          {!pending && quote.sellerNote ? <p className="text-sm text-muted-foreground">Your note: {quote.sellerNote}</p> : null}
        </aside>
      </div>
    </div>
  );
}
