/* eslint-disable @next/next/no-img-element -- product images come from our own /api/images route. */
import Link from "next/link";
import { searchProducts } from "@/lib/pim";
import { getDb } from "@/server/db";
import { getShop } from "@/server/shop";
import { AskButton } from "./ask-button";
import { ProductGrid } from "./product-card";
import { categoryHref, countryCodes } from "./shop-format";

export const metadata = { title: "Saffron Thread, Jaipur · a fictional demo shop" };

const OCCASIONS = ["Wedding", "Sangeet", "Mehendi", "Reception", "Diwali", "Eid", "Cocktail"];

export default async function ShopHome() {
  const { merchant, categories } = await getShop();
  const featured = await searchProducts(getDb(), merchant.id, { limit: 6 }, merchant.defaultLocale);
  const hero = featured.filter((p) => p.imageUrl).slice(0, 3);

  return (
    <>
      <section className="flex flex-wrap items-center gap-10">
        <div className="flex flex-[1_1_420px] flex-col gap-5">
          <span className="text-[13px] font-semibold tracking-[.2em] text-[#7A1F2B]">OCCASION WEAR FROM JAIPUR</span>
          <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl leading-[1.08] sm:text-[54px]">Occasion wear from India, ready for your celebrations abroad</h1>
          <p className="m-0 max-w-[520px] text-[17px] leading-relaxed text-[#4A433D]">
            Lehengas, anarkalis, sarees and sets for weddings, sangeet, Diwali and Eid. Not sure what to pick? Our assistant can help you choose by occasion, size, budget
            and delivery date.
          </p>
          <p className="m-0 font-semibold">Free delivery to {countryCodes(merchant.countriesServed)}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/c/all" className="inline-flex min-h-12 items-center rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white no-underline">
              Shop all
            </Link>
            <AskButton>Ask the assistant</AskButton>
          </div>
        </div>
        {hero.length ? (
          <div className="grid flex-[1_1_420px] grid-cols-2 gap-3">
            {hero.map((p, i) => (
              <img key={p.sku} src={p.imageUrl!} alt={p.name} className={`aspect-[4/5] w-full rounded object-cover ${i === 0 ? "row-span-2 h-full" : ""}`} />
            ))}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="cats" className="flex flex-col gap-4">
        <h2 id="cats" className="m-0 font-[family-name:var(--font-display)] text-3xl font-normal">
          Shop by category
        </h2>
        <div className="flex flex-wrap gap-2.5">
          {categories.map((c) => (
            <Link key={c} href={categoryHref(c)} className="inline-flex min-h-11 items-center rounded-full border border-[#1E1A17] px-5 text-[15px] font-semibold text-[#1E1A17] no-underline">
              {c}
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="occ" className="flex flex-col gap-4">
        <h2 id="occ" className="m-0 font-[family-name:var(--font-display)] text-3xl font-normal">
          Shopping for an occasion?
        </h2>
        <div className="flex flex-wrap gap-2.5">
          {OCCASIONS.map((o) => (
            <AskButton key={o} text={`I'm looking for an outfit for a ${o.toLowerCase()}`} variant="chip">
              {o}
            </AskButton>
          ))}
        </div>
      </section>

      <section aria-labelledby="feat" className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="feat" className="m-0 font-[family-name:var(--font-display)] text-3xl font-normal">
            Loved this season
          </h2>
          <Link href="/c/all" className="font-semibold text-[#7A1F2B]">
            View all
          </Link>
        </div>
        <ProductGrid products={featured} />
      </section>

      <section aria-labelledby="how" className="flex flex-col gap-4 rounded-lg bg-[#F6F1EA] p-8">
        <h2 id="how" className="m-0 font-[family-name:var(--font-display)] text-3xl font-normal">
          How ordering works
        </h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-6">
          <div className="flex flex-col gap-1.5">
            <strong className="font-[family-name:var(--font-display)] text-xl font-normal">1. Choose or ask</strong>
            <span className="leading-normal text-[#4A433D]">Browse, or tell our assistant the occasion, your size, budget and date.</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <strong className="font-[family-name:var(--font-display)] text-xl font-normal">2. Pay securely</strong>
            <span className="leading-normal text-[#4A433D]">Checkout is on Stripe&apos;s secure payment page. Prices always match our catalogue.</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <strong className="font-[family-name:var(--font-display)] text-xl font-normal">3. Bulk or custom?</strong>
            <span className="leading-normal text-[#4A433D]">Bridesmaid sets, made-to-measure and special requests get a quote confirmed by the shop.</span>
          </div>
        </div>
      </section>
    </>
  );
}
