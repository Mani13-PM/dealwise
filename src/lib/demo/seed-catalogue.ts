import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { pimAttributes, productImages, products } from "@/lib/db/schema";
import {
  addProductImage,
  assignAttributeToFamily,
  deleteProductImage,
  ensureFamily,
  listProducts,
  PimError,
  saveProductInTx,
  type ImportReport,
  type ImportRowReport,
  type ProductCurrency,
} from "@/lib/pim";
import { catalogueImagePath, CORE_SKUS, loadCatalogueFixture, toProductInput, type CatalogueFixtureProduct } from "./catalogue";

/** Dupattas have no neckline or sleeves, so they get their own small family. */
const ACCESSORY_ATTRIBUTES = [
  { code: "embellishment", group: "design", required: true },
  { code: "care_instructions", group: "content", required: false },
];

export interface CatalogueSeedOptions {
  /** "core" seeds only the 15 DW-01 products; tests that assert exact search results use it. Default "all". */
  products?: "all" | "core";
}

/**
 * Seeds the fictional catalogue (DW-18) from fixtures/catalogue-50.json, with
 * one PNG illustration per product (G23). Expects the ethnicwear family and its
 * attributes to exist. Safe to run repeatedly.
 */
export async function seedCatalogueFixture(db: Db, merchantId: string, opts: CatalogueSeedOptions = {}): Promise<ImportReport> {
  const accessories = await ensureFamily(db, merchantId, "accessories", "Dupattas and accessories");
  for (const [index, { code, group, required }] of ACCESSORY_ATTRIBUTES.entries()) {
    const [attribute] = await db
      .select({ id: pimAttributes.id })
      .from(pimAttributes)
      .where(and(eq(pimAttributes.merchantId, merchantId), eq(pimAttributes.code, code)));
    await assignAttributeToFamily(db, accessories.id, attribute.id, { groupCode: group, required, position: index });
  }

  const fixture = loadCatalogueFixture();
  const core = new Set<string>(CORE_SKUS);
  const entries = fixture.products.filter((p) => opts.products !== "core" || core.has(p.sku));
  const report = await upsertProducts(db, merchantId, entries, fixture.currency);

  // One PNG per product. Earlier seeds stored SVG illustrations; sellers
  // cannot upload SVG, so any SVG is the seed's own and is replaced.
  const bySku = new Map((await listProducts(db, merchantId, { includeInactive: true })).map((p) => [p.sku, p]));
  for (const entry of entries) {
    const item = bySku.get(entry.sku);
    if (!item) continue;
    const images = await db.select({ id: productImages.id, contentType: productImages.contentType }).from(productImages).where(eq(productImages.productId, item.id));
    if (images.some((i) => i.contentType !== "image/svg+xml")) continue;
    for (const svg of images) await deleteProductImage(db, merchantId, svg.id);
    const bytes = new Uint8Array(await readFile(catalogueImagePath(entry.sku)));
    await addProductImage(db, merchantId, item.id, bytes, { alt: `${item.name} (illustration)` });
  }
  return report;
}

/**
 * Upserts fixture products by SKU through saveProductInTx, so versions and
 * completeness work as for any edit. A search description the seller has
 * already set is kept; everything else follows the fixture.
 */
async function upsertProducts(db: Db, merchantId: string, entries: CatalogueFixtureProduct[], currency: ProductCurrency): Promise<ImportReport> {
  const rows: ImportRowReport[] = [];
  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ sku: products.sku, searchDescription: products.searchDescription })
      .from(products)
      .where(eq(products.merchantId, merchantId));
    const stored = new Map(existing.map((p) => [p.sku, p.searchDescription]));
    for (const [index, entry] of entries.entries()) {
      const input = toProductInput(entry, currency);
      if (stored.get(input.sku)) input.searchDescription = undefined;
      try {
        const result = await saveProductInTx(tx, merchantId, input, { actor: "system", source: "seed" });
        rows.push({
          line: index + 1,
          sku: input.sku,
          status: result.status === "unchanged" && result.stockChanged ? "updated" : result.status,
          errors: [],
          version: result.version,
          changedFields: result.changes.map((c) => c.field),
        });
      } catch (error) {
        if (!(error instanceof PimError)) throw error;
        rows.push({ line: index + 1, sku: input.sku, status: "error", errors: error.issues });
      }
    }
  });
  const counts = { created: 0, updated: 0, unchanged: 0, error: 0 };
  for (const r of rows) counts[r.status] += 1;
  return { dryRun: false, fileErrors: [], rows, counts };
}
