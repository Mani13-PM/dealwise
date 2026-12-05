import { redirect } from "next/navigation";
import { getCustomerContext } from "@/lib/crm";
import { formatMoney, isCurrency } from "@/lib/money";
import { getBuyer } from "@/server/buyer";
import { getDb, getDemoMerchant } from "@/server/db";
import { signOutAction } from "./actions";

export const metadata = { title: "Your account · Saffron Thread" };

const STATUS: Record<string, string> = { paid: "Paid", pending_payment: "Awaiting payment" };

export default async function AccountPage() {
  const buyer = await getBuyer();
  if (!buyer) redirect("/account/sign-in");
  const merchant = await getDemoMerchant();
  const context = await getCustomerContext(getDb(), merchant.id, buyer.customerId);
  const orders = context?.orders ?? [];
  const sizes = context?.customer.preferences.sizes ?? [];

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">Hello, {buyer.name.split(" ")[0]}</h1>
          <span className="text-sm text-[#6B635B]">{buyer.email}</span>
        </div>
        <form action={signOutAction}>
          <button type="submit" className="min-h-11 cursor-pointer rounded-full border border-[#1E1A17] bg-white px-5 text-sm font-semibold">
            Sign out
          </button>
        </form>
      </div>

      {sizes.length ? (
        <p className="m-0 text-[#4A433D]">
          Saved size: <strong>{sizes.join(", ")}</strong>. The assistant uses it when suggesting outfits.
        </p>
      ) : null}

      <section aria-labelledby="orders" className="flex flex-col gap-3">
        <h2 id="orders" className="m-0 font-[family-name:var(--font-display)] text-2xl font-normal">
          Your orders
        </h2>
        {orders.length === 0 ? (
          <p className="m-0 text-[#4A433D]">No orders yet.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {orders.map((o) => (
              <li key={o.id} className="flex flex-col gap-1 rounded-lg border border-[#EDE6DC] p-4">
                <span className="flex flex-wrap justify-between gap-2 font-semibold">
                  <span>{o.number ?? "Order"}</span>
                  <span>{isCurrency(o.currency) ? formatMoney(o.total, o.currency) : ""}</span>
                </span>
                <span className="text-sm text-[#4A433D]">
                  {o.placedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · {STATUS[o.status] ?? o.status}
                </span>
                <span className="text-sm">{o.lines.map((l) => `${l.name} (${l.size}, ${l.colour})${l.quantity > 1 ? ` × ${l.quantity}` : ""}`).join("; ")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
