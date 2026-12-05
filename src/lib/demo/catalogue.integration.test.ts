import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { DbHandle } from "@/lib/db/client";
import { orderLineItems, orders, productImages, products, productVariants } from "@/lib/db/schema";
import { createTestDb } from "@/test/db";
import { addProductImage, getProduct, importCatalogueCsv, listFamilies, listProducts, PimError, productInputSchema, saveProduct, sniffImageType, toCatalogueCsv, type ProductInputRaw, type ProductSummary } from "@/lib/pim";
import { CORE_SKUS } from "./catalogue";
import { productIllustration } from "./images";
import { seedDemo } from "./seed";

let handle: DbHandle;
let merchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
});
afterAll(async () => handle.close());

/** The product as editor input, with optional overrides. */
function asInput(p: ProductSummary, overrides: Partial<ProductInputRaw> = {}): ProductInputRaw {
  return {
    sku: p.sku,
    name: p.name,
    familyCode: p.familyCode,
    description: p.description,
    searchDescription: p.searchDescription,
    category: p.category,
    fabric: p.fabric,
    style: p.style,
    occasions: p.occasions,
    colours: p.colours,
    currency: p.currency,
    price: p.price,
    minPrice: p.minPrice,
    madeToOrder: p.madeToOrder,
    leadTimeDays: p.leadTimeDays,
    active: p.active,
    attributes: p.attributes,
    variants: p.stock.map((v) => ({ size: v.size, colour: v.colour, stock: v.stock })),
    ...overrides,
  };
}

describe("DW-18 seeded catalogue", () => {
  it("loads 50 ± 5 valid products, each with variants, full completeness and one PNG image", async () => {
    const items = await listProducts(handle.db, merchantId, { includeInactive: true });
    expect(items.length).toBeGreaterThanOrEqual(45);
    expect(items.length).toBeLessThanOrEqual(55);
    for (const item of items) {
      expect(item.completeness, item.sku).toBe(100);
      expect(item.stock.length, item.sku).toBeGreaterThan(0);
      expect(item.imageIds, item.sku).toHaveLength(1);
      expect(item.searchDescription.length, item.sku).toBeGreaterThan(0);
    }
    expect(items.filter((i) => i.availability === "out_of_stock").length).toBeGreaterThan(0);
  });

  it("stores every seeded image as a PNG that passes the upload check", async () => {
    const rows = await handle.db.select({ contentType: productImages.contentType, bytes: productImages.bytes }).from(productImages).where(eq(productImages.merchantId, merchantId));
    expect(rows.length).toBeGreaterThanOrEqual(45);
    for (const row of rows) {
      expect(row.contentType).toBe("image/png");
      expect(sniffImageType(row.bytes)).toBe("image/png");
    }
  });

  it("keeps every SKU the seeded customers' past orders point at", async () => {
    const lines = await handle.db
      .select({ productId: orderLineItems.productId })
      .from(orderLineItems)
      .innerJoin(orders, eq(orders.id, orderLineItems.orderId))
      .where(eq(orders.merchantId, merchantId));
    expect(lines.length).toBeGreaterThan(0);
    const ids = [...new Set(lines.map((l) => l.productId).filter((id): id is string => id !== null))];
    const found = await handle.db.select({ sku: products.sku }).from(products).where(and(eq(products.merchantId, merchantId), inArray(products.id, ids)));
    expect(found.map((f) => f.sku).sort()).toEqual(expect.arrayContaining(["AK-210", "AK-214", "AK-220", "KS-410", "SR-305"]));
    expect(found).toHaveLength(ids.length);
  });

  it("re-seeding changes nothing and keeps a seller's edited search description", async () => {
    const product = (await getProduct(handle.db, merchantId, "LG-102"))!;
    const edited = await saveProduct(handle.db, merchantId, asInput(product, { searchDescription: "pastel lehnga for my cousin's shaadi" }), { actor: "merchant", source: "ui" });
    expect(edited.status).toBe("updated");
    const again = await seedDemo(handle.db);
    expect(again.catalogue.counts).toMatchObject({ created: 0, updated: 0, error: 0 });
    const after = (await getProduct(handle.db, merchantId, "LG-102"))!;
    expect(after.searchDescription).toBe("pastel lehnga for my cousin's shaadi");
    expect(after.imageIds).toHaveLength(1);
  });

  it("replaces SVG illustrations from older seeds with the PNG, but keeps a seller's own photo", async () => {
    const older = (await getProduct(handle.db, merchantId, "SR-301"))!;
    const own = (await getProduct(handle.db, merchantId, "SR-305"))!;
    // A database seeded before DW-18 holds two SVG illustrations and no PNG.
    await handle.db.delete(productImages).where(eq(productImages.productId, older.id));
    const svg = productIllustration({ name: older.name, category: older.category, colour: "Navy" });
    await addProductImage(handle.db, merchantId, older.id, svg, { trustedSvg: true });
    await addProductImage(handle.db, merchantId, older.id, svg, { trustedSvg: true });
    // The seller replaced SR-305's picture with their own photo.
    const [ownImage] = await handle.db.select().from(productImages).where(eq(productImages.productId, own.id));
    await handle.db.update(productImages).set({ alt: "seller's photo" }).where(eq(productImages.id, ownImage.id));

    await seedDemo(handle.db);
    const olderImages = await handle.db.select().from(productImages).where(eq(productImages.productId, older.id));
    expect(olderImages.map((i) => i.contentType)).toEqual(["image/png"]);
    const ownImages = await handle.db.select().from(productImages).where(eq(productImages.productId, own.id));
    expect(ownImages.map((i) => i.alt)).toEqual(["seller's photo"]);
  });

  it("reports a product as updated when re-seeding only resets its stock", async () => {
    const product = (await getProduct(handle.db, merchantId, "KS-410"))!;
    const [variant] = await handle.db.select().from(productVariants).where(eq(productVariants.productId, product.id));
    await handle.db.update(productVariants).set({ stock: variant.stock + 5 }).where(eq(productVariants.id, variant.id));
    const report = await seedDemo(handle.db);
    expect(report.catalogue.rows.find((row) => row.sku === "KS-410")).toMatchObject({ status: "updated", version: product.version });
    const [reset] = await handle.db.select().from(productVariants).where(eq(productVariants.id, variant.id));
    expect(reset.stock).toBe(variant.stock);
  });

  it("seeds only the 15 original products with the core option", async () => {
    const core = await createTestDb();
    try {
      const result = await seedDemo(core.db, { products: "core" });
      expect(result.catalogue.counts).toMatchObject({ created: CORE_SKUS.length, error: 0 });
      expect((await listProducts(core.db, result.merchantId, { includeInactive: true })).map((p) => p.sku).sort()).toEqual([...CORE_SKUS].sort());
    } finally {
      await core.close();
    }
  });
});

describe("DW-18 search description edits", () => {
  it("an edit bumps the version; a stock edit does not", async () => {
    const product = (await getProduct(handle.db, merchantId, "SR-301"))!;
    const text = await saveProduct(handle.db, merchantId, asInput(product, { searchDescription: "red banarasi saadi for a wedding" }), { actor: "merchant", source: "ui", expectedVersion: product.version });
    expect(text).toMatchObject({ status: "updated", version: product.version + 1 });
    expect(text.changes.map((c) => c.field)).toEqual(["searchDescription"]);

    const fresh = (await getProduct(handle.db, merchantId, "SR-301"))!;
    const stock = await saveProduct(handle.db, merchantId, asInput(fresh, { variants: fresh.stock.map((v) => ({ size: v.size, colour: v.colour, stock: v.stock + 1 })) }), { actor: "merchant", source: "ui" });
    expect(stock).toMatchObject({ status: "unchanged", stockChanged: true, version: fresh.version });
  });

  it("is limited to 500 characters", async () => {
    const product = (await getProduct(handle.db, merchantId, "SR-301"))!;
    expect(productInputSchema.safeParse(asInput(product, { searchDescription: "x".repeat(501) })).success).toBe(false);
    await expect(saveProduct(handle.db, merchantId, asInput(product, { searchDescription: "x".repeat(501) }), { actor: "merchant", source: "ui" })).rejects.toBeInstanceOf(PimError);
  });
});

describe("DW-18 CSV", () => {
  it("export then import round-trips the search description", async () => {
    const families = await listFamilies(handle.db, merchantId);
    const lookup = (code: string) => families.find((f) => f.code === code)?.attributes;
    const items = await listProducts(handle.db, merchantId, { includeInactive: true });
    const csv = toCatalogueCsv(items, lookup);
    expect(csv.split("\n")[0]).toContain("search_description");

    const before = (await getProduct(handle.db, merchantId, "KS-410"))!;
    await saveProduct(handle.db, merchantId, asInput(before, { searchDescription: "changed" }), { actor: "merchant", source: "ui" });
    const report = await importCatalogueCsv(handle.db, merchantId, csv, { dryRun: false });
    expect(report.counts.error).toBe(0);
    expect((await getProduct(handle.db, merchantId, "KS-410"))!.searchDescription).toBe(before.searchDescription);
    expect((await importCatalogueCsv(handle.db, merchantId, csv, { dryRun: true })).counts).toMatchObject({ created: 0, updated: 0, error: 0 });
  });

  it("a file without the column keeps the stored search description", async () => {
    const before = (await getProduct(handle.db, merchantId, "AK-214"))!;
    const header = "sku,name,family,category,currency,price,lead_time_days,variants,attr.neckline,attr.embellishment";
    const row = `AK-214,Midnight Blue Anarkali,ethnicwear,Anarkali,USD,165.00,3,S/Navy:2,v_neck,thread`;
    const report = await importCatalogueCsv(handle.db, merchantId, `${header}\n${row}\n`, { dryRun: false });
    expect(report.counts.error).toBe(0);
    expect((await getProduct(handle.db, merchantId, "AK-214"))!.searchDescription).toBe(before.searchDescription);
  });
});
