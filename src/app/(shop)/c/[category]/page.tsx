import Link from "next/link";
import { notFound } from "next/navigation";
import { parseProductSearch, PimError, searchProducts, SEARCH_MAX_LIMIT } from "@/lib/pim";
import { getDb } from "@/server/db";
import { getShop } from "@/server/shop";
import { ProductGrid } from "../../product-card";
import { categorySlug } from "../../shop-format";

const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function CategoryPage({ params, searchParams }: PageProps<"/c/[category]">) {
  const [{ category: slug }, query, { merchant, categories }] = await Promise.all([params, searchParams, getShop()]);
  const category = slug === "all" ? undefined : categories.find((c) => categorySlug(c) === slug);
  if (slug !== "all" && !category) notFound();

  const size = one(query.size) ?? "";
  const maxPrice = one(query.maxPrice) ?? "";
  let error: string | null = null;
  let products: Awaited<ReturnType<typeof searchProducts>> = [];
  try {
    const search = parseProductSearch({ category, size, maxPrice, limit: SEARCH_MAX_LIMIT }, merchant.baseCurrency);
    products = await searchProducts(getDb(), merchant.id, search, merchant.defaultLocale);
  } catch (e) {
    if (!(e instanceof PimError)) throw e;
    error = "Use a plain amount for the price, such as 200.";
  }
  const title = category ?? "All occasion wear";

  return (
    <>
      <span className="text-[13px] text-[#6B635B]">
        <Link href="/" className="text-[#6B635B]">
          Home
        </Link>{" "}
        / {title}
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">{title}</h1>
        <p className="m-0 text-[#4A433D]">{products.length === 1 ? "1 piece" : `${products.length} pieces`} you can order now, priced in {merchant.baseCurrency}.</p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-4 border-y border-[#EDE6DC] py-4">
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Size
          <select name="size" defaultValue={size} className="min-h-11 rounded-full border border-[#C9BFB2] bg-white px-4 font-normal">
            <option value="">Any size</option>
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Up to ({merchant.baseCurrency})
          <input name="maxPrice" defaultValue={maxPrice} inputMode="decimal" placeholder="Any price" className="min-h-11 w-36 rounded-full border border-[#C9BFB2] px-4 font-normal" />
        </label>
        <button type="submit" className="min-h-11 cursor-pointer rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-sm font-semibold text-white">
          Apply
        </button>
        {size || maxPrice ? (
          <Link href={`/c/${slug}`} className="min-h-11 py-3 text-sm font-semibold text-[#7A1F2B]">
            Clear filters
          </Link>
        ) : null}
      </form>

      {error ? <p role="alert" className="m-0 text-[#7A1F2B]">{error}</p> : null}
      {products.length ? <ProductGrid products={products} /> : <p className="m-0 text-[#4A433D]">Nothing matches those filters right now. Try another size or price, or ask the assistant.</p>}
    </>
  );
}
