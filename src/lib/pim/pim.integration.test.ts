import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import type { DbHandle } from "@/lib/db/client";
import { productVariants, productVersions, products } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import {
  getProduct,
  getProductVersion,
  getQuoteSnapshot,
  importCatalogueCsv,
  listFamilies,
  listProductHistory,
  listProducts,
  nativeCatalogueProvider,
  PimError,
  saveProduct,
  toCatalogueCsv,
  type ProductInputRaw,
} from "./index";

let handle: DbHandle;
let merchantId: string;

const base = (): ProductInputRaw => ({
  sku: "TS-100",
  name: "Test kurta",
  familyCode: "ethnicwear",
  category: "Kurta Set",
  leadTimeDays: 2,
  currency: "USD",
  price: 10000,
  minPrice: 9000,
  attributes: { common: { neckline: "round", embellishment: ["thread"] }, locales: {} },
  variants: [
    { size: "S", colour: "White", stock: 2 },
    { size: "M", colour: "White", stock: 0 },
  ],
});

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db, { products: "core" })).merchantId;
});

afterAll(async () => {
  await handle.close();
});

describe("DW-01 seed", () => {
  it("creates 15 fictional products with variants and full completeness", async () => {
    const items = await listProducts(handle.db, merchantId, { includeInactive: true });
    expect(items).toHaveLength(15);
    for (const item of items) {
      expect(item.version).toBe(1);
      expect(item.completeness).toBe(100);
      expect(item.stock.length).toBeGreaterThan(0);
      expect(item.currency).toBe("USD");
    }
    expect(items.find((p) => p.sku === "SH-512")?.availability).toBe("out_of_stock");
    expect(items.find((p) => p.sku === "LG-125")?.availability).toBe("made_to_order");
    expect(items.find((p) => p.sku === "LG-102")?.availability).toBe("in_stock");
  });

  it("is idempotent: a second run changes nothing", async () => {
    const again = await seedDemo(handle.db, { products: "core" });
    expect(again.catalogue.counts).toMatchObject({ created: 0, updated: 0, error: 0 });
    const [{ n }] = await handle.db.select({ n: count() }).from(products);
    expect(n).toBe(15);
  });
});

describe("DW-01 saveProduct", () => {
  it("creates, versions and keeps old snapshots immutable", async () => {
    const created = await saveProduct(handle.db, merchantId, base(), { actor: "merchant", source: "ui" });
    expect(created).toMatchObject({ status: "created", version: 1 });
    const updated = await saveProduct(handle.db, merchantId, { ...base(), price: 11000 }, { actor: "merchant", source: "ui", expectedVersion: 1 });
    expect(updated).toMatchObject({ status: "updated", version: 2 });
    expect(updated.changes.map((c) => c.field)).toEqual(["price"]);
    const v1 = await getProductVersion(handle.db, created.productId, 1);
    expect(v1?.price).toBe(10000);
    expect(v1?.variants.map((v) => v.sku)).toEqual(["TS-100-S-WHITE", "TS-100-M-WHITE"]);
    expect((await getQuoteSnapshot(handle.db, merchantId, "ts-100"))?.price).toBe(11000);
    expect(await listProductHistory(handle.db, created.productId)).toHaveLength(2);
  });

  it("updates stock without creating a new version", async () => {
    const before = await getProduct(handle.db, merchantId, "TS-100");
    const result = await saveProduct(handle.db, merchantId, { ...base(), price: 11000, variants: [{ size: "S", colour: "White", stock: 5 }, { size: "M", colour: "White", stock: 1 }] }, { actor: "merchant", source: "ui" });
    expect(result).toMatchObject({ status: "unchanged", stockChanged: true, version: before!.version });
    const after = await getProduct(handle.db, merchantId, "TS-100");
    expect(after?.stock.map((v) => v.stock)).toEqual([5, 1]);
  });

  it("adds and removes variants as a new version", async () => {
    const result = await saveProduct(handle.db, merchantId, { ...base(), price: 11000, variants: [{ size: "L", colour: "White", stock: 3 }] }, { actor: "merchant", source: "ui" });
    expect(result.status).toBe("updated");
    expect(result.changes.map((c) => c.field)).toContain("variants");
    const rows = await handle.db.select().from(productVariants).where(eq(productVariants.productId, result.productId));
    expect(rows.map((r) => r.sku)).toEqual(["TS-100-L-WHITE"]);
  });

  it("writes nothing when nothing changed", async () => {
    const before = await handle.db.select({ n: count() }).from(productVersions);
    const result = await saveProduct(handle.db, merchantId, { ...base(), price: 11000, variants: [{ size: "L", colour: "White", stock: 3 }] }, { actor: "merchant", source: "ui" });
    expect(result).toMatchObject({ status: "unchanged", stockChanged: false });
    expect(await handle.db.select({ n: count() }).from(productVersions)).toEqual(before);
  });

  it("rejects a stale edit", async () => {
    await expect(saveProduct(handle.db, merchantId, { ...base(), name: "Renamed" }, { actor: "merchant", source: "ui", expectedVersion: 1 })).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("rejects attributes that break the family rules and reports completeness", async () => {
    await expect(
      saveProduct(handle.db, merchantId, { ...base(), sku: "TS-101", attributes: { common: { neckline: "square" }, locales: {} } }, { actor: "merchant", source: "ui" }),
    ).rejects.toBeInstanceOf(PimError);
    const partial = await saveProduct(handle.db, merchantId, { ...base(), sku: "TS-102", attributes: { common: { neckline: "round" }, locales: {} } }, { actor: "merchant", source: "ui" });
    expect(partial.missingRequired).toEqual(["embellishment"]);
    expect(partial.completeness).toBe(50);
  });

  it("hides inactive products from quoting but keeps their history", async () => {
    await saveProduct(handle.db, merchantId, { ...base(), sku: "TS-103", active: false }, { actor: "merchant", source: "ui" });
    expect(await getQuoteSnapshot(handle.db, merchantId, "TS-103")).toBeNull();
    expect((await getProduct(handle.db, merchantId, "TS-103"))?.availability).toBe("out_of_stock");
    expect(await nativeCatalogueProvider(handle.db, merchantId).getCurrent("TS-103")).toBeNull();
  });
});

describe("DW-01 CSV import and export", () => {
  const header = "sku,name,family,category,currency,price,lead_time_days,variants,attr.neckline,attr.embellishment";

  it("reports bad rows with line numbers and imports the good ones", async () => {
    const report = await importCatalogueCsv(
      handle.db,
      merchantId,
      `${header}\nCS-1,Good,ethnicwear,Saree,USD,120.00,2,Free Size/Red:3,boat,zari\nCS-2,Bad,ethnicwear,Saree,USD,12.345,2,Free Size/Red:3,boat,zari\n`,
      { dryRun: false },
    );
    expect(report.counts).toMatchObject({ created: 1, error: 1 });
    expect(report.rows[1]).toMatchObject({ line: 3, sku: "CS-2" });
  });

  it("dry run previews without writing", async () => {
    const report = await importCatalogueCsv(handle.db, merchantId, `${header}\nCS-9,Preview,ethnicwear,Saree,USD,100,2,Free Size/Red:3,boat,zari\n`, { dryRun: true });
    expect(report.counts.created).toBe(1);
    expect(await getProduct(handle.db, merchantId, "CS-9")).toBeNull();
  });

  it("exports CSV that re-imports with no changes", async () => {
    const items = await listProducts(handle.db, merchantId, { includeInactive: true });
    const families = await listFamilies(handle.db, merchantId);
    const csv = toCatalogueCsv(items, (code) => families.find((f) => f.code === code)?.attributes);
    const report = await importCatalogueCsv(handle.db, merchantId, csv, { dryRun: true });
    expect(report.fileErrors).toEqual([]);
    expect(report.counts).toMatchObject({ created: 0, updated: 0, error: 0, unchanged: items.length });
  });

  it("the fixture CSV matches the seeded catalogue", async () => {
    const csv = await readFile(path.join(process.cwd(), "fixtures", "catalogue.csv"), "utf8");
    const report = await importCatalogueCsv(handle.db, merchantId, csv, { dryRun: true });
    expect(report.counts).toMatchObject({ unchanged: 15, error: 0 });
    const [{ n }] = await handle.db.select({ n: count() }).from(products).where(eq(products.merchantId, merchantId));
    expect(n).toBeGreaterThanOrEqual(15);
  });
});
