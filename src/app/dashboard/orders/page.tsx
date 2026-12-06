import Link from "next/link";
import { listOrders } from "@/lib/inbox";
import { formatMoney, isCurrency } from "@/lib/money";
import { getDb, getDemoMerchant } from "@/server/db";
import { dateTime, FLAG_LABELS, ORDER_STATUS_LABELS } from "../labels";
import { CancelButton } from "./cancel-button";

export const metadata = { title: "Orders · Dealwise AI Assistant" };

const FILTERS = [
  { value: "all", label: "All" },
  { value: "unpaid", label: "Unpaid" },
  { value: "paid", label: "Paid" },
  { value: "flagged", label: "Flagged" },
] as const;

export default async function OrdersPage({ searchParams }: PageProps<"/dashboard/orders">) {
  const { filter: raw } = await searchParams;
  const filter = FILTERS.find((f) => f.value === raw)?.value ?? "all";
  const merchant = await getDemoMerchant();
  const rows = await listOrders(getDb(), merchant.id, { filter });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Orders</h1>
        <p className="text-sm text-muted-foreground">The newest 50. An unpaid order (a bag or a checkout in progress) can be cancelled; its open Stripe payment page is closed first.</p>
      </div>
      <nav aria-label="Filter orders" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "all" ? "/dashboard/orders" : `/dashboard/orders?filter=${f.value}`}
            aria-current={f.value === filter ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${f.value === filter ? "bg-foreground text-background" : "hover:bg-muted"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">No orders here.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {rows.map((o) => (
            <li key={o.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4" data-testid="order-row">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{o.number ?? "Bag"}</span>
                  <span className="rounded bg-muted px-1.5 text-xs">{ORDER_STATUS_LABELS[o.status]}</span>
                  {o.flags.map((f) => (
                    <span key={f} className="rounded bg-destructive/10 px-1.5 text-xs text-destructive">
                      {FLAG_LABELS[f] ?? f}
                    </span>
                  ))}
                </span>
                <span className="text-sm text-muted-foreground">
                  {o.customerName} · {formatMoney(o.total, isCurrency(o.currency) ? o.currency : "USD")} · {o.paidAt ? `paid ${dateTime.format(o.paidAt)}` : `created ${dateTime.format(o.createdAt)}`}
                </span>
                {o.stripePaymentUrl ? (
                  <a href={o.stripePaymentUrl} target="_blank" rel="noreferrer" className="text-xs underline">
                    Payment in Stripe (test mode)
                  </a>
                ) : null}
              </div>
              {o.canCancel ? <CancelButton orderId={o.id} label={o.number ?? "this bag"} /> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
