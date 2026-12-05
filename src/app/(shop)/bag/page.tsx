import Link from "next/link";
import { cookies } from "next/headers";
import { getCart } from "@/lib/commerce";
import { assertSessionSecret } from "@/lib/auth/session";
import { formatMoney, isCurrency } from "@/lib/money";
import { resolveWebConversation } from "@/lib/storefront";
import { getDb, getDemoMerchant } from "@/server/db";
import { AskButton } from "../ask-button";
import { updateBagQuantityAction } from "../cart-actions";
import { CheckoutButton } from "./checkout-button";
import { stripeMode } from "@/lib/stripe";

export const metadata = { title: "Your bag · Saffron Thread" };

const ERROR_MESSAGES: Record<string, string> = {
  invalid: "Check the item details and try again.",
  unavailable: "That item is no longer available in the selected size and colour.",
  rules: "That change needs the shop owner's approval. Ask the assistant for help.",
  approval: "The current bag needs the shop owner's approval before checkout.",
  checkout: "We couldn't start checkout. Please review your bag and try again.",
};

export default async function BagPage({ searchParams }: PageProps<"/bag">) {
  const [{ error, added, updated }, merchant, jar] = await Promise.all([searchParams, getDemoMerchant(), cookies()]);
  const secret = assertSessionSecret(process.env.SESSION_SECRET);
  const cookieHeader = jar.getAll().map(({ name, value }) => `${name}=${value}`).join("; ");
  const request = new Request(process.env.APP_BASE_URL?.trim() || "http://localhost:3000", { headers: cookieHeader ? { cookie: cookieHeader } : undefined });
  const identity = await resolveWebConversation(getDb(), merchant.id, request, secret, { create: false });
  const cart = identity.conversation ? await getCart(getDb(), merchant.id, identity.conversation.id) : null;
  const mockMode = stripeMode() === "mock";
  const errorKey = Array.isArray(error) ? error[0] : error;
  const safeError = errorKey && ERROR_MESSAGES[errorKey] ? ERROR_MESSAGES[errorKey] : null;
  const currency = cart && isCurrency(cart.currency) ? cart.currency : "USD";

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">Your bag</h1>
      {mockMode ? <p role="status" className="m-0 rounded-lg bg-[#F6F1EA] px-4 py-3 text-sm text-[#4A433D]">Mock mode: checkout is simulated; no payment is taken.</p> : null}
      {safeError ? <p role="alert" className="m-0 text-sm text-[#7A1F2B]">{safeError}</p> : null}
      {added ? <p role="status" className="m-0 text-sm text-[#4A433D]">Added to your bag.</p> : null}
      {updated ? <p role="status" className="m-0 text-sm text-[#4A433D]">Your bag is updated.</p> : null}

      {!cart?.lines.length ? (
        <>
          <p className="m-0 leading-relaxed text-[#4A433D]">Your bag is empty. Browse the collection or ask the assistant to help find an outfit.</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/c/all" className="inline-flex min-h-12 items-center rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white no-underline">Keep shopping</Link>
            <AskButton>Ask the assistant</AskButton>
          </div>
        </>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col divide-y divide-[#EDE6DC] border-y border-[#EDE6DC] p-0">
            {cart.lines.map((line) => (
              <li key={line.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                <div className="min-w-48 flex-1">
                  <strong className="block">{line.name}</strong>
                  <span className="text-sm text-[#6B635B]">{line.size} · {line.colour} · {formatMoney(line.unitPrice, currency)} each</span>
                </div>
                <form action={updateBagQuantityAction} className="flex items-end gap-2">
                  <input type="hidden" name="lineId" value={line.id} />
                  <label className="flex flex-col gap-1 text-xs font-semibold text-[#6B635B]">Quantity (0 removes)
                    <input type="number" name="quantity" min={0} max={50} defaultValue={line.quantity} className="min-h-10 w-24 rounded border border-[#C9BFB2] px-2 text-sm text-[#1E1A17]" />
                  </label>
                  <button type="submit" className="min-h-10 rounded-full border border-[#C9BFB2] bg-white px-4 text-sm font-semibold text-[#1E1A17]">Update</button>
                </form>
                <strong className="min-w-24 text-right">{formatMoney(line.lineTotal, currency)}</strong>
              </li>
            ))}
          </ul>
          <div className="ml-auto flex w-full max-w-sm flex-col gap-2 text-sm">
            <div className="flex justify-between"><span>Subtotal</span><span>{formatMoney(cart.subtotal, currency)}</span></div>
            <div className="flex justify-between"><span>Discount</span><span>−{formatMoney(cart.discountTotal, currency)}</span></div>
            <div className="flex justify-between border-t border-[#EDE6DC] pt-3 text-lg font-semibold"><span>Total</span><span>{formatMoney(cart.total, currency)}</span></div>
            <span className="text-right text-xs text-[#6B635B]">Free delivery · import duty, if any, is paid on delivery</span>
            <div className="mt-2"><CheckoutButton /></div>
          </div>
        </>
      )}
    </div>
  );
}
