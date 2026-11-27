import type { Currency } from "@/lib/money";
import type { PricingProduct } from "@/lib/pricing";
import type { ProductAttributeValues, ProductChange } from "@/lib/db/schema";
import { isEmptyValue, validateAttributeValue, type FamilyAttribute } from "./attributes";
import type { ProductInput } from "./product-input";

/**
 * A product snapshot is the complete, immutable state of a product at one
 * version. Quotes store (productId, version) and can always rebuild their
 * inputs from product_versions.
 */
export interface ProductSnapshot {
  sku: string;
  name: string;
  familyCode: string | null;
  description: string;
  material: string;
  dimensions: string;
  gsm: number | null;
  moq: number;
  leadTimeDays: number;
  currency: Currency;
  sampleUnitPrice: number;
  floorUnitPrice: number | null;
  active: boolean;
  attributes: ProductAttributeValues;
  tiers: { minQty: number; unitPrice: number }[];
}

export interface VersionedSnapshot extends ProductSnapshot {
  productId: string;
  version: number;
}

export function snapshotFromInput(input: ProductInput): ProductSnapshot {
  return {
    sku: input.sku,
    name: input.name,
    familyCode: input.familyCode,
    description: input.description,
    material: input.material,
    dimensions: input.dimensions,
    gsm: input.gsm,
    moq: input.moq,
    leadTimeDays: input.leadTimeDays,
    currency: input.currency,
    sampleUnitPrice: input.sampleUnitPrice,
    floorUnitPrice: input.floorUnitPrice,
    active: input.active,
    attributes: normaliseAttributes(input.attributes),
    tiers: input.tiers.map((t) => ({ minQty: t.minQty, unitPrice: t.unitPrice })),
  };
}

/** Drops empty values and sorts keys so equal content compares equal. */
export function normaliseAttributes(values: { common?: Record<string, unknown>; locales?: Record<string, Record<string, unknown>> }): ProductAttributeValues {
  const clean = (bag: Record<string, unknown> = {}) =>
    Object.fromEntries(
      Object.keys(bag)
        .sort()
        .filter((key) => !isEmptyValue(bag[key]))
        .map((key) => [key, bag[key]]),
    );
  const locales: Record<string, Record<string, unknown>> = {};
  for (const locale of Object.keys(values.locales ?? {}).sort()) {
    const bag = clean(values.locales?.[locale]);
    if (Object.keys(bag).length) locales[locale] = bag;
  }
  return { common: clean(values.common), locales };
}

export function toPricingProduct(snapshot: ProductSnapshot): PricingProduct {
  return {
    sku: snapshot.sku,
    name: snapshot.name,
    currency: snapshot.currency,
    moq: snapshot.moq,
    sampleUnitPrice: snapshot.sampleUnitPrice,
    floorUnitPrice: snapshot.floorUnitPrice,
    tiers: snapshot.tiers,
  };
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v,
  );
}

/** Field-level differences between two snapshots (top-level fields; attributes per key). */
export function diffSnapshots(before: ProductSnapshot | null, after: ProductSnapshot): ProductChange[] {
  if (!before) return [{ field: "created", from: null, to: after.sku }];
  const changes: ProductChange[] = [];
  const keys = Object.keys(after) as (keyof ProductSnapshot)[];
  for (const key of keys) {
    if (key === "attributes") continue;
    if (stable(before[key]) !== stable(after[key])) changes.push({ field: key, from: before[key], to: after[key] });
  }
  const attrKeys = new Set([...Object.keys(before.attributes.common), ...Object.keys(after.attributes.common)]);
  for (const code of [...attrKeys].sort()) {
    const from = before.attributes.common[code];
    const to = after.attributes.common[code];
    if (stable(from) !== stable(to)) changes.push({ field: `attributes.${code}`, from: from ?? null, to: to ?? null });
  }
  const locales = new Set([...Object.keys(before.attributes.locales), ...Object.keys(after.attributes.locales)]);
  for (const locale of [...locales].sort()) {
    const a = before.attributes.locales[locale] ?? {};
    const b = after.attributes.locales[locale] ?? {};
    for (const code of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      if (stable(a[code]) !== stable(b[code])) changes.push({ field: `attributes.${code}@${locale}`, from: a[code] ?? null, to: b[code] ?? null });
    }
  }
  return changes;
}

export interface AttributeCheck {
  errors: string[];
  completeness: number;
  missingRequired: string[];
}

/**
 * Validates family attribute values and computes completeness: the share of
 * required family attributes that have a value (localizable ones in the
 * exporter's default locale).
 */
export function checkAttributes(values: ProductAttributeValues, familyAttributes: FamilyAttribute[] | null, defaultLocale: string): AttributeCheck {
  const errors: string[] = [];
  if (!familyAttributes) {
    const used = [...Object.keys(values.common), ...Object.values(values.locales).flatMap((bag) => Object.keys(bag))];
    if (used.length) errors.push("Attributes need a product family");
    return { errors, completeness: 100, missingRequired: [] };
  }
  const byCode = new Map(familyAttributes.map((a) => [a.code, a]));
  for (const [code, value] of Object.entries(values.common)) {
    const def = byCode.get(code);
    if (!def) errors.push(`attributes.${code}: not part of this family`);
    else if (def.localizable) errors.push(`attributes.${code}: is translatable, so set it per language`);
    else {
      const message = validateAttributeValue(def, value);
      if (message) errors.push(`attributes.${code}: ${message}`);
    }
  }
  for (const [locale, bag] of Object.entries(values.locales)) {
    for (const [code, value] of Object.entries(bag)) {
      const def = byCode.get(code);
      if (!def) errors.push(`attributes.${code}@${locale}: not part of this family`);
      else if (!def.localizable) errors.push(`attributes.${code}@${locale}: is not translatable`);
      else {
        const message = validateAttributeValue(def, value);
        if (message) errors.push(`attributes.${code}@${locale}: ${message}`);
      }
    }
  }
  const required = familyAttributes.filter((a) => a.required);
  const missingRequired = required
    .filter((a) => isEmptyValue(a.localizable ? values.locales[defaultLocale]?.[a.code] : values.common[a.code]))
    .map((a) => a.code);
  const completeness = required.length === 0 ? 100 : Math.floor(((required.length - missingRequired.length) * 100) / required.length);
  return { errors, completeness, missingRequired };
}
