import { z } from "zod";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { LOCALE_PATTERN, ATTRIBUTE_CODE_PATTERN } from "./attributes";

export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;

const minor = z.number().int().nonnegative().max(1_000_000_000_00);

export const priceTierInputSchema = z.object({
  minQty: z.number().int().positive().max(10_000_000),
  unitPrice: minor,
});

const attributeBag = z.record(z.string().regex(ATTRIBUTE_CODE_PATTERN), z.unknown());

export const productInputSchema = z
  .object({
    sku: z.string().trim().toUpperCase().pipe(z.string().regex(SKU_PATTERN, "SKU must be 1–64 characters: A–Z, 0–9, '.', '_' or '-'")),
    name: z.string().trim().min(1, "Name is required").max(200),
    familyCode: z.string().trim().regex(ATTRIBUTE_CODE_PATTERN).nullable().default(null),
    description: z.string().trim().max(5000).default(""),
    material: z.string().trim().max(200).default(""),
    dimensions: z.string().trim().max(100).default(""),
    gsm: z.number().int().positive().max(2000).nullable().default(null),
    moq: z.number().int().positive().max(10_000_000),
    leadTimeDays: z.number().int().nonnegative().max(365),
    currency: z.enum(SUPPORTED_CURRENCIES),
    sampleUnitPrice: minor,
    floorUnitPrice: minor.nullable().default(null),
    active: z.boolean().default(true),
    attributes: z
      .object({
        common: attributeBag.default({}),
        locales: z.record(z.string().regex(LOCALE_PATTERN), attributeBag).default({}),
      })
      .default({ common: {}, locales: {} }),
    tiers: z.array(priceTierInputSchema).min(1, "At least one price tier is required").max(20),
  })
  .superRefine((p, ctx) => {
    const minQtys = p.tiers.map((t) => t.minQty);
    if (new Set(minQtys).size !== minQtys.length) {
      ctx.addIssue({ code: "custom", path: ["tiers"], message: "Each tier needs a different minimum quantity" });
    }
    const lowest = Math.min(...minQtys);
    if (lowest > p.moq) {
      ctx.addIssue({ code: "custom", path: ["tiers"], message: `The lowest tier (${lowest}) must start at or below the MOQ (${p.moq})` });
    }
    if (p.floorUnitPrice !== null) {
      const cheapest = Math.min(...p.tiers.map((t) => t.unitPrice));
      if (p.floorUnitPrice > cheapest) {
        ctx.addIssue({ code: "custom", path: ["floorUnitPrice"], message: "The floor price cannot be above the cheapest tier price" });
      }
    }
  })
  .transform((p) => ({ ...p, tiers: [...p.tiers].sort((a, b) => a.minQty - b.minQty) }));

export type ProductInput = z.output<typeof productInputSchema>;
export type ProductInputRaw = z.input<typeof productInputSchema>;

/** Flattens Zod issues into "path: message" strings for UI and CSV reports. */
export function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}
