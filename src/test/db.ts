import { createDb, type DbHandle } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";

/** A fresh, migrated in-memory Postgres (PGlite) for one test file. */
export async function createTestDb(): Promise<DbHandle> {
  const handle = createDb({ pgliteDataDir: "memory://" });
  await runMigrations(handle);
  return handle;
}
