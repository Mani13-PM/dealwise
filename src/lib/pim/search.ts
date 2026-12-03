import { z } from "zod";
import { formatMoney, isCurrency, MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import type { ProductAttributeValues } from "@/lib/db/schema";
import type { AttributeDefinition } from "./attributes";
import { PimError } from "./errors";
import { SKU_PATTERN } from "./product-input";
import { listAttributes, listProducts, type Availability, type Executor, type ProductSummary } from "./service";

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
    limit,
  };
}

// ---------------------------------------------------------------------------
// Text matching
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  "a an and any are around at be below budget can cheap colour color do does dress dresses for from have i im in is it looking me my need of on or outfit outfits please show size some something than that the to under up want wear with you your".split(" "),
);

/** A few spellings buyers use for the same garment. */
const SYNONYMS: Record<string, string> = { sari: "saree", kurti: "kurta", lengha: "lehenga", lehnga: "lehenga", ghagra: "lehenga", gharara: "sharara" };

/** Broad colour words mapped to the shades in a boutique catalogue. */
const COLOUR_FAMILIES: Record<string, string[]> = {
  pink: ["pink", "blush", "rose"],
  red: ["red", "ruby", "maroon", "wine"],
  blue: ["blue", "navy", "teal"],
  green: ["green", "emerald", "mint", "sage", "teal"],
  purple: ["purple", "lavender", "lilac"],
  yellow: ["yellow", "mustard"],
  orange: ["orange", "peach"],
  white: ["white", "ivory", "cream"],
  gold: ["gold", "champagne"],
  black: ["black"],
};

function normalise(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/co-ord/g, "coord")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stem(word: string): string {
  const w = SYNONYMS[word] ?? word;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

function words(value: string): string[] {
  const n = normalise(value);
  return n ? n.split(" ").map(stem) : [];
}

export function searchTokens(q: string | undefined): string[] {
  if (!q) return [];
  return [...new Set(normalise(q).split(" ").filter((w) => w && !STOPWORDS.has(w) && !/^\d+$/.test(w)).map(stem))];
}

/** True when a catalogue colour (e.g. "Dusty Pink") satisfies a requested colour (e.g. "pink"). */
export function colourMatches(catalogueColour: string, requested: string): boolean {
  const have = words(catalogueColour);
  const wanted = words(requested);
  if (wanted.length === 0) return true;
  if (wanted.every((w) => have.includes(w))) return true;
  if (wanted.length === 1) {
    const family = COLOUR_FAMILIES[wanted[0]];
    if (family) return have.some((w) => family.includes(w));
  }
  return false;
}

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

const FIELD_WEIGHTS = { name: 3, category: 3, colours: 2, occasions: 2, other: 1 } as const;

function scoreProduct(product: ProductSummary, tokens: string[], attributeText: string): number {
  const fields: [number, Set<string>][] = [
    [FIELD_WEIGHTS.name, new Set(words(product.name))],
    [FIELD_WEIGHTS.category, new Set(words(product.category))],
    [FIELD_WEIGHTS.colours, new Set([...product.colours, ...product.stock.map((v) => v.colour)].flatMap(words))],
    [FIELD_WEIGHTS.occasions, new Set(product.occasions.flatMap(words))],
    [FIELD_WEIGHTS.other, new Set(words([product.fabric, product.style, product.description, attributeText].join(" ")))],
  ];
  let score = 0;
  for (const token of tokens) {
    let best = 0;
    for (const [weight, set] of fields) if (set.has(token) && weight > best) best = weight;
    if (best === 0) {
      const family = COLOUR_FAMILIES[token];
      if (family && [...fields[2][1]].some((w) => family.includes(w))) best = FIELD_WEIGHTS.colours;
    }
    score += best;
  }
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

/** Active products matching the filters, best match first. */
export async function searchProducts(db: Executor, merchantId: string, search: ProductSearch, locale = "en"): Promise<ProductCard[]> {
  const tokens = searchTokens(search.q);
  const [products, definitions] = await Promise.all([listProducts(db, merchantId), tokens.length ? listAttributes(db, merchantId) : []]);
  const limit = Math.min(Math.max(1, search.limit ?? SEARCH_DEFAULT_LIMIT), SEARCH_MAX_LIMIT);

  const scored = products
    .filter((p) => passesFilters(p, search))
    .map((p) => {
      const attributeText = tokens.length ? formatAttributes(p.attributes, definitions, locale).map((a) => a.value).join(" ") : "";
      return { product: p, score: tokens.length ? scoreProduct(p, tokens, attributeText) : 0 };
    })
    .filter((s) => tokens.length === 0 || s.score > 0);

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      AVAILABILITY_ORDER[a.product.availability] - AVAILABILITY_ORDER[b.product.availability] ||
      a.product.price - b.product.price ||
      a.product.sku.localeCompare(b.product.sku),
  );
  return scored.slice(0, limit).map((s) => toProductCard(s.product));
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
