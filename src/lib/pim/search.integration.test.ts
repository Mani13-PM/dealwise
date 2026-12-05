import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { merchants } from "@/lib/db/schema";
import { DEMO_MERCHANT_SLUG } from "@/lib/demo/constants";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { getProductDetail, parseProductSearch, PimError, saveProduct, searchProducts, SEARCH_MAX_LIMIT, type ProductSearch } from "./index";

let handle: DbHandle;
let merchantId: string;

vi.mock("@/server/db", () => ({ getDb: () => handle.db }));

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db, { products: "core" })).merchantId;
});
afterAll(async () => handle.close());

const skus = async (search: ProductSearch) => (await searchProducts(handle.db, merchantId, search)).map((p) => p.sku);

describe("DW-03 product search", () => {
  it("ranks keyword matches, best first", async () => {
    const results = await skus({ q: "pink lehenga for a wedding" });
    expect(results[0]).toBe("LG-102");
    expect(results).not.toContain("KS-415");
  });

  it("understands plurals and common spellings", async () => {
    expect(await skus({ q: "sarees" })).toEqual(expect.arrayContaining(["SR-301", "SR-305"]));
    expect((await skus({ q: "sari" })).sort()).toEqual(["SR-301", "SR-305"]);
  });

  it("returns nothing for a keyword the catalogue does not have", async () => {
    expect(await skus({ q: "tuxedo" })).toEqual([]);
  });

  it("filters by category", async () => {
    expect((await skus({ category: "Anarkali" })).sort()).toEqual(["AK-210", "AK-214", "AK-220"]);
    expect((await skus({ category: "kurta sets" })).sort()).toEqual(["KS-410", "KS-415"]);
  });

  it("filters by colour, including shades of a colour", async () => {
    const pink = await skus({ colour: "pink", limit: SEARCH_MAX_LIMIT });
    expect(pink).toEqual(expect.arrayContaining(["LG-102", "AK-210", "AK-220"]));
    expect(pink).not.toContain("SH-505");
  });

  it("needs the size in stock in the requested colour", async () => {
    // LG-102 has L only in lavender (L/Pink is sold out).
    const results = await skus({ colour: "pink", size: "L", limit: SEARCH_MAX_LIMIT });
    expect(results).toEqual(expect.arrayContaining(["AK-210", "AK-220"]));
    expect(results).not.toContain("LG-102");
  });

  it("treats free size and made-to-order products as available in any listed size", async () => {
    const xl = await skus({ size: "XL", limit: SEARCH_MAX_LIMIT });
    expect(xl).toEqual(expect.arrayContaining(["AK-214", "SR-301", "LG-125"]));
    expect(xl).not.toContain("LG-118"); // XL is sold out
  });

  it("offers made-to-order pieces only in colours they can be made in", async () => {
    const green = await skus({ colour: "green", size: "M", limit: SEARCH_MAX_LIMIT });
    expect(green).toEqual(expect.arrayContaining(["LG-125", "LG-130"])); // emerald, and a custom-colour lehenga
    expect(await skus({ colour: "pink", limit: SEARCH_MAX_LIMIT })).not.toContain("LG-125");
  });

  it("filters by maximum price, cheapest first", async () => {
    expect(await skus({ maxPriceMinor: 15000, currency: "USD" })).toEqual(["KS-410", "KS-415", "IW-608", "AK-220", "SH-505"]);
  });

  it("filters by occasion", async () => {
    expect((await skus({ occasion: "mehendi" })).sort()).toEqual(["IW-608", "KS-410", "KS-415", "SH-505"]);
  });

  it("leaves out sold-out products unless asked", async () => {
    expect(await skus({ q: "black sequin sharara" })).not.toContain("SH-512");
    const [card] = await searchProducts(handle.db, merchantId, { q: "black sequin sharara", includeOutOfStock: true });
    expect(card).toMatchObject({ sku: "SH-512", availability: "out_of_stock", sizesAvailable: [] });
  });

  it("never returns inactive products", async () => {
    await saveProduct(
      handle.db,
      merchantId,
      { sku: "XX-999", name: "Retired Lehenga", category: "Lehenga", currency: "USD", price: 10000, leadTimeDays: 3, active: false, variants: [{ size: "M", colour: "Pink", stock: 5 }] },
      { actor: "merchant", source: "ui" },
    );
    expect(await skus({ q: "retired lehenga", includeOutOfStock: true, limit: SEARCH_MAX_LIMIT })).not.toContain("XX-999");
    expect(await getProductDetail(handle.db, merchantId, "XX-999")).toBeNull();
  });

  it("caps results at the limit", async () => {
    expect(await skus({})).toHaveLength(6);
    expect(await skus({ limit: 3 })).toHaveLength(3);
  });

  it("returns cards without private pricing or stock counts", async () => {
    const [card] = await searchProducts(handle.db, merchantId, { q: "pastel lehenga" });
    expect(card).toMatchObject({ sku: "LG-102", price: 22000, currency: "USD", priceFormatted: expect.stringContaining("220.00"), availability: "in_stock", sizesAvailable: ["S", "M", "L"] });
    expect(card.imageUrl).toMatch(/^\/api\/images\/[0-9a-f-]{36}$/);
    expect(JSON.stringify(card)).not.toMatch(/minPrice|19500|"stock"/);
  });

  it("only searches the given merchant's catalogue", async () => {
    const [other] = await handle.db.insert(merchants).values({ slug: "other-shop", name: "Other Shop", country: "US", contactEmail: "hi@other.example" }).returning();
    expect(await searchProducts(handle.db, other.id, { q: "lehenga" })).toEqual([]);
    expect(await getProductDetail(handle.db, other.id, "LG-102")).toBeNull();
  });
});

describe("DW-03 search input", () => {
  it("parses query strings and tool input in major units", () => {
    expect(parseProductSearch({ q: " pink ", maxPrice: "200", limit: "50", includeOutOfStock: "true" }, "USD")).toMatchObject({
      q: "pink",
      maxPriceMinor: 20000,
      currency: "USD",
      limit: SEARCH_MAX_LIMIT,
      includeOutOfStock: true,
    });
    expect(parseProductSearch({ maxPrice: 149.5 }, "USD").maxPriceMinor).toBe(14950);
    expect(parseProductSearch({ category: "" }, "USD").category).toBeUndefined();
  });

  it("rejects bad input with readable messages", () => {
    expect(() => parseProductSearch({ maxPrice: "cheap" }, "USD")).toThrow(/maxPrice/);
    expect(() => parseProductSearch({ limit: "0" }, "USD")).toThrow(/limit/);
    expect(() => parseProductSearch({ currency: "XYZ" }, "USD")).toThrow(PimError);
    expect(() => parseProductSearch({ q: "x".repeat(201) }, "USD")).toThrow(/q/);
  });
});

describe("DW-03 product detail", () => {
  it("returns a buyer view of one product", async () => {
    const detail = await getProductDetail(handle.db, merchantId, "lg-102");
    expect(detail).toMatchObject({ sku: "LG-102", fabric: "Georgette", leadTimeDays: 4 });
    expect(detail?.attributes).toEqual(expect.arrayContaining([expect.objectContaining({ code: "neckline", label: "Neckline", value: "Sweetheart" })]));
    expect(detail?.variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ size: "L", colour: "Pink", available: false, lowStock: false }),
        expect.objectContaining({ size: "S", colour: "Pink", available: true, lowStock: true }),
        expect.objectContaining({ size: "M", colour: "Pink", available: true, lowStock: false }),
      ]),
    );
    expect(detail?.imageUrls).toHaveLength(1);
    expect(JSON.stringify(detail)).not.toMatch(/minPrice|19500|"stock"/);
  });

  it("finds any SKU the catalogue accepts", async () => {
    await saveProduct(
      handle.db,
      merchantId,
      { sku: "SR_1.5", name: "Organza Saree", category: "Saree", currency: "USD", price: 9000, leadTimeDays: 2, variants: [{ size: "Free Size", colour: "Teal", stock: 1 }] },
      { actor: "merchant", source: "ui" },
    );
    expect((await getProductDetail(handle.db, merchantId, "sr_1.5"))?.name).toBe("Organza Saree");
  });

  it("returns null for an unknown or malformed SKU", async () => {
    expect(await getProductDetail(handle.db, merchantId, "NOPE-1")).toBeNull();
    expect(await getProductDetail(handle.db, merchantId, "../etc/passwd")).toBeNull();
  });
});

describe("DW-03 shop API", () => {
  const call = async (path: string) => {
    const url = `http://localhost/api/shops/${path}`;
    const [, slug, , sku] = new URL(url).pathname.split("/").slice(2);
    if (sku) {
      const { GET } = await import("@/app/api/shops/[merchant]/products/[sku]/route");
      return GET(new Request(url), { params: Promise.resolve({ merchant: slug, sku }) });
    }
    const { GET } = await import("@/app/api/shops/[merchant]/products/route");
    return GET(new Request(url), { params: Promise.resolve({ merchant: slug }) });
  };

  it("searches over HTTP", async () => {
    const res = await call(`${DEMO_MERCHANT_SLUG}/products?q=pink+lehenga&maxPrice=300`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.products[0].sku).toBe("LG-102");
  });

  it("explains a bad query", async () => {
    const res = await call(`${DEMO_MERCHANT_SLUG}/products?maxPrice=lots`);
    expect(res.status).toBe(400);
    expect((await res.json()).details[0]).toMatch(/maxPrice/);
  });

  it("returns product detail and 404s for unknown products or shops", async () => {
    const ok = await call(`${DEMO_MERCHANT_SLUG}/products/AK-210`);
    expect(ok.status).toBe(200);
    expect((await ok.json()).product.name).toBe("Rose Gold Anarkali Gown");
    expect((await call(`${DEMO_MERCHANT_SLUG}/products/NOPE-1`)).status).toBe(404);
    expect((await call(`no-such-shop/products`)).status).toBe(404);
  });
});
