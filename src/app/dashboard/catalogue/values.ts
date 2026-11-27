import { minorToDecimalString, type Currency } from "@/lib/money";
import type { ProductSummary } from "@/lib/pim";
import type { ProductFormValues } from "./product-form";

export function toFormValues(p: ProductSummary): ProductFormValues {
  const money = (amount: number) => minorToDecimalString(amount, p.currency as Currency);
  return {
    sku: p.sku,
    name: p.name,
    familyCode: p.familyCode ?? "",
    description: p.description,
    material: p.material,
    dimensions: p.dimensions,
    gsm: p.gsm === null ? "" : String(p.gsm),
    moq: String(p.moq),
    leadTimeDays: String(p.leadTimeDays),
    currency: p.currency,
    sampleUnitPrice: money(p.sampleUnitPrice),
    floorUnitPrice: p.floorUnitPrice === null ? "" : money(p.floorUnitPrice),
    active: p.active,
    tiers: p.tiers.map((t) => ({ minQty: String(t.minQty), unitPrice: money(t.unitPrice) })),
    attributes: p.attributes,
    version: p.version,
  };
}

export const EMPTY_PRODUCT: ProductFormValues = {
  sku: "",
  name: "",
  familyCode: "",
  description: "",
  material: "",
  dimensions: "",
  gsm: "",
  moq: "",
  leadTimeDays: "",
  currency: "EUR",
  sampleUnitPrice: "",
  floorUnitPrice: "",
  active: true,
  tiers: [{ minQty: "", unitPrice: "" }],
  attributes: { common: {}, locales: {} },
  version: 0,
};

/** Locales to show for translatable attributes: the exporter default, German and English for the demo, plus any already used. */
export function editorLocales(defaultLocale: string, existing: string[] = []): string[] {
  return [...new Set([defaultLocale, "en", "de", ...existing])];
}
