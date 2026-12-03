import { jsonError, json } from "@/lib/http/json";
import { getMerchantBySlug } from "@/lib/merchant";
import { parseProductSearch, PimError, searchProducts } from "@/lib/pim";
import { getDb } from "@/server/db";

/**
 * Public product search for a shop.
 * GET /api/shops/{merchant}/products?q=&category=&colour=&size=&occasion=&maxPrice=&limit=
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
  const products = await searchProducts(db, merchant.id, search, merchant.defaultLocale);
  return json({ products });
}
