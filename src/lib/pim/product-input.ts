import { z } from "zod";
import { LOCALE_PATTERN, ATTRIBUTE_CODE_PATTERN } from "./attributes";

export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;
export const SEARCH_DESCRIPTION_MAX = 500;
export const PRODUCT_CURRENCIES = ["USD", "GBP", "EUR"] as const;
export type ProductCurrency = (typeof PRODUCT_CURRENCIES)[number];

const minor = z.number().int().nonnegative().max(1_000_000_00);
const label = (max: number) => z.string().trim().min(1).max(max);
const attributeBag = z.record(z.string().regex(ATTRIBUTE_CODE_PATTERN), z.unknown());

/** Variant SKU: product SKU + size + colour, upper-case, safe characters only. */
export function variantSku(productSku: string, size: string, colour: string): string {
  const part = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 12) || "X";
  return `${productSku}-${part(size)}-${part(colour)}`.slice(0, 64);
}

export const variantInputSchema = z.object({
  size: label(20),
  colour: label(40),
  stock: z.number().int().nonnegative().max(1_000_000),
});

const listOf = (max: number) =>
  z
    .array(label(40))
    .max(max)
    .default([])
    .transform((items) => [...new Set(items)]);

export const productInputSchema = z
  .object({
    sku: z.string().trim().toUpperCase().pipe(z.string().regex(SKU_PATTERN, "SKU must be 1–64 characters: A–Z, 0–9, '.', '_' or '-'")),
    name: z.string().trim().min(1, "Name is required").max(200),
    familyCode: z.string().trim().regex(ATTRIBUTE_CODE_PATTERN).nullable().default(null),
    description: z.string().trim().max(5000).default(""),
    /** Words buyers type when looking for this product. Undefined keeps the stored value (e.g. a CSV without the column). */
    searchDescription: z.string().trim().max(SEARCH_DESCRIPTION_MAX, `Search description must be ${SEARCH_DESCRIPTION_MAX} characters or fewer`).optional(),
    category: z.string().trim().min(1, "Category is required").max(60),
    fabric: z.string().trim().max(100).default(""),
    style: z.string().trim().max(100).default(""),
    occasions: listOf(10),
    colours: listOf(20),
    currency: z.enum(PRODUCT_CURRENCIES),
    price: minor,
    minPrice: minor.nullable().default(null),
    madeToOrder: z.boolean().default(false),
    leadTimeDays: z.number().int().nonnegative().max(365),
    active: z.boolean().default(true),
    attributes: z
      .object({
        common: attributeBag.default({}),
        locales: z.record(z.string().regex(LOCALE_PATTERN), attributeBag).default({}),
      })
      .default({ common: {}, locales: {} }),
    variants: z.array(variantInputSchema).min(1, "Add at least one size and colour").max(100),
  })
  .superRefine((p, ctx) => {
    const keys = p.variants.map((v) => `${v.size.toLowerCase()}|${v.colour.toLowerCase()}`);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: "custom", path: ["variants"], message: "Each size and colour pair can appear only once" });
    }
    const skus = p.variants.map((v) => variantSku(p.sku, v.size, v.colour));
    if (new Set(skus).size !== skus.length) {
      ctx.addIssue({ code: "custom", path: ["variants"], message: "Two variants produce the same SKU; use more distinct size or colour names" });
    }
    if (p.minPrice !== null && p.minPrice > p.price) {
      ctx.addIssue({ code: "custom", path: ["minPrice"], message: "The minimum price cannot be above the retail price" });
    }
  })
  .transform((p) => {
    const variants = p.variants.map((v, position) => ({ ...v, sku: variantSku(p.sku, v.size, v.colour), position }));
    const colours = p.colours.length ? p.colours : [...new Set(variants.map((v) => v.colour))];
    return { ...p, colours, variants };
  });

export type ProductInput = z.output<typeof productInputSchema>;
export type ProductInputRaw = z.input<typeof productInputSchema>;

/** Flattens Zod issues into "path: message" strings for UI and CSV reports. */
export function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}
