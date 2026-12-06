import { jsonError, json } from "@/lib/http/json";
import { getMerchantBySlug } from "@/lib/merchant";
import { parseProductSearch, PimError, smartSearch } from "@/lib/pim";
import { getDb } from "@/server/db";

/**
 * Public product search for a shop.
 * GET /api/shops/{merchant}/products?q=&category=&colour=&size=&occasion=&maxPrice=&destination=&limit=
 *
 * Lexical ranking with the shop's search words (DW-19), never Claude: this
 * route is public, so it must not spend the seller's AI budget.
 * `delivers` is false when the destination is outside the countries served.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/shops/[merchant]/products">) {
  const { merchant: slug } = await ctx.params;
  const db = getDb();
  const merchant = await getMerchantBySlug(db, slug);
  if (!merchant) return jsonError(404, "Shop not found");
  let search;
  try {
    search = parseProductSearch(Object.fromEntries(new URL(request.url).searchParams), merchant.baseCurrency);
  } catch (error) {
    if (error instanceof PimError) return jsonError(400, "Invalid search", error.issues);
    throw error;
  }
  const { products, delivers } = await smartSearch(db, merchant.id, search, { locale: merchant.defaultLocale });
  return json({ products, delivers });
}
