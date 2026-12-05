import Link from "next/link";
import { AskButton } from "../ask-button";

export const metadata = { title: "Your bag · Saffron Thread" };

/** Placeholder until DW-09 adds the cart and Stripe Checkout. */
export default function BagPage() {
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">Your bag</h1>
      <p className="m-0 leading-relaxed text-[#4A433D]">
        Your bag is empty. Online checkout is coming soon. Until then, ask the assistant what you&apos;d like and the shop will help you order.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/c/all" className="inline-flex min-h-12 items-center rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white no-underline">
          Keep shopping
        </Link>
        <AskButton>Ask the assistant</AskButton>
      </div>
    </div>
  );
}
