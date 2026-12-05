/**
 * Database CLI.
 *   pnpm db:migrate   apply migrations
 *   pnpm db:seed      seed the demo merchant, pricing rules and catalogue (idempotent)
 *   pnpm db:setup     both
 * Uses DATABASE_URL when it is a postgres:// URL, otherwise the embedded PGlite in PGLITE_DATA_DIR.
 */
import { createDb } from "../src/lib/db/client";
import { runMigrations } from "../src/lib/db/migrate";
import { seedDemo } from "../src/lib/demo/seed";

async function main() {
  const command = process.argv[2];
  if (!["migrate", "seed", "setup"].includes(command ?? "")) {
    console.error("Usage: tsx scripts/db.ts <migrate|seed|setup>");
    process.exit(2);
  }
  const handle = createDb({ url: process.env.DATABASE_URL, pgliteDataDir: process.env.PGLITE_DATA_DIR });
  console.log(`Database: ${handle.driver === "postgres" ? "Postgres (DATABASE_URL)" : `embedded PGlite (${process.env.PGLITE_DATA_DIR ?? "./.data/pglite"})`}`);
  try {
    if (command === "migrate" || command === "setup") {
      await runMigrations(handle);
      console.log("Migrations applied.");
    }
    if (command === "seed" || command === "setup") {
      const { catalogue, buyers } = await seedDemo(handle.db, { buyerPassword: process.env.DEMO_BUYER_PASSWORD?.trim() || undefined });
      const { created, updated, unchanged, error } = catalogue.counts;
      console.log(`Seeded the fictional demo store. Catalogue: ${created} created, ${updated} updated, ${unchanged} unchanged, ${error} rejected.`);
      console.log(buyers ? `Demo buyer sign-ins: ${buyers} (password from DEMO_BUYER_PASSWORD).` : "Demo buyer sign-ins are off: set DEMO_BUYER_PASSWORD to turn them on.");
      for (const row of catalogue.rows.filter((r) => r.status === "error")) console.log(`  line ${row.line} ${row.sku}: ${row.errors.join("; ")}`);
      if (error > 0) process.exitCode = 1;
    }
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
