import { minorToDecimalString, type Currency } from "@/lib/money";
import type { ProductSummary } from "@/lib/pim";
import type { ProductFormValues } from "./product-form";

export function toFormValues(p: ProductSummary): ProductFormValues {
  const money = (amount: number) => minorToDecimalString(amount, p.currency as Currency);
  return {
    sku: p.sku,
    name: p.name,
    familyCode: p.familyCode ?? "",
    category: p.category,
    description: p.description,
    searchDescription: p.searchDescription,
    fabric: p.fabric,
    style: p.style,
    occasions: p.occasions.join(", "),
    colours: p.colours.join(", "),
    currency: p.currency,
    price: money(p.price),
    minPrice: p.minPrice === null ? "" : money(p.minPrice),
    madeToOrder: p.madeToOrder,
    leadTimeDays: String(p.leadTimeDays),
    active: p.active,
    variants: p.stock.map((v) => ({ size: v.size, colour: v.colour, stock: String(v.stock) })),
    attributes: p.attributes,
    version: p.version,
  };
}

export const EMPTY_PRODUCT: ProductFormValues = {
  sku: "",
  name: "",
  familyCode: "",
  category: "",
  description: "",
  searchDescription: "",
  fabric: "",
  style: "",
  occasions: "",
  colours: "",
  currency: "USD",
  price: "",
  minPrice: "",
  madeToOrder: false,
  leadTimeDays: "",
  active: true,
  variants: [{ size: "", colour: "", stock: "" }],
  attributes: { common: {}, locales: {} },
  version: 0,
};

/** Locales to show for translatable attributes: the merchant default plus any already used. */
export function editorLocales(defaultLocale: string, existing: string[] = []): string[] {
  return [...new Set([defaultLocale, "en", ...existing])];
}
