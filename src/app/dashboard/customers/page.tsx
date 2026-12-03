import Link from "next/link";
import { listCustomers, maskPhone } from "@/lib/crm";
import { formatMoney, isCurrency } from "@/lib/money";
import { getDb, getDemoMerchant } from "@/server/db";
import { TYPE_LABELS } from "./labels";

export const metadata = { title: "Customers · Dealwise AI Assistant" };


const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function CustomersPage() {
  const merchant = await getDemoMerchant();
  const currency = isCurrency(merchant.baseCurrency) ? merchant.baseCurrency : "USD";
  const items = await listCustomers(getDb(), merchant.id);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Customers</h1>
        <p className="text-sm text-muted-foreground">
          {items.length} customers. Buyers are recognised only by a verified email or WhatsApp number, never by what they type in chat.
        </p>
      </div>
      {items.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">No customers yet. They appear after their first chat or order.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Phone</th>
                <th className="px-3 py-2">Country</th>
                <th className="px-3 py-2 text-right">Paid orders</th>
                <th className="px-3 py-2 text-right">Lifetime value</th>
                <th className="px-3 py-2">Last order</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-3 py-2">
                    <Link href={`/dashboard/customers/${c.id}`} className="font-medium underline-offset-4 hover:underline">
                      {c.name || "Unnamed buyer"}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{TYPE_LABELS[c.type]}</td>
                  <td className="px-3 py-2">{c.email ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{maskPhone(c.phone) || "—"}</td>
                  <td className="px-3 py-2">{c.country ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.paidOrders}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(c.lifetimeValue, currency)}</td>
                  <td className="whitespace-nowrap px-3 py-2">{c.lastOrderAt ? dateFormat.format(c.lastOrderAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
