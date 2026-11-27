import "server-only";
import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { exporters } from "@/lib/db/schema";
import { DEMO_EXPORTER_SLUG } from "@/lib/demo/constants";

export { getDb };

/** The single demo exporter. Throws a clear message if the database was not seeded. */
export async function getDemoExporter() {
  // Catalogue data is request-time data: never prerender it at build time.
  await connection();
  const [row] = await getDb().select().from(exporters).where(eq(exporters.slug, DEMO_EXPORTER_SLUG));
  if (!row) throw new Error("The demo exporter is missing. Run `pnpm db:setup` to migrate and seed the database.");
  return row;
}
