import Link from "next/link";
import { notFound } from "next/navigation";
import { getCustomerContext, maskPhone } from "@/lib/crm";
import { formatMoney, isCurrency, type Currency } from "@/lib/money";
import { getDb, getDemoMerchant } from "@/server/db";
import { CustomerForm } from "../customer-form";
import { TYPE_LABELS } from "../labels";

export const metadata = { title: "Customer · Dealwise AI Assistant" };

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const STATUS: Record<string, string> = { paid: "Paid", pending_payment: "Awaiting payment" };
const money = (amount: number, currency: string) => (isCurrency(currency) ? formatMoney(amount, currency as Currency) : `${amount} ${currency}`);

export default async function CustomerPage({ params }: PageProps<"/dashboard/customers/[id]">) {
  const { id } = await params;
  const merchant = await getDemoMerchant();
  const ctx = await getCustomerContext(getDb(), merchant.id, id);
  if (!ctx) notFound();
  const { customer } = ctx;
  const prefs = customer.preferences;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <div className="flex flex-col gap-6">
        <div>
          <Link href="/dashboard/customers" className="text-sm text-muted-foreground hover:text-foreground">
            ← Customers
          </Link>
          <h1 className="mt-2 text-xl font-semibold">{customer.name || "Unnamed buyer"}</h1>
          <p className="text-sm text-muted-foreground">
            {TYPE_LABELS[customer.type]} · {ctx.paidOrderCount} paid {ctx.paidOrderCount === 1 ? "order" : "orders"} · {money(ctx.lifetimeValue, ctx.currency)} lifetime value
            {customer.fictional ? " · Demo customer" : ""}
          </p>
        </div>

        <section className="flex flex-col gap-2" aria-labelledby="orders-heading">
          <h2 id="orders-heading" className="font-medium">
            Orders
          </h2>
          {ctx.orders.length === 0 ? (
            <p className="rounded-lg border p-4 text-sm text-muted-foreground">No orders yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Order</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Items</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {ctx.orders.map((o) => (
                    <tr key={o.id} className="border-t align-top">
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{o.number}</td>
                      <td className="whitespace-nowrap px-3 py-2">{dateFormat.format(o.placedAt)}</td>
                      <td className="px-3 py-2">
                        {o.lines.map((l) => (
                          <div key={l.sku}>
                            {l.quantity} × {l.name} ({l.size}, {l.colour})
                          </div>
                        ))}
                      </td>
                      <td className="px-3 py-2">{STATUS[o.status] ?? o.status}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(o.total, o.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2" aria-labelledby="profile-heading">
          <h2 id="profile-heading" className="font-medium">
            Preferences and notes
          </h2>
          <CustomerForm
            values={{
              id: customer.id,
              type: customer.type,
              notes: customer.notes,
              sizes: (prefs.sizes ?? []).join(", "),
              colours: (prefs.colours ?? []).join(", "),
              styles: (prefs.styles ?? []).join(", "),
              occasions: (prefs.occasions ?? []).join(", "),
            }}
          />
        </section>
      </div>

      <aside className="flex flex-col gap-2 text-sm">
        <h2 className="font-medium">Contact</h2>
        <dl className="grid grid-cols-[6rem_1fr] gap-y-1 rounded-lg border p-4">
          <dt className="text-muted-foreground">Email</dt>
          <dd>{customer.email ?? "—"}</dd>
          <dt className="text-muted-foreground">Phone</dt>
          <dd className="font-mono text-xs">{maskPhone(customer.phone) || "—"}</dd>
          <dt className="text-muted-foreground">Country</dt>
          <dd>{customer.country ?? "—"}</dd>
          <dt className="text-muted-foreground">Since</dt>
          <dd>{dateFormat.format(customer.createdAt)}</dd>
        </dl>
      </aside>
    </div>
  );
}
