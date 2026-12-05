import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES, sniffImageType } from "@/lib/pim";
import { BRAND_BLOCKLIST, CORE_SKUS, catalogueImagePath, fixtureProblems, fixtureTextIssues, loadCatalogueFixture, toProductInput, type CatalogueFixture } from "./catalogue";

const fixture = loadCatalogueFixture();

describe("DW-18 catalogue fixture", () => {
  it("has about 50 products with unique SKUs and names", () => {
    expect(fixture.products.length).toBeGreaterThanOrEqual(45);
    expect(fixture.products.length).toBeLessThanOrEqual(55);
    expect(new Set(fixture.products.map((p) => p.sku)).size).toBe(fixture.products.length);
    expect(new Set(fixture.products.map((p) => p.name.toLowerCase())).size).toBe(fixture.products.length);
  });

  it("keeps the 15 original SKUs, including those in seeded customers' past orders", () => {
    const skus = new Set(fixture.products.map((p) => p.sku));
    for (const sku of CORE_SKUS) expect(skus).toContain(sku);
    for (const sku of ["AK-210", "AK-214", "AK-220", "KS-410", "SR-305"]) expect(skus).toContain(sku);
  });

  it("every product passes the product schema with a short description and a search description", () => {
    for (const product of fixture.products) {
      const input = toProductInput(product, fixture.currency);
      expect(input.description.length, product.sku).toBeLessThanOrEqual(400);
      expect(input.searchDescription?.length, product.sku).toBeGreaterThan(40);
      expect(input.searchDescription!.length, product.sku).toBeLessThanOrEqual(500);
      expect(input.minPrice, product.sku).not.toBeNull();
      expect(input.minPrice!, product.sku).toBeLessThan(input.price);
      expect(input.variants.length, product.sku).toBeGreaterThan(0);
      for (const v of input.variants) expect(v.stock).toBeLessThanOrEqual(10);
    }
  });

  it("covers every category, with some sold-out and some low-stock pieces", () => {
    const categories = new Set(fixture.products.map((p) => p.category));
    for (const c of ["Lehenga", "Anarkali", "Saree", "Kurta Set", "Sharara Set", "Dupatta", "Jacket"]) expect(categories).toContain(c);
    const variants = fixture.products.flatMap((p) => p.variants);
    const zero = variants.filter((v) => v.stock === 0).length / variants.length;
    expect(zero).toBeGreaterThan(0.05);
    expect(zero).toBeLessThan(0.3);
    expect(variants.some((v) => v.stock > 0 && v.stock <= 2)).toBe(true);
  });

  it("mentions no real brand, email address or phone number", () => {
    expect(BRAND_BLOCKLIST.length).toBeGreaterThan(20);
    for (const product of fixture.products) expect(fixtureTextIssues(product), product.sku).toEqual([]);
    // The check itself works.
    const bad = { ...fixture.products[0], description: "Inspired by Sabyasachi; call +91 98765 43210 or write to a@b.com" };
    expect(fixtureTextIssues(bad)).toHaveLength(3);
  });

  it("includes common Hindi and Hinglish search words", () => {
    const text = fixture.products.map((p) => p.searchDescription.toLowerCase()).join(" ");
    for (const word of ["shaadi", "lehnga", "saadi", "kurti", "chunni", "mehndi"]) expect(text).toContain(word);
  });

  it("has one PNG illustration per product, each well under 2 MB", () => {
    for (const product of fixture.products) {
      const file = catalogueImagePath(product.sku);
      const bytes = new Uint8Array(readFileSync(file));
      expect(sniffImageType(bytes), product.sku).toBe("image/png");
      expect(statSync(file).size, product.sku).toBeLessThan(Math.min(MAX_IMAGE_BYTES, 300 * 1024));
    }
  });
});

describe("DW-18 fixture checks used by the image script", () => {
  const withProducts = (products: CatalogueFixture["products"]): CatalogueFixture => ({ currency: fixture.currency, products });
  const [first, second] = fixture.products;

  it("finds no problem in the committed fixture", () => {
    expect(fixtureProblems(fixture)).toEqual([]);
  });

  it("reports duplicate SKUs and names regardless of case and spacing", () => {
    const problems = fixtureProblems(withProducts([first, { ...second, sku: first.sku.toLowerCase(), name: ` ${first.name.toUpperCase()} ` }]));
    expect(problems).toEqual([`${first.sku.toLowerCase()}: duplicate SKU`, `${first.sku.toLowerCase()}: duplicate name " ${first.name.toUpperCase()} "`]);
  });

  it("reports products the schema rejects, naming the SKU", () => {
    const problems = fixtureProblems(withProducts([{ ...first, variants: [] }, { ...second, price: "12.345" }]));
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(`Catalogue fixture ${first.sku}`);
    expect(problems[1]).toMatch(/12\.345/);
  });

  it("reports brands, contact details and health claims with the SKU", () => {
    const problems = fixtureProblems(withProducts([{ ...first, searchDescription: `${first.searchDescription} hypoallergenic like Fabindia` }]));
    expect(problems).toEqual([`${first.sku}: brand: Fabindia`, `${first.sku}: health claim`]);
  });

  it("matches brands as whole words only", () => {
    expect(fixtureTextIssues({ ...first, description: "Amazonite-green beads and a Soch-inspired drape" })).toEqual(["brand: Soch"]);
    expect(fixtureTextIssues({ ...first, description: "Hand-set amazonite stones" })).toEqual([]);
    expect(fixtureTextIssues({ ...first, occasions: [...first.occasions, "H&M sale"] })).toEqual(["brand: H&M"]);
  });
});
