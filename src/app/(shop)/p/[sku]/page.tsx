/* eslint-disable @next/next/no-img-element -- product images come from our own /api/images route. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProductDetail } from "@/lib/pim";
import { getDb } from "@/server/db";
import { getShop } from "@/server/shop";
import { AskButton } from "../../ask-button";
import { addToBagAction } from "../../cart-actions";
import { categoryHref, countryList, plural } from "../../shop-format";

export default async function ProductPage({ params }: PageProps<"/p/[sku]">) {
  const [{ sku }, { merchant, transitDays }] = await Promise.all([params, getShop()]);
  const product = await getProductDetail(getDb(), merchant.id, decodeURIComponent(sku), merchant.defaultLocale);
  if (!product) notFound();

  const availableVariants = product.variants.filter((v) => v.available);
  const colours = [...new Set(product.variants.map((v) => v.colour))];
  const sizes = [...new Set(product.variants.map((v) => v.size))];
  const availableColours = [...new Set(availableVariants.map((v) => v.colour))];
  const availableSizes = [...new Set(availableVariants.map((v) => v.size))];
  const variant = (colour: string, size: string) => product.variants.find((v) => v.colour === colour && v.size === size);
  const soldOut = product.availability === "out_of_stock";
  const shipping = product.madeToOrder ? `made to order in ${plural(product.leadTimeDays, "day")}` : `ships in ${plural(product.leadTimeDays, "day")}`;

  return (
    <>
      <span className="text-[13px] text-[#6B635B]">
        <Link href="/" className="text-[#6B635B]">
          Home
        </Link>{" "}
        /{" "}
        <Link href={categoryHref(product.category)} className="text-[#6B635B]">
          {product.category}
        </Link>{" "}
        / {product.name}
      </span>

      <div className="flex flex-wrap items-start gap-12">
        <div className="grid flex-[1_1_440px] grid-cols-2 gap-3">
          {product.imageUrls.length ? (
            product.imageUrls.map((url, i) => <img key={url} src={url} alt={`${product.name}, image ${i + 1}`} className="aspect-[4/5] w-full rounded object-cover" />)
          ) : (
            <span className="aspect-[4/5] w-full rounded bg-[#F6F1EA]" />
          )}
        </div>

        <div className="flex max-w-[520px] flex-[1_1_400px] flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="text-[13px] text-[#6B635B]">
              {product.sku} · {product.category}
            </span>
            <h1 className="m-0 font-[family-name:var(--font-display)] text-[40px] font-normal leading-tight">{product.name}</h1>
            <span className="text-[22px] font-semibold">{product.priceFormatted}</span>
          </div>
          <p className="m-0 leading-relaxed text-[#4A433D]">{product.description}</p>

          <div className="flex flex-col gap-2.5">
            <h2 className="m-0 text-base font-semibold">Sizes</h2>
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Availability by colour and size</caption>
              <thead>
                <tr>
                  <th scope="col" className="py-1 pr-3 text-left font-normal text-[#6B635B]">
                    Colour
                  </th>
                  {sizes.map((s) => (
                    <th key={s} scope="col" className="px-1 py-1 text-center font-semibold">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {colours.map((c) => (
                  <tr key={c} className="border-t border-[#EDE6DC]">
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      {c}
                    </th>
                    {sizes.map((s) => {
                      const v = variant(c, s);
                      const label = !v ? "—" : !v.available ? "Sold out" : v.lowStock && !product.madeToOrder ? "Few left" : "In stock";
                      const tone = !v || !v.available ? "text-[#8A8178]" : v.lowStock && !product.madeToOrder ? "text-[#7A1F2B] font-semibold" : "text-[#1E1A17]";
                      return (
                        <td key={s} className={`px-1 py-2 text-center ${tone}`}>
                          {label}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            {soldOut ? (
              <button type="button" disabled className="min-h-12 flex-[1_1_200px] cursor-not-allowed rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white opacity-60">Sold out</button>
            ) : (
              <form action={addToBagAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="sku" value={product.sku} />
                <label className="flex flex-col gap-1 text-xs font-semibold text-[#6B635B]">Size
                  <select name="size" required className="min-h-11 rounded-full border border-[#C9BFB2] bg-white px-4 text-sm text-[#1E1A17]">
                    {availableSizes.map((size) => <option key={size} value={size}>{size}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-[#6B635B]">Colour
                  <select name="colour" required className="min-h-11 rounded-full border border-[#C9BFB2] bg-white px-4 text-sm text-[#1E1A17]">
                    {availableColours.map((colour) => <option key={colour} value={colour}>{colour}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-[#6B635B]">Quantity
                  <input type="number" name="quantity" min={1} max={50} defaultValue={1} required className="min-h-11 w-20 rounded border border-[#C9BFB2] px-3 text-sm text-[#1E1A17]" />
                </label>
                <button type="submit" className="min-h-12 cursor-pointer rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white">Add to bag</button>
              </form>
            )}
            <AskButton text={`Tell me about the ${product.name} (${product.sku})`} className="flex-[1_1_200px]">
              Ask about this
            </AskButton>
          </div>
          <p id="bag-note" className="m-0 text-[13px] text-[#6B635B]">
            We check the current catalogue price and stock when you add an item and again before payment.
          </p>

          <div className="flex flex-col gap-2 border-t border-[#EDE6DC] pt-4 text-sm">
            <span>
              <strong>Delivery:</strong> free; {shipping}, then about {plural(transitDays, "day")} to {countryList(merchant.countriesServed)}. Estimated{" "}
              {plural(product.leadTimeDays + transitDays, "day")} in all. Any import duty is paid on delivery.
            </span>
            {product.fabric || product.style ? (
              <span>
                {product.fabric ? (
                  <>
                    <strong>Fabric:</strong> {product.fabric}
                  </>
                ) : null}
                {product.fabric && product.style ? " · " : null}
                {product.style ? (
                  <>
                    <strong>Style:</strong> {product.style}
                  </>
                ) : null}
              </span>
            ) : null}
            {product.occasions.length ? (
              <span>
                <strong>Occasions:</strong> {product.occasions.join(", ")}
              </span>
            ) : null}
            {product.attributes.map((a) => (
              <span key={a.code}>
                <strong>{a.label}:</strong> {a.value}
              </span>
            ))}
            <span>
              <strong>Need 10 or more for a bridal party?</strong> Ask the assistant for a quote.
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
