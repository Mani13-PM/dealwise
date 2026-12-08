/**
 * Demo data check (DW-16 step 4). Exits 1 when anything is found.
 *   pnpm check:data
 * Reads the database the app uses (DATABASE_URL, else the embedded PGlite in
 * PGLITE_DATA_DIR) and checks that every email and phone is fictional, every
 * merchant is marked fictional and no product text names a real brand.
 * Findings name the row and field, never the value.
 */
import { createDb } from "../src/lib/db/client";
import { checkDemoData } from "../src/lib/demo/data-check";

async function main() {
  const handle = createDb({ url: process.env.DATABASE_URL, pgliteDataDir: process.env.PGLITE_DATA_DIR });
  try {
    const issues = await checkDemoData(handle.db);
    if (issues.length) {
      console.error(`Demo data check: ${issues.length} issue(s).`);
      for (const i of issues) console.error(`  ${i.table} ${i.id} ${i.field}: ${i.problem}`);
      process.exitCode = 1;
    } else {
      console.log(`Demo data check: all emails and phones are fictional and no product names a real brand (${handle.driver}).`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
