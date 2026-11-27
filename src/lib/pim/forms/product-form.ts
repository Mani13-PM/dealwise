import { isCurrency, MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import type { FamilyAttribute } from "../attributes";
import type { ProductInputRaw } from "../product-input";

/**
 * Converts the product editor's FormData into a ProductInputRaw. Money fields
 * arrive as decimal strings and are converted to minor units with string
 * arithmetic. Field names:
 *
 *   sku, name, familyCode, description, material, dimensions, gsm, moq,
 *   leadTimeDays, currency, sampleUnitPrice, floorUnitPrice, active,
 *   tiers.<i>.minQty, tiers.<i>.unitPrice,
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
  const currency: Currency = isCurrency(currencyText) ? currencyText : "EUR";
  if (!isCurrency(currencyText)) errors.push("Currency is not supported");

  const tierIndexes = new Set<number>();
  for (const key of Array.from(form.keys() as Iterable<string>)) {
    const match = /^tiers\.(\d{1,2})\.(minQty|unitPrice)$/.exec(key);
    if (match) tierIndexes.add(Number(match[1]));
  }
  const tiers: { minQty: number; unitPrice: number }[] = [];
  for (const index of [...tierIndexes].sort((a, b) => a - b)) {
    const qtyText = str(form, `tiers.${index}.minQty`);
    const priceText = str(form, `tiers.${index}.unitPrice`);
    if (qtyText === "" && priceText === "") continue;
    const minQty = intField(form, `tiers.${index}.minQty`, `Tier ${index + 1} quantity`, errors);
    const unitPrice = moneyField(priceText, currency, `Tier ${index + 1} price`, errors);
    if (typeof minQty === "number" && typeof unitPrice === "number") tiers.push({ minQty, unitPrice });
  }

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

  const moq = intField(form, "moq", "MOQ", errors);
  const leadTimeDays = intField(form, "leadTimeDays", "Lead time", errors);
  const gsm = intField(form, "gsm", "GSM", errors, true);
  const sampleUnitPrice = moneyField(str(form, "sampleUnitPrice"), currency, "Sample unit price", errors);
  const floorUnitPrice = moneyField(str(form, "floorUnitPrice"), currency, "Floor price", errors, true);

  if (errors.length) return { errors };
  return {
    errors,
    input: {
      sku: str(form, "sku"),
      name: str(form, "name"),
      familyCode: str(form, "familyCode") || null,
      description: str(form, "description"),
      material: str(form, "material"),
      dimensions: str(form, "dimensions"),
      gsm: gsm ?? null,
      moq: moq as number,
      leadTimeDays: leadTimeDays as number,
      currency,
      sampleUnitPrice: sampleUnitPrice as number,
      floorUnitPrice: floorUnitPrice ?? null,
      active: form.get("active") === "on" || form.get("active") === "true",
      attributes: { common, locales: localeValues },
      tiers,
    },
  };
}
