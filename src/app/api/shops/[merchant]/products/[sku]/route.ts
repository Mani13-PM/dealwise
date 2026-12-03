import { jsonError, json } from "@/lib/http/json";
import { getMerchantBySlug } from "@/lib/merchant";
import { getProductDetail } from "@/lib/pim";
import { getDb } from "@/server/db";

/** Public product detail. GET /api/shops/{merchant}/products/{sku} */
export async function GET(_request: Request, ctx: RouteContext<"/api/shops/[merchant]/products/[sku]">) {
  const { merchant: slug, sku } = await ctx.params;
  const db = getDb();
  const merchant = await getMerchantBySlug(db, slug);
  if (!merchant) return jsonError(404, "Shop not found");
  const product = await getProductDetail(db, merchant.id, sku, merchant.defaultLocale);
  if (!product) return jsonError(404, "Product not found");
  return json({ product });
}
