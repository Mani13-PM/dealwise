import { TransactionRollbackError } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import type { FamilyAttribute } from "./attributes";
import { parseCatalogueCsv } from "./csv";
import { PimError } from "./errors";
import { listFamilies, saveProductInTx, type SaveResult } from "./service";

export interface ImportRowReport {
  line: number;
  sku: string;
  status: "created" | "updated" | "unchanged" | "error";
  errors: string[];
  version?: number;
  changedFields?: string[];
}

export interface ImportReport {
  dryRun: boolean;
  fileErrors: string[];
  rows: ImportRowReport[];
  counts: Record<ImportRowReport["status"], number>;
}

class DryRunRollback extends Error {}

/**
 * Imports catalogue CSV. Valid rows are saved in one transaction (all or
 * nothing at the database level); invalid rows are reported and skipped.
 * With dryRun the same work runs and is rolled back, so the preview shows
 * exactly what an import would do.
 */
export async function importCatalogueCsv(db: Db, merchantId: string, text: string, opts: { dryRun: boolean; source?: "csv" | "seed"; actor?: "merchant" | "system" }): Promise<ImportReport> {
  const families = new Map<string, FamilyAttribute[]>((await listFamilies(db, merchantId)).map((f) => [f.code, f.attributes]));
  const parsed = parseCatalogueCsv(text, (code) => families.get(code));
  const counts = { created: 0, updated: 0, unchanged: 0, error: 0 };
  if (parsed.fileErrors.length) return { dryRun: opts.dryRun, fileErrors: parsed.fileErrors, rows: [], counts };

  const reports: ImportRowReport[] = [];
  const run = async () => {
    try {
      await db.transaction(async (tx) => {
        for (const row of parsed.rows) {
          if (!row.input) {
            reports.push({ line: row.line, sku: row.sku, status: "error", errors: row.errors });
            continue;
          }
          let result: SaveResult;
          try {
            result = await saveProductInTx(tx, merchantId, row.input, { actor: opts.actor ?? "merchant", source: opts.source ?? "csv" });
          } catch (error) {
            if (error instanceof PimError) {
              reports.push({ line: row.line, sku: row.sku, status: "error", errors: error.issues });
              continue;
            }
            throw error;
          }
          reports.push({
            line: row.line,
            sku: row.sku,
            status: result.status === "unchanged" && result.stockChanged ? "updated" : result.status,
            errors: [],
            version: result.version,
            changedFields: result.changes.map((c) => c.field),
          });
        }
        if (opts.dryRun) throw new DryRunRollback();
      });
    } catch (error) {
      if (!(error instanceof DryRunRollback || error instanceof TransactionRollbackError)) throw error;
    }
  };
  await run();
  for (const r of reports) counts[r.status] += 1;
  return { dryRun: opts.dryRun, fileErrors: [], rows: reports, counts };
}
