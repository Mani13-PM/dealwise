import { Marcellus } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { firstMessageFor, getAssistantSettings } from "@/lib/agent/settings";
import { getBuyer } from "@/server/buyer";
import { getDb, getDemoMerchant } from "@/server/db";
import { getShop } from "@/server/shop";
import { stripeMode } from "@/lib/stripe";
import { ChatWidget } from "./chat-widget";
import { categoryHref, countryList } from "./shop-format";

const marcellus = Marcellus({ weight: "400", subsets: ["latin"], variable: "--font-display" });

async function Banner() {
  const { merchant } = await getShop();
  return (
    <>
      Free delivery from Jaipur to {countryList(merchant.countriesServed)} · prices in {merchant.baseCurrency} · ask our assistant in English, Hindi or Hinglish
    </>
  );
}

async function CategoryNav() {
  const { categories } = await getShop();
  return (
    <>
      {categories.map((c) => (
        <Link key={c} href={categoryHref(c)} className="py-2 text-[#1E1A17] no-underline hover:text-[#7A1F2B]">
          {c}
        </Link>
      ))}
    </>
  );
}

async function DemoNotice() {
  const mode = stripeMode();
  return <>Saffron Thread is a fictional shop made for a product demo. Payments are {mode === "mock" ? "simulated in mock mode; no payment is taken" : "processed in Stripe test mode"}.</>;
}

async function AccountLink() {
  const buyer = await getBuyer();
  return (
    <Link href={buyer ? "/account" : "/account/sign-in"} className="inline-flex min-h-11 items-center text-[15px] text-[#1E1A17] no-underline">
      {buyer ? `Hi, ${buyer.name.split(" ")[0]}` : "Sign in"}
    </Link>
  );
}

/**
 * The chat widget, remounted when the buyer signs in or out, so it never
 * keeps showing a previous buyer's messages.
 */
async function Chat() {
  const [buyer, merchant] = await Promise.all([getBuyer(), getDemoMerchant()]);
  const greeting = firstMessageFor(await getAssistantSettings(getDb(), merchant.id), merchant.name);
  return <ChatWidget key={buyer?.accountId ?? "guest"} greeting={greeting} />;
}

export default function ShopLayout({ children }: LayoutProps<"/">) {
  return (
    <div className={`${marcellus.variable} flex min-h-screen flex-col bg-white text-[#1E1A17]`}>
      <div className="bg-[#1E1A17] px-4 py-2 text-center text-[13px] text-[#F3EDE4]">
        <Suspense fallback="Free delivery to every country we serve · prices in USD">
          <Banner />
        </Suspense>
      </div>
      <p className="bg-[#F6F1EA] px-4 py-1.5 text-center text-xs text-[#4A433D]">
        <Suspense fallback="Saffron Thread is a fictional shop made for a product demo."><DemoNotice /></Suspense>
      </p>
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EDE6DC] px-5 py-4 sm:px-10">
        <Link href="/" className="flex flex-col text-[#1E1A17] no-underline">
          <span className="font-[family-name:var(--font-display)] text-[28px] tracking-[.02em]">Saffron Thread</span>
          <span className="text-[11px] tracking-[.3em] text-[#6B635B]">JAIPUR · INDIA</span>
        </Link>
        <nav aria-label="Categories" className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[15px]">
          <Link href="/c/all" className="py-2 text-[#1E1A17] no-underline hover:text-[#7A1F2B]">
            Shop all
          </Link>
          <Suspense fallback={null}>
            <CategoryNav />
          </Suspense>
        </nav>
        <div className="flex items-center gap-5">
        <Suspense fallback={<span className="min-h-11" />}>
          <AccountLink />
        </Suspense>
        <Link href="/bag" className="inline-flex min-h-11 items-center gap-2 text-[15px] text-[#1E1A17] no-underline">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0" />
          </svg>
          Bag
        </Link>
        </div>
      </header>
      <main className="mx-auto box-border flex w-full max-w-[1280px] flex-1 flex-col gap-10 px-5 pb-16 pt-8 sm:px-10">
        <Suspense fallback={<p className="text-sm text-[#6B635B]">Loading…</p>}>{children}</Suspense>
      </main>
      <footer className="flex flex-wrap justify-between gap-6 bg-[#F6F1EA] px-5 py-8 text-sm text-[#4A433D] sm:px-10">
        <span className="font-[family-name:var(--font-display)] text-xl text-[#1E1A17]">Saffron Thread, Jaipur</span>
        <span>A fictional demo shop for Dealwise AI Assistant</span>
        <span className="flex gap-4">
          <span>Secure payments by Stripe</span>
          <Link href="/dashboard" className="text-[#4A433D]">
            Seller dashboard
          </Link>
        </span>
      </footer>
      <Suspense fallback={null}>
        <Chat />
      </Suspense>
    </div>
  );
}
