import { listFamilies, listProducts, toCatalogueCsv } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";


// Route handlers run on the Node.js runtime by default; with cacheComponents the
// `runtime` segment option is not allowed, so it is not set here.
export async function GET() {
  await requireSession();
  const db = getDb();
  const merchant = await getDemoMerchant();
  const families = new Map((await listFamilies(db, merchant.id)).map((f) => [f.code, f.attributes]));
  // Archived products are included (active=false) so an export is a full backup.
  const items = await listProducts(db, merchant.id, { includeInactive: true });
  const csv = toCatalogueCsv(items, (code) => families.get(code));
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="catalogue-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
