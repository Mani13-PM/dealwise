import { getProductImage, imageHeaders } from "@/lib/pim";
import { getDb } from "@/server/db";

/** Public product image route, used by the storefront, chat cards and dashboard. */
export async function GET(_request: Request, ctx: RouteContext<"/api/images/[id]">) {
  const { id } = await ctx.params;
  const image = await getProductImage(getDb(), id);
  if (!image) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(Buffer.from(image.bytes), { headers: imageHeaders(image.contentType, image.byteLength) });
}
