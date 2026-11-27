import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import type { DbHandle } from "@/lib/db/client";
import { priceTiers, productVersions, products } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { MEERA_PRICING_SETTINGS, priceBulk, priceSamples } from "@/lib/pricing";
import { getExporterPricing } from "@/lib/settings/pricing";
import { createTestDb } from "@/test/db";
import {
  getProduct,
  getProductVersion,
  getQuoteSnapshot,
  importCatalogueCsv,
  listFamilies,
  listProductHistory,
  nativeCatalogueProvider,
  PimError,
  saveProduct,
  toCatalogueCsv,
  toPricingProduct,
  type ProductInputRaw,
} from "./index";

let handle: DbHandle;
let exporterId: string;

const base = (): ProductInputRaw => ({
  sku: "TB-100",
  name: "Test bag",
  familyCode: "tote_bags",
  moq: 100,
  leadTimeDays: 10,
  currency: "EUR",
  sampleUnitPrice: 200,
  floorUnitPrice: 100,
  attributes: {
    common: { colour_options: ["natural"], max_print_colours: 2, print_area: { amount: "25", unit: "cm" } },
    locales: { en: { marketing_name: "Test bag" } },
  },
  tiers: [{ minQty: 100, unitPrice: 150 }],
});

beforeAll(async () => {
  handle = await createTestDb();
  exporterId = (await seedDemo(handle.db)).exporterId;
});

afterAll(async () => {
  await handle.close();
});

describe("seed", () => {
  it("creates the three demo products at version 1 with full completeness", async () => {
    const ct001 = await getProduct(handle.db, exporterId, "CT-001");
    expect(ct001?.version).toBe(1);
    expect(ct001?.completeness).toBe(100);
    expect(ct001?.tiers).toEqual([
      { minQty: 200, unitPrice: 220 },
      { minQty: 500, unitPrice: 195 },
      { minQty: 2000, unitPrice: 170 },
    ]);
    expect(ct001?.attributes.locales.de?.marketing_name).toBe("Tragetasche aus Naturbaumwolle");
  });

  it("is idempotent: a second run changes nothing", async () => {
    const again = await seedDemo(handle.db);
    expect(again.exporterId).toBe(exporterId);
    expect(again.catalogue.counts).toMatchObject({ created: 0, updated: 0, unchanged: 3, error: 0 });
    const [{ n }] = await handle.db.select({ n: count() }).from(products);
    const [{ v }] = await handle.db.select({ v: count() }).from(productVersions);
    expect(n).toBe(3);
    expect(v).toBe(3);
    expect((await listFamilies(handle.db, exporterId))[0].attributes).toHaveLength(7);
  });

  it("stores pricing settings that reproduce Anna's quote from the catalogue snapshot", async () => {
    const pricing = await getExporterPricing(handle.db, exporterId, "Chennai");
    expect(pricing?.settings).toEqual(MEERA_PRICING_SETTINGS);
    const snapshot = await getQuoteSnapshot(handle.db, exporterId, "ct-001");
    expect(snapshot).not.toBeNull();
    const product = toPricingProduct(snapshot!);
    const bulk = priceBulk(product, pricing!.settings, { quantity: 500, colourCount: 1, incoterm: "FOB" });
    const samples = priceSamples(product, pricing!.settings, { quantity: 5, printed: true, buyerCountry: "DE" });
    expect(bulk.ok && bulk.value.total).toBe(119000);
    expect(samples.ok && samples.value.total).toBe(4500);
  });
});

describe("saveProduct", () => {
  it("creates, versions and keeps old snapshots immutable", async () => {
    const created = await saveProduct(handle.db, exporterId, base(), { actor: "exporter", source: "ui" });
    expect(created.status).toBe("created");

    const updated = await saveProduct(handle.db, exporterId, { ...base(), tiers: [{ minQty: 100, unitPrice: 140 }] }, {
      actor: "exporter",
      source: "ui",
      expectedVersion: 1,
    });
    expect(updated).toMatchObject({ status: "updated", version: 2 });
    expect(updated.changes).toEqual([{ field: "tiers", from: [{ minQty: 100, unitPrice: 150 }], to: [{ minQty: 100, unitPrice: 140 }] }]);

    const v1 = await getProductVersion(handle.db, created.productId, 1);
    const v2 = await getProductVersion(handle.db, created.productId, 2);
    expect(v1?.tiers[0].unitPrice).toBe(150);
    expect(v2?.tiers[0].unitPrice).toBe(140);

    const history = await listProductHistory(handle.db, created.productId);
    expect(history.map((h) => h.version)).toEqual([2, 1]);

    const tierRows = await handle.db.select().from(priceTiers).where(eq(priceTiers.productId, created.productId));
    expect(tierRows).toHaveLength(1);
  });

  it("writes nothing when nothing changed", async () => {
    const result = await saveProduct(handle.db, exporterId, { ...base(), tiers: [{ minQty: 100, unitPrice: 140 }] }, { actor: "exporter", source: "ui" });
    expect(result).toMatchObject({ status: "unchanged", version: 2 });
  });

  it("rejects a stale edit", async () => {
    await expect(
      saveProduct(handle.db, exporterId, { ...base(), name: "Stale" }, { actor: "exporter", source: "ui", expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it.each([
    ["a lowercase-invalid SKU", { sku: "bad sku!" }, "SKU"],
    ["a first tier above MOQ", { moq: 50 }, "lowest tier"],
    ["a floor above the cheapest tier", { floorUnitPrice: 500 }, "floor price"],
    ["a duplicate tier", { tiers: [{ minQty: 100, unitPrice: 1 }, { minQty: 100, unitPrice: 2 }] }, "different minimum"],
    ["a float price", { sampleUnitPrice: 2.5 }, "sampleUnitPrice"],
    ["an unknown family", { familyCode: "shoes" }, "no family"],
  ])("rejects %s", async (_label, patch, message) => {
    const error = await saveProduct(handle.db, exporterId, { ...base(), ...patch } as ProductInputRaw, { actor: "exporter", source: "ui" }).catch((e) => e);
    expect(error).toBeInstanceOf(PimError);
    expect((error as PimError).issues.join(" ")).toContain(message);
  });

  it.each([
    ["an attribute outside the family", { common: { gsm_extra: "x" }, locales: {} }, "not part of this family"],
    ["an unknown select option", { common: { colour_options: ["purple"] }, locales: {} }, "unknown options"],
    ["a translatable value in common", { common: { marketing_name: "x" }, locales: {} }, "translatable"],
    ["a bad measurement unit", { common: { print_area: { amount: "10", unit: "in" } }, locales: {} }, "unit must be"],
    ["an out-of-range integer", { common: { max_print_colours: 9 }, locales: {} }, "at most 6"],
  ])("rejects %s", async (_label, attributes, message) => {
    const error = await saveProduct(handle.db, exporterId, { ...base(), sku: "TB-200", attributes }, { actor: "exporter", source: "ui" }).catch((e) => e);
    expect((error as PimError).issues.join(" ")).toContain(message);
  });

  it("reports completeness for missing required attributes", async () => {
    const result = await saveProduct(handle.db, exporterId, { ...base(), sku: "TB-300", attributes: { common: { colour_options: ["black"] }, locales: {} } }, {
      actor: "exporter",
      source: "ui",
    });
    expect(result.completeness).toBe(25);
    expect(result.missingRequired.sort()).toEqual(["marketing_name", "max_print_colours", "print_area"]);
  });

  it("hides inactive products from quoting but keeps their history", async () => {
    await saveProduct(handle.db, exporterId, { ...base(), sku: "TB-400", active: false }, { actor: "exporter", source: "ui" });
    expect(await getQuoteSnapshot(handle.db, exporterId, "TB-400")).toBeNull();
    expect(await getProduct(handle.db, exporterId, "TB-400")).not.toBeNull();
  });
});

describe("CSV import and export", () => {
  const header =
    "sku,name,family,moq,lead_time_days,currency,sample_unit_price,floor_unit_price,tiers,attr.colour_options,attr.max_print_colours,attr.print_area,attr.marketing_name@en";

  it("reports bad rows with line numbers and imports the good ones", async () => {
    const csv = [
      header,
      "NEW-1,Good bag,tote_bags,100,10,EUR,2.00,,100:1.50,natural,1,20 cm,Good bag",
      "NEW-2,Bad money,tote_bags,100,10,EUR,\"2,00\",,100:1.50,natural,1,20 cm,Bad",
      "NEW-3,Bad tier,tote_bags,100,10,EUR,2.00,,oops,natural,1,20 cm,Bad",
      "NEW-1,Duplicate,tote_bags,100,10,EUR,2.00,,100:1.50,natural,1,20 cm,Dup",
    ].join("\n");
    const report = await importCatalogueCsv(handle.db, exporterId, csv, { dryRun: false });
    expect(report.counts).toEqual({ created: 1, updated: 0, unchanged: 0, error: 3 });
    expect(report.rows.find((r) => r.line === 3)?.errors.join(" ")).toContain("sample_unit_price");
    expect(report.rows.find((r) => r.line === 4)?.errors.join(" ")).toContain("should look like 500:1.95");
    expect(report.rows.find((r) => r.line === 5)?.errors.join(" ")).toContain("already appears on line 2");
  });

  it("dry run previews without writing", async () => {
    const csv = [header, "DRY-1,Dry bag,tote_bags,100,10,EUR,2.00,,100:1.50,natural,1,20 cm,Dry"].join("\n");
    const report = await importCatalogueCsv(handle.db, exporterId, csv, { dryRun: true });
    expect(report.counts.created).toBe(1);
    expect(await getProduct(handle.db, exporterId, "DRY-1")).toBeNull();
  });

  it("re-import updates by SKU and bumps the version", async () => {
    const csv = [header, "NEW-1,Good bag renamed,tote_bags,100,10,EUR,2.00,,100:1.50,natural,1,20 cm,Good bag"].join("\n");
    const report = await importCatalogueCsv(handle.db, exporterId, csv, { dryRun: false });
    expect(report.rows[0]).toMatchObject({ status: "updated", version: 2, changedFields: ["name"] });
  });

  it("rejects missing and unknown columns", async () => {
    const report = await importCatalogueCsv(handle.db, exporterId, "sku,name,colour\nX,Y,Z", { dryRun: true });
    expect(report.fileErrors.join(" ")).toContain('Missing column "moq"');
    expect(report.fileErrors.join(" ")).toContain("Unknown columns: colour");
  });

  it("exports CSV that re-imports with no changes", async () => {
    const provider = nativeCatalogueProvider(handle.db, exporterId);
    const active = await provider.listActive();
    const families = new Map((await listFamilies(handle.db, exporterId)).map((f) => [f.code, f.attributes]));
    const csv = toCatalogueCsv(active, (code) => families.get(code));
    const report = await importCatalogueCsv(handle.db, exporterId, csv, { dryRun: true });
    expect(report.fileErrors).toEqual([]);
    expect(report.counts.error).toBe(0);
    expect(report.counts.unchanged).toBe(active.length);
  });

  it("the fixture CSV matches the seeded catalogue", async () => {
    const csv = await readFile(path.join(process.cwd(), "fixtures", "catalogue.csv"), "utf8");
    const report = await importCatalogueCsv(handle.db, exporterId, csv, { dryRun: true });
    expect(report.counts).toMatchObject({ unchanged: 3, error: 0 });
  });
});
