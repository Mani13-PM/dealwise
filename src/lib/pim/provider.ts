import type { Db } from "@/lib/db/client";
import { getProductVersion, getQuoteSnapshot, listProducts } from "./service";
import type { VersionedSnapshot } from "./snapshot";

/**
 * The seam the rest of ExportQuote uses to read the catalogue. Matching and
 * quoting depend on this interface only, so an external PIM (for example an
 * UnoPIM API adapter) can replace the native implementation later without
 * touching quote code. Quotes always store (productId, version).
 */
export interface CatalogueProvider {
  /** Active products as current snapshots, for AI matching. */
  listActive(): Promise<VersionedSnapshot[]>;
  /** Current snapshot of one active product, or null. */
  getCurrent(sku: string): Promise<VersionedSnapshot | null>;
  /** Exact snapshot a quote was priced from. */
  getVersion(productId: string, version: number): Promise<VersionedSnapshot | null>;
}

export function nativeCatalogueProvider(db: Db, exporterId: string): CatalogueProvider {
  return {
    async listActive() {
      const items = await listProducts(db, exporterId);
      const snapshots = await Promise.all(items.map((p) => getProductVersion(db, p.id, p.version)));
      return snapshots.filter((s): s is VersionedSnapshot => s !== null);
    },
    getCurrent: (sku) => getQuoteSnapshot(db, exporterId, sku),
    getVersion: (productId, version) => getProductVersion(db, productId, version),
  };
}
