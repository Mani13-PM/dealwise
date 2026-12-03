import "server-only";
import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { merchants } from "@/lib/db/schema";
import { DEMO_MERCHANT_SLUG } from "@/lib/demo/constants";

export { getDb };

/** The single demo merchant. Throws a clear message if the database was not seeded. */
export async function getDemoMerchant() {
  // Catalogue data is request-time data: never prerender it at build time.
  await connection();
  const [row] = await getDb().select().from(merchants).where(eq(merchants.slug, DEMO_MERCHANT_SLUG));
  if (!row) throw new Error("The demo merchant is missing. Run `pnpm db:setup` to migrate and seed the database.");
  return row;
}
