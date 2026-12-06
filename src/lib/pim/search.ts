import { z } from "zod";
import { formatMoney, isCurrency, MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import { eq } from "drizzle-orm";
import { merchants, type ProductAttributeValues } from "@/lib/db/schema";
import type { AttributeDefinition } from "./attributes";
import { PimError } from "./errors";
import { SKU_PATTERN } from "./product-input";
import { colourMatches, COLOUR_FAMILIES, normalise, searchTokens, stem, words } from "./search-text";
import { listAttributes, listProducts, type Availability, type Executor, type ProductSummary } from "./service";
import { loadSynonymMap, type SynonymMap } from "./synonyms";

/**
 * Product search and detail for buyers: the storefront, chat product cards
 * and the AI agent's `search_products` / `get_product` tools.
 *
 * Everything here is a public view of the catalogue. It never exposes the
 * minimum price or exact stock counts, and it only returns active products.
 */

export const SEARCH_DEFAULT_LIMIT = 6;
export const SEARCH_MAX_LIMIT = 20;
/** Variants with this many pieces or fewer are flagged as low stock. */
export const LOW_STOCK_THRESHOLD = 2;

export interface ProductSearch {
  /** Free text, e.g. "pink lehenga for a sangeet". */
  q?: string;
  category?: string;
  colour?: string;
  size?: string;
  occasion?: string;
  /** Highest retail price per piece, in minor units of `currency`. */
  maxPriceMinor?: number;
  /** Only products priced in this currency are compared against `maxPriceMinor`. */
  currency?: Currency;
  /** Include products that cannot be bought now. Off by default. */
  includeOutOfStock?: boolean;
  /** Delivery country (ISO 3166 alpha-2). Outside the shop's countries served, nothing is offered. */
  destination?: string;
  limit?: number;
}

export interface ProductCard {
  sku: string;
  name: string;
  category: string;
  colours: string[];
  occasions: string[];
  currency: Currency;
  /** Retail price per piece in minor units. */
  price: number;
  priceFormatted: string;
  availability: Availability;
  madeToOrder: boolean;
  leadTimeDays: number;
  /** Sizes that can be bought now (every listed size when made to order). */
  sizesAvailable: string[];
  imageUrl: string | null;
}

export interface ProductDetail extends ProductCard {
  description: string;
  fabric: string;
  style: string;
  attributes: { code: string; label: string; value: string }[];
  variants: { sku: string; size: string; colour: string; available: boolean; lowStock: boolean }[];
  imageUrls: string[];
}

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

const rawSearchSchema = z.object({
  q: text(200),
  category: text(60),
  colour: text(60),
  size: text(20),
  occasion: text(60),
  maxPrice: z.union([z.number(), z.string().trim()]).optional(),
  currency: z.string().trim().toUpperCase().optional(),
  includeOutOfStock: z.union([z.boolean(), z.enum(["true", "false", "1", "0"])]).optional(),
  destination: z.string().trim().toUpperCase().optional(),
  limit: z.union([z.number(), z.string().trim()]).optional(),
});

/**
 * Validates search input from a query string or a tool call. Prices are given
 * in major units ("200" or 200 means $200.00) and converted to minor units.
 */
export function parseProductSearch(input: Record<string, unknown>, defaultCurrency: Currency): ProductSearch {
  const parsed = rawSearchSchema.safeParse(input);
  if (!parsed.success) {
    throw new PimError(
      "validation",
      parsed.error.issues.map((i) => `${i.path.join(".") || "query"}: ${i.message}`),
    );
  }
  const raw = parsed.data;
  const errors: string[] = [];

  let currency = defaultCurrency;
  if (raw.currency) {
    if (isCurrency(raw.currency)) currency = raw.currency;
    else errors.push(`currency: "${raw.currency}" is not supported`);
  }

  let maxPriceMinor: number | undefined;
  if (raw.maxPrice !== undefined && raw.maxPrice !== "") {
    try {
      maxPriceMinor = parseDecimalToMinor(String(raw.maxPrice), currency);
    } catch (error) {
      if (!(error instanceof MoneyError)) throw error;
      errors.push("maxPrice: use a plain amount such as 200 or 199.99");
    }
  }

  let limit = SEARCH_DEFAULT_LIMIT;
  if (raw.limit !== undefined && raw.limit !== "") {
    const n = Number(raw.limit);
    if (!Number.isInteger(n) || n < 1) errors.push("limit: must be a whole number of at least 1");
    else limit = Math.min(n, SEARCH_MAX_LIMIT);
  }

  const destination = raw.destination || undefined;
  if (destination && !/^[A-Z]{2}$/.test(destination)) errors.push("destination: use a two-letter country code such as US");

  if (errors.length) throw new PimError("validation", errors);
  const includeOutOfStock = raw.includeOutOfStock === true || raw.includeOutOfStock === "true" || raw.includeOutOfStock === "1";
  return {
    q: raw.q,
    category: raw.category,
    colour: raw.colour,
    size: raw.size,
    occasion: raw.occasion,
    maxPriceMinor,
    currency,
    includeOutOfStock,
    destination,
    limit,
  };
}

// ---------------------------------------------------------------------------
// Text matching (shared with the seller's search words, DW-19)
// ---------------------------------------------------------------------------

export { colourMatches, searchTokens } from "./search-text";

function sizeMatches(variantSize: string, requested: string): boolean {
  const v = normalise(variantSize);
  return v === normalise(requested) || v === "free size" || v === "free";
}

// ---------------------------------------------------------------------------
// Public views
// ---------------------------------------------------------------------------

export function imageUrl(imageId: string): string {
  return `/api/images/${imageId}`;
}

function sizesAvailable(product: ProductSummary): string[] {
  const sizes = product.madeToOrder ? product.stock : product.stock.filter((v) => v.stock > 0);
  return [...new Set(sizes.map((v) => v.size))];
}

export function toProductCard(product: ProductSummary): ProductCard {
  return {
    sku: product.sku,
    name: product.name,
    category: product.category,
    colours: product.colours,
    occasions: product.occasions,
    currency: product.currency,
    price: product.price,
    priceFormatted: formatMoney(product.price, product.currency),
    availability: product.availability,
    madeToOrder: product.madeToOrder,
    leadTimeDays: product.leadTimeDays,
    sizesAvailable: product.availability === "out_of_stock" ? [] : sizesAvailable(product),
    imageUrl: product.imageIds[0] ? imageUrl(product.imageIds[0]) : null,
  };
}

function formatAttributeValue(def: AttributeDefinition, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const optionLabel = (code: unknown) => def.options.find((o) => o.code === code)?.label ?? String(code);
  if (def.type === "select") return optionLabel(value);
  if (def.type === "multiselect" && Array.isArray(value)) return value.length ? value.map(optionLabel).join(", ") : null;
  if (def.type === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("amount" in v && "unit" in v) return `${v.amount} ${v.unit}`;
    return null;
  }
  return String(value);
}

export function formatAttributes(values: ProductAttributeValues, definitions: AttributeDefinition[], locale: string) {
  const merged = { ...values.common, ...(values.locales[locale] ?? {}) };
  const out: { code: string; label: string; value: string }[] = [];
  for (const def of definitions) {
    const value = formatAttributeValue(def, merged[def.code]);
    if (value !== null) out.push({ code: def.code, label: def.label, value });
  }
  return out;
}

export function toProductDetail(product: ProductSummary, definitions: AttributeDefinition[], locale: string): ProductDetail {
  const variantAvailable = (stock: number) => product.availability !== "out_of_stock" && (product.madeToOrder || stock > 0);
  return {
    ...toProductCard(product),
    description: product.description,
    fabric: product.fabric,
    style: product.style,
    attributes: formatAttributes(product.attributes, definitions, locale),
    variants: product.stock.map((v) => ({
      sku: v.sku,
      size: v.size,
      colour: v.colour,
      available: variantAvailable(v.stock),
      lowStock: !product.madeToOrder && v.stock > 0 && v.stock <= LOW_STOCK_THRESHOLD,
    })),
    imageUrls: product.imageIds.map(imageUrl),
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * Weight of a query word found in each field (DW-03, DW-19). A word counts
 * once, at the best field it appears in.
 */
const FIELD_WEIGHTS = { name: 3, category: 3, searchDescription: 2, colours: 2, occasionsStyle: 2, other: 1 } as const;
/** Added when a requested colour is one the product is listed in. */
const COLOUR_BONUS = 1;
/** A match through a search word counts a little less than the buyer's own word in the same field. */
export const SYNONYM_FACTOR = 0.9;

/** A query word and what it may also match: itself, then the seller's expansions as word lists. */
export type ExpandedToken = string[][];

/** Query words with the shop's search words applied, one level deep. */
export function expandTokens(tokens: string[], synonyms: SynonymMap): ExpandedToken[] {
  return tokens.map((t) => [[t], ...(synonyms.get(t) ?? [])]);
}

function scoreProduct(product: ProductSummary, tokens: ExpandedToken[], attributeText: string, colour: string | undefined): number {
  const colourWords = new Set([...product.colours, ...product.stock.map((v) => v.colour)].flatMap(words));
  const fields: [number, Set<string>][] = [
    [FIELD_WEIGHTS.name, new Set(words(product.name))],
    [FIELD_WEIGHTS.category, new Set(words(product.category))],
    [FIELD_WEIGHTS.searchDescription, new Set(words(product.searchDescription))],
    [FIELD_WEIGHTS.colours, colourWords],
    [FIELD_WEIGHTS.occasionsStyle, new Set([...product.occasions, product.style].flatMap(words))],
    [FIELD_WEIGHTS.other, new Set(words([product.fabric, product.description, attributeText].join(" ")))],
  ];
  let score = 0;
  for (const alternatives of tokens) {
    let best = 0;
    alternatives.forEach((phrase, i) => {
      const factor = i === 0 ? 1 : SYNONYM_FACTOR;
      for (const [weight, set] of fields) if (weight * factor > best && phrase.every((w) => set.has(w))) best = weight * factor;
    });
    if (best === 0) {
      const family = COLOUR_FAMILIES[alternatives[0][0]];
      if (family && [...colourWords].some((w) => family.includes(w))) best = FIELD_WEIGHTS.colours;
    }
    score += best;
  }
  // The bonus only reorders matches; it never makes a product match on its own.
  if (score > 0 && colour && product.colours.some((c) => colourMatches(c, colour))) score += COLOUR_BONUS;
  return score;
}

function passesFilters(product: ProductSummary, search: ProductSearch): boolean {
  if (!search.includeOutOfStock && product.availability === "out_of_stock") return false;
  if (search.category && stem(normalise(search.category)) !== stem(normalise(product.category))) return false;
  if (search.occasion && !product.occasions.some((o) => normalise(o) === normalise(search.occasion!))) return false;
  if (search.maxPriceMinor !== undefined) {
    if (search.currency && product.currency !== search.currency) return false;
    if (product.price > search.maxPriceMinor) return false;
  }
  return canSupply(product, search);
}

/** True when the product can be supplied in the requested size and colour. */
function canSupply(product: ProductSummary, { size, colour, includeOutOfStock }: ProductSearch): boolean {
  if (!size && !colour) return true;
  const sizeOk = (v: { size: string }) => !size || sizeMatches(v.size, size);
  if (product.madeToOrder) {
    // Made to order: any listed size, in a listed colour or a custom ("any colour") one.
    const colourOk = !colour || product.colours.some((c) => /any colou?r/i.test(c) || colourMatches(c, colour));
    return colourOk && product.stock.some(sizeOk);
  }
  return product.stock.some((v) => (includeOutOfStock || v.stock > 0) && sizeOk(v) && (!colour || colourMatches(v.colour, colour)));
}

const AVAILABILITY_ORDER: Record<Availability, number> = { in_stock: 0, made_to_order: 1, out_of_stock: 2 };

export interface RankedProducts {
  /** False when the destination is outside the shop's countries served; nothing is offered then. */
  delivers: boolean;
  /** Products passing every hard filter, best lexical match first. */
  products: ProductSummary[];
}

/**
 * The hard filters, then the lexical ranking (DW-03, DW-19). Filters are never
 * relaxed; with query words, products that match none of them are left out.
 */
export async function rankProducts(db: Executor, merchantId: string, search: ProductSearch, locale = "en"): Promise<RankedProducts> {
  if (search.destination) {
    const [shop] = await db.select({ countriesServed: merchants.countriesServed }).from(merchants).where(eq(merchants.id, merchantId));
    if (!shop?.countriesServed.includes(search.destination.toUpperCase())) return { delivers: false, products: [] };
  }
  const queryWords = searchTokens(search.q);
  const [products, definitions, synonyms] = await Promise.all([
    listProducts(db, merchantId),
    queryWords.length ? listAttributes(db, merchantId) : [],
    queryWords.length ? loadSynonymMap(db, merchantId) : (new Map() as SynonymMap),
  ]);
  const tokens = expandTokens(queryWords, synonyms);

  const scored = products
    .filter((p) => passesFilters(p, search))
    .map((p) => {
      const attributeText = tokens.length ? formatAttributes(p.attributes, definitions, locale).map((a) => a.value).join(" ") : "";
      return { product: p, score: tokens.length ? scoreProduct(p, tokens, attributeText, search.colour) : 0 };
    })
    .filter((s) => tokens.length === 0 || s.score > 0);

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      AVAILABILITY_ORDER[a.product.availability] - AVAILABILITY_ORDER[b.product.availability] ||
      a.product.price - b.product.price ||
      a.product.sku.localeCompare(b.product.sku),
  );
  return { delivers: true, products: scored.map((s) => s.product) };
}

/** Active products matching the filters, best match first, without AI. */
export async function searchProducts(db: Executor, merchantId: string, search: ProductSearch, locale = "en"): Promise<ProductCard[]> {
  const limit = Math.min(Math.max(1, search.limit ?? SEARCH_DEFAULT_LIMIT), SEARCH_MAX_LIMIT);
  const { products } = await rankProducts(db, merchantId, search, locale);
  return products.slice(0, limit).map(toProductCard);
}

/** One active product for buyers, or null when it does not exist or is not for sale. */
export async function getProductDetail(db: Executor, merchantId: string, sku: string, locale = "en"): Promise<ProductDetail | null> {
  const wanted = sku.trim().toUpperCase();
  if (!SKU_PATTERN.test(wanted)) return null;
  const [products, definitions] = await Promise.all([listProducts(db, merchantId), listAttributes(db, merchantId)]);
  const product = products.find((p) => p.sku === wanted);
  return product ? toProductDetail(product, definitions, locale) : null;
}

/** Categories that currently have something to buy, for storefront filters. */
export async function listShopCategories(db: Executor, merchantId: string): Promise<string[]> {
  const products = await listProducts(db, merchantId);
  return [...new Set(products.filter((p) => p.availability !== "out_of_stock").map((p) => p.category))].sort();
}
