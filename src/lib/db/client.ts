import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * Database access.
 *
 * - DATABASE_URL=postgres://… or postgresql://… uses postgres-js with
 *   prepared statements off (required by poolers such as Supabase/PgBouncer).
 * - Otherwise an embedded PGlite (real Postgres compiled to WASM) stores data
 *   in PGLITE_DATA_DIR (default ./.data/pglite). This keeps local setup to zero
 *   accounts; production should point DATABASE_URL at a real Postgres.
 */

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Schema = typeof schema;

export type DbDriver = "postgres" | "pglite";

export interface DbHandle {
  db: Db;
  driver: DbDriver;
  close: () => Promise<void>;
}

export function isPostgresUrl(url: string | undefined): url is string {
  return !!url && /^postgres(ql)?:\/\//i.test(url);
}

export function createDb(options: { url?: string; pgliteDataDir?: string } = {}): DbHandle {
  if (isPostgresUrl(options.url)) {
    const client = postgres(options.url, { prepare: false, max: 10 });
    return {
      db: drizzlePostgres({ client, schema }) as unknown as Db,
      driver: "postgres",
      close: () => client.end(),
    };
  }
  // `memory://` keeps everything in-process (tests); any other value is a directory.
  const dataDir = options.pgliteDataDir ?? "./.data/pglite";
  if (!dataDir.includes("://")) mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  return {
    db: drizzlePglite({ client, schema }) as unknown as Db,
    driver: "pglite",
    close: () => client.close(),
  };
}

const globalForDb = globalThis as unknown as { __exportquoteDb?: DbHandle };

/** Process-wide database handle (reused across dev hot reloads). */
export function getDb(): Db {
  if (!globalForDb.__exportquoteDb) {
    globalForDb.__exportquoteDb = createDb({
      url: process.env.DATABASE_URL,
      pgliteDataDir: process.env.PGLITE_DATA_DIR,
    });
  }
  return globalForDb.__exportquoteDb.db;
}
