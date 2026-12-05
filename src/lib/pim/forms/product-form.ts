import { MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import type { FamilyAttribute } from "../attributes";
import { PRODUCT_CURRENCIES, type ProductCurrency, type ProductInputRaw } from "../product-input";

/**
 * Converts the product editor's FormData into a ProductInputRaw. Money fields
 * arrive as decimal strings and are converted to minor units with string
 * arithmetic. Field names:
 *
 *   sku, name, familyCode, category, description, searchDescription, fabric, style,
 *   occasions (comma separated), colours (comma separated), currency, price,
 *   minPrice, madeToOrder, leadTimeDays, active,
 *   variants.<i>.size, variants.<i>.colour, variants.<i>.stock,
 *   attr.<code> (repeated for multiselect), attr.<code>@<locale>,
 *   attr.<code>.amount + attr.<code>.unit (measurement), attr.<code>.amount (price)
 */

export interface FormLike {
  get(name: string): FormDataEntryValue | null;
  getAll(name: string): FormDataEntryValue[];
  keys(): IterableIterator<string> | Iterator<string>;
}

const str = (form: FormLike, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

function intField(form: FormLike, name: string, label: string, errors: string[], optional = false): number | null | undefined {
  const text = str(form, name);
  if (text === "") {
    if (!optional) errors.push(`${label} is required`);
    return optional ? null : undefined;
  }
  if (!/^\d+$/.test(text)) {
    errors.push(`${label} must be a whole number`);
    return undefined;
  }
  return Number(text);
}

function moneyField(text: string, currency: Currency, label: string, errors: string[], optional = false): number | null | undefined {
  if (text === "") {
    if (!optional) errors.push(`${label} is required`);
    return optional ? null : undefined;
  }
  try {
    return parseDecimalToMinor(text, currency);
  } catch (error) {
    errors.push(`${label}: ${error instanceof MoneyError ? error.message : "invalid amount"}`);
    return undefined;
  }
}

export function parseProductForm(
  form: FormLike,
  familyAttributes: FamilyAttribute[] | null,
  locales: string[],
): { input?: ProductInputRaw; errors: string[] } {
  const errors: string[] = [];
  const currencyText = str(form, "currency").toUpperCase();
  const supported = (PRODUCT_CURRENCIES as readonly string[]).includes(currencyText);
  const currency = (supported ? currencyText : "USD") as ProductCurrency & Currency;
  if (!supported) errors.push("Currency is not supported");

  const variantIndexes = new Set<number>();
  for (const key of Array.from(form.keys() as Iterable<string>)) {
    const match = /^variants\.(\d{1,3})\.(size|colour|stock)$/.exec(key);
    if (match) variantIndexes.add(Number(match[1]));
  }
  const variants: { size: string; colour: string; stock: number }[] = [];
  for (const index of [...variantIndexes].sort((a, b) => a - b)) {
    const size = str(form, `variants.${index}.size`);
    const colour = str(form, `variants.${index}.colour`);
    const stockText = str(form, `variants.${index}.stock`);
    if (size === "" && colour === "" && stockText === "") continue;
    if (!size || !colour) {
      errors.push(`Variant ${index + 1} needs a size and a colour`);
      continue;
    }
    const stock = stockText === "" ? 0 : intField(form, `variants.${index}.stock`, `Variant ${index + 1} stock`, errors);
    if (typeof stock === "number") variants.push({ size, colour, stock });
  }
  const list = (name: string) =>
    str(form, name)
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);

  const common: Record<string, unknown> = {};
  const localeValues: Record<string, Record<string, unknown>> = {};
  for (const def of familyAttributes ?? []) {
    const name = `attr.${def.code}`;
    if (def.localizable) {
      for (const locale of locales) {
        const text = str(form, `${name}@${locale}`);
        if (text) (localeValues[locale] ??= {})[def.code] = text;
      }
      continue;
    }
    switch (def.type) {
      case "text":
      case "textarea":
      case "select":
      case "decimal": {
        const text = str(form, name);
        if (text) common[def.code] = text;
        break;
      }
      case "integer": {
        const value = intField(form, name, def.label, errors, true);
        if (typeof value === "number") common[def.code] = value;
        break;
      }
      case "boolean":
      {
        const all = form.getAll(name);
        if (all.length) common[def.code] = all.includes("true") || all.includes("on");
      }
        break;
      case "multiselect": {
        const values = form.getAll(name).filter((v): v is string => typeof v === "string" && v !== "");
        if (values.length) common[def.code] = values;
        break;
      }
      case "measurement": {
        const amount = str(form, `${name}.amount`);
        const unit = str(form, `${name}.unit`);
        if (amount) common[def.code] = { amount, unit };
        break;
      }
      case "price": {
        const amount = moneyField(str(form, `${name}.amount`), currency, def.label, errors, true);
        if (typeof amount === "number") common[def.code] = { amount, currency };
        break;
      }
    }
  }

  const leadTimeDays = intField(form, "leadTimeDays", "Lead time", errors);
  const price = moneyField(str(form, "price"), currency, "Price", errors);
  const minPrice = moneyField(str(form, "minPrice"), currency, "Minimum price", errors, true);
  const checked = (name: string) => form.getAll(name).some((v) => v === "on" || v === "true");

  if (errors.length) return { errors };
  return {
    errors,
    input: {
      sku: str(form, "sku"),
      name: str(form, "name"),
      familyCode: str(form, "familyCode") || null,
      category: str(form, "category"),
      description: str(form, "description"),
      // Absent from the form → undefined, which keeps the stored value.
      searchDescription: form.get("searchDescription") === null ? undefined : str(form, "searchDescription"),
      fabric: str(form, "fabric"),
      style: str(form, "style"),
      occasions: list("occasions"),
      colours: list("colours"),
      currency,
      price: price as number,
      minPrice: minPrice ?? null,
      madeToOrder: checked("madeToOrder"),
      leadTimeDays: leadTimeDays as number,
      active: checked("active"),
      attributes: { common, locales: localeValues },
      variants,
    },
  };
}
