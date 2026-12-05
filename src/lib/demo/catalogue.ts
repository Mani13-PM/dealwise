import { readFileSync } from "node:fs";
import path from "node:path";
import { parseDecimalToMinor, type Currency } from "@/lib/money";
import { formatIssues, productInputSchema, type ProductCurrency, type ProductInput } from "@/lib/pim/product-input";

/**
 * The fictional Saffron Thread catalogue (DW-18): about 50 products in
 * `fixtures/catalogue-50.json`, each with a PNG illustration in
 * `fixtures/images/<sku>.png` (drawn in code by scripts/make-catalogue-images.ts, G23).
 * Every name, description and search phrase is invented for the demo.
 */

export interface CatalogueFixtureProduct {
  sku: string;
  name: string;
  family: string;
  category: string;
  description: string;
  searchDescription: string;
  fabric: string;
  style: string;
  occasions: string[];
  colours: string[];
  /** Decimal strings in the fixture currency, e.g. "220.00"; never floats. */
  price: string;
  minPrice: string;
  madeToOrder: boolean;
  leadTimeDays: number;
  attributes: Record<string, unknown>;
  variants: { size: string; colour: string; stock: number }[];
}

export interface CatalogueFixture {
  currency: ProductCurrency;
  products: CatalogueFixtureProduct[];
}

/** The 15 products from DW-01; seeded customers' past orders point at some of them. */
export const CORE_SKUS = [
  "LG-102", "LG-118", "LG-125", "LG-130",
  "AK-210", "AK-214", "AK-220",
  "SR-301", "SR-305",
  "KS-410", "KS-415",
  "SH-505", "SH-512",
  "IW-601", "IW-608",
] as const;

export const FIXTURE_DIR = path.join(process.cwd(), "fixtures");
export const catalogueFixturePath = () => path.join(FIXTURE_DIR, "catalogue-50.json");
export const catalogueImagePath = (sku: string) => path.join(FIXTURE_DIR, "images", `${sku}.png`);

export function loadCatalogueFixture(file = catalogueFixturePath()): CatalogueFixture {
  return JSON.parse(readFileSync(file, "utf8")) as CatalogueFixture;
}

/** Validates one fixture product with the product schema; throws with the SKU on failure. */
export function toProductInput(p: CatalogueFixtureProduct, currency: ProductCurrency): ProductInput {
  const result = productInputSchema.safeParse({
    sku: p.sku,
    name: p.name,
    familyCode: p.family,
    description: p.description,
    searchDescription: p.searchDescription,
    category: p.category,
    fabric: p.fabric,
    style: p.style,
    occasions: p.occasions,
    colours: p.colours,
    currency,
    price: parseDecimalToMinor(p.price, currency as Currency),
    minPrice: parseDecimalToMinor(p.minPrice, currency as Currency),
    madeToOrder: p.madeToOrder,
    leadTimeDays: p.leadTimeDays,
    active: true,
    attributes: { common: p.attributes, locales: {} },
    variants: p.variants,
  });
  if (!result.success) throw new Error(`Catalogue fixture ${p.sku}: ${formatIssues(result.error).join("; ")}`);
  return result.data;
}

/**
 * Real fashion houses, designers, retailers and marketplaces that must never
 * appear in the fictional catalogue. Matched as whole words, case-insensitive.
 */
export const BRAND_BLOCKLIST = [
  "Sabyasachi", "Manish Malhotra", "Anita Dongre", "Ritu Kumar", "Tarun Tahiliani", "Abu Jani", "Sandeep Khosla",
  "Falguni Shane Peacock", "Rohit Bal", "Masaba", "Payal Singhal", "Anamika Khanna", "Gaurav Gupta", "Rahul Mishra",
  "Fabindia", "Biba", "Global Desi", "Aurelia", "Manyavar", "Mohey", "Meena Bazaar", "Kalki", "Soch", "Nalli",
  "Taneira", "Tanishq", "Raymond", "Jaypore", "Pernia", "Myntra", "Ajio", "Nykaa", "Amazon", "Flipkart", "Etsy",
  "Zara", "H&M", "Gucci", "Chanel", "Prada", "Louis Vuitton", "Dior", "Versace", "Armani", "Nike", "Adidas", "Uniqlo",
  "Swarovski", "Lycra",
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /\+?\d[\d\s().-]{7,}\d/;
const HEALTH = /\b(hypoallergenic|anti-?bacterial|anti-?microbial|cures?|heals?|healing|therapeutic|medical|detox)\b/i;

/** Problems in a fixture product's buyer-facing text: real brands, contact details or health claims. */
export function fixtureTextIssues(p: CatalogueFixtureProduct): string[] {
  const text = [p.name, p.description, p.searchDescription, p.fabric, p.style, ...p.occasions, ...p.colours].join(" \n ");
  const issues: string[] = [];
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&");
  for (const brand of BRAND_BLOCKLIST) {
    if (new RegExp(`(^|[^A-Za-z])${escape(brand)}([^A-Za-z]|$)`, "i").test(text)) issues.push(`brand: ${brand}`);
  }
  if (EMAIL.test(text)) issues.push("email address");
  if (PHONE.test(text)) issues.push("phone number");
  if (HEALTH.test(text)) issues.push("health claim");
  return issues;
}

/**
 * Every reason the fixture can't be used: invalid products, real brands,
 * contact details, health claims, and duplicate SKUs or names (case-insensitive).
 * scripts/make-catalogue-images.ts writes nothing unless this is empty.
 */
export function fixtureProblems(fixture: CatalogueFixture): string[] {
  const problems: string[] = [];
  const seen = { sku: new Set<string>(), name: new Set<string>() };
  for (const product of fixture.products) {
    try {
      toProductInput(product, fixture.currency);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
    for (const issue of fixtureTextIssues(product)) problems.push(`${product.sku}: ${issue}`);
    const sku = product.sku.toUpperCase();
    const name = product.name.trim().toLowerCase();
    if (seen.sku.has(sku)) problems.push(`${product.sku}: duplicate SKU`);
    if (seen.name.has(name)) problems.push(`${product.sku}: duplicate name "${product.name}"`);
    seen.sku.add(sku);
    seen.name.add(name);
  }
  return problems;
}
