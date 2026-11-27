import Papa from "papaparse";
import { isCurrency, minorToDecimalString, MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import { LOCALE_PATTERN, ATTRIBUTE_CODE_PATTERN, type FamilyAttribute } from "./attributes";
import { formatIssues, productInputSchema, type ProductInput } from "./product-input";
import type { ProductSnapshot } from "./snapshot";

/**
 * Catalogue CSV format (one product per row):
 *
 *   sku,name,family,description,material,dimensions,gsm,moq,lead_time_days,
 *   currency,sample_unit_price,floor_unit_price,tiers,active,
 *   attr.<code>,attr.<code>@<locale>, …
 *
 * - Money columns are plain decimals in the row's currency ("2.20").
 * - tiers is "minQty:price|minQty:price", e.g. "200:2.20|500:1.95|2000:1.70".
 * - multiselect values are "a|b"; measurements are "38 cm"; prices "3.00 EUR";
 *   booleans are true/false/yes/no/1/0.
 * Parsing uses strings only; money never passes through floating point.
 */

export const CORE_COLUMNS = [
  "sku",
  "name",
  "family",
  "description",
  "material",
  "dimensions",
  "gsm",
  "moq",
  "lead_time_days",
  "currency",
  "sample_unit_price",
  "floor_unit_price",
  "tiers",
  "active",
] as const;

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_ROWS = 5000;

export interface ParsedRow {
  /** 1-based line number in the file, counting the header as line 1. */
  line: number;
  sku: string;
  input?: ProductInput;
  errors: string[];
}

export interface ParseResult {
  rows: ParsedRow[];
  fileErrors: string[];
}

/** Looks up family attributes by family code. */
export type FamilyLookup = (familyCode: string) => FamilyAttribute[] | undefined;

const BOOL_TRUE = new Set(["true", "yes", "1", "y"]);
const BOOL_FALSE = new Set(["false", "no", "0", "n"]);

function parseInteger(text: string, label: string, errors: string[], { optional = false } = {}): number | null {
  const value = text.trim();
  if (value === "") {
    if (!optional) errors.push(`${label}: is required`);
    return null;
  }
  if (!/^\d+$/.test(value)) {
    errors.push(`${label}: "${text}" is not a whole number`);
    return null;
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    errors.push(`${label}: "${text}" is too large`);
    return null;
  }
  return n;
}

function parseMoney(text: string, currency: Currency, label: string, errors: string[], { optional = false } = {}): number | null {
  if (text.trim() === "") {
    if (!optional) errors.push(`${label}: is required`);
    return null;
  }
  try {
    return parseDecimalToMinor(text, currency);
  } catch (error) {
    errors.push(`${label}: ${error instanceof MoneyError ? error.message : "invalid amount"}`);
    return null;
  }
}

function parseBool(text: string, label: string, errors: string[], fallback: boolean): boolean {
  const value = text.trim().toLowerCase();
  if (value === "") return fallback;
  if (BOOL_TRUE.has(value)) return true;
  if (BOOL_FALSE.has(value)) return false;
  errors.push(`${label}: "${text}" should be true or false`);
  return fallback;
}

export function parseTiers(text: string, currency: Currency, errors: string[]): { minQty: number; unitPrice: number }[] {
  const tiers: { minQty: number; unitPrice: number }[] = [];
  const parts = text.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    errors.push("tiers: at least one tier is required, e.g. 200:2.20|500:1.95");
    return tiers;
  }
  for (const part of parts) {
    const match = /^(\d+)\s*[:=]\s*(\S+)$/.exec(part);
    if (!match) {
      errors.push(`tiers: "${part}" should look like 500:1.95`);
      continue;
    }
    const minQty = parseInteger(match[1], `tiers (${part})`, errors);
    const unitPrice = parseMoney(match[2], currency, `tiers (${part})`, errors);
    if (minQty !== null && unitPrice !== null) tiers.push({ minQty, unitPrice });
  }
  return tiers;
}

function parseAttributeCell(def: FamilyAttribute, text: string, label: string, errors: string[]): unknown {
  const value = text.trim();
  if (value === "") return undefined;
  switch (def.type) {
    case "text":
    case "textarea":
      return text.trim();
    case "integer":
      return parseInteger(value, label, errors) ?? undefined;
    case "decimal":
      if (!/^\d+(\.\d+)?$/.test(value)) {
        errors.push(`${label}: "${text}" is not a plain decimal`);
        return undefined;
      }
      return value;
    case "boolean":
      return parseBool(value, label, errors, false);
    case "select":
      return value;
    case "multiselect":
      return value.split("|").map((v) => v.trim()).filter(Boolean);
    case "measurement": {
      const match = /^(\d+(?:\.\d+)?)\s*([A-Za-z]+)$/.exec(value);
      if (!match) {
        errors.push(`${label}: "${text}" should look like "38 cm"`);
        return undefined;
      }
      return { amount: match[1], unit: match[2] };
    }
    case "price": {
      const match = /^(\S+)\s+([A-Z]{3})$/.exec(value);
      if (!match || !isCurrency(match[2])) {
        errors.push(`${label}: "${text}" should look like "3.00 EUR"`);
        return undefined;
      }
      const amount = parseMoney(match[1], match[2], label, errors);
      return amount === null ? undefined : { amount, currency: match[2] };
    }
  }
}

/** Parses catalogue CSV text into validated product inputs, collecting per-row errors. */
export function parseCatalogueCsv(text: string, families: FamilyLookup): ParseResult {
  const fileErrors: string[] = [];
  if (new TextEncoder().encode(text).length > MAX_CSV_BYTES) {
    return { rows: [], fileErrors: [`The file is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB`] };
  }
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = parsed.meta.fields ?? [];
  for (const required of ["sku", "name", "moq", "lead_time_days", "currency", "sample_unit_price", "tiers"]) {
    if (!headers.includes(required)) fileErrors.push(`Missing column "${required}"`);
  }
  const unknownHeaders = headers.filter((h) => !(CORE_COLUMNS as readonly string[]).includes(h) && !/^attr\.[a-z][a-z0-9_]*(@[a-z]{2}(-[A-Z]{2})?)?$/.test(h));
  if (unknownHeaders.length) fileErrors.push(`Unknown columns: ${unknownHeaders.join(", ")}`);
  for (const error of parsed.errors.filter((e) => e.type !== "FieldMismatch")) {
    fileErrors.push(`Line ${(error.row ?? 0) + 2}: ${error.message}`);
  }
  if (parsed.data.length > MAX_CSV_ROWS) fileErrors.push(`The file has more than ${MAX_CSV_ROWS} rows`);
  if (fileErrors.length) return { rows: [], fileErrors };

  // Rows whose column count differs from the header (usually an unquoted comma).
  const mismatched = new Map<number, string>();
  for (const error of parsed.errors.filter((e) => e.type === "FieldMismatch" && typeof e.row === "number")) {
    mismatched.set(error.row as number, `This row has ${error.code === "TooManyFields" ? "more" : "fewer"} columns than the header. Quote values that contain commas.`);
  }

  const seen = new Map<string, number>();
  const rows: ParsedRow[] = parsed.data.map((record, index) => {
    const line = index + 2;
    const errors: string[] = [];
    const cell = (name: string) => (record[name] ?? "").toString();
    const sku = cell("sku").trim().toUpperCase();
    const mismatch = mismatched.get(index);
    if (mismatch) return { line, sku, errors: [mismatch] };

    const currencyText = cell("currency").trim().toUpperCase();
    if (!isCurrency(currencyText)) errors.push(`currency: "${cell("currency")}" is not supported`);
    const currency: Currency = isCurrency(currencyText) ? currencyText : "EUR";

    const familyCode = cell("family").trim() || null;
    const familyAttributes = familyCode ? families(familyCode) : undefined;
    if (familyCode && !familyAttributes) errors.push(`family: no family called "${familyCode}"`);

    const common: Record<string, unknown> = {};
    const locales: Record<string, Record<string, unknown>> = {};
    for (const header of headers.filter((h) => h.startsWith("attr."))) {
      const [code, locale] = header.slice(5).split("@");
      const text = cell(header);
      if (text.trim() === "") continue;
      if (!ATTRIBUTE_CODE_PATTERN.test(code) || (locale && !LOCALE_PATTERN.test(locale))) continue;
      const def = familyAttributes?.find((a) => a.code === code);
      if (!def) {
        errors.push(`${header}: not an attribute of ${familyCode ? `family "${familyCode}"` : "a product without a family"}`);
        continue;
      }
      const value = parseAttributeCell(def, text, header, errors);
      if (value === undefined) continue;
      if (locale) (locales[locale] ??= {})[code] = value;
      else common[code] = value;
    }

    const candidate = {
      sku,
      name: cell("name"),
      familyCode,
      description: cell("description"),
      material: cell("material"),
      dimensions: cell("dimensions"),
      gsm: parseInteger(cell("gsm"), "gsm", errors, { optional: true }),
      moq: parseInteger(cell("moq"), "moq", errors),
      leadTimeDays: parseInteger(cell("lead_time_days"), "lead_time_days", errors),
      currency,
      sampleUnitPrice: parseMoney(cell("sample_unit_price"), currency, "sample_unit_price", errors),
      floorUnitPrice: parseMoney(cell("floor_unit_price"), currency, "floor_unit_price", errors, { optional: true }),
      active: parseBool(cell("active"), "active", errors, true),
      attributes: { common, locales },
      tiers: parseTiers(cell("tiers"), currency, errors),
    };

    if (sku) {
      const previous = seen.get(sku);
      if (previous) errors.push(`sku: ${sku} already appears on line ${previous}`);
      else seen.set(sku, line);
    }

    if (errors.length) return { line, sku, errors };
    const result = productInputSchema.safeParse(candidate);
    if (!result.success) return { line, sku, errors: formatIssues(result.error) };
    return { line, sku, input: result.data, errors: [] };
  });

  return { rows, fileErrors };
}

/** Neutralises spreadsheet formula injection in exported cells. */
export function safeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function formatAttribute(def: FamilyAttribute | undefined, value: unknown): string {
  if (value === undefined || value === null) return "";
  if (!def) return typeof value === "string" ? value : JSON.stringify(value);
  switch (def.type) {
    case "multiselect":
      return (value as string[]).join("|");
    case "measurement": {
      const m = value as { amount: string; unit: string };
      return `${m.amount} ${m.unit}`;
    }
    case "price": {
      const p = value as { amount: number; currency: Currency };
      return `${minorToDecimalString(p.amount, p.currency)} ${p.currency}`;
    }
    case "boolean":
      return value ? "true" : "false";
    default:
      return String(value);
  }
}

/** Serialises products to the same CSV format the importer reads. */
export function toCatalogueCsv(items: ProductSnapshot[], families: FamilyLookup): string {
  const attrHeaders = new Set<string>();
  for (const item of items) {
    for (const code of Object.keys(item.attributes.common)) attrHeaders.add(`attr.${code}`);
    for (const [locale, bag] of Object.entries(item.attributes.locales)) for (const code of Object.keys(bag)) attrHeaders.add(`attr.${code}@${locale}`);
  }
  const headers = [...CORE_COLUMNS, ...[...attrHeaders].sort()];
  const data = items.map((item) => {
    const defs = item.familyCode ? families(item.familyCode) : undefined;
    const row: Record<string, string> = {
      sku: item.sku,
      name: item.name,
      family: item.familyCode ?? "",
      description: item.description,
      material: item.material,
      dimensions: item.dimensions,
      gsm: item.gsm === null ? "" : String(item.gsm),
      moq: String(item.moq),
      lead_time_days: String(item.leadTimeDays),
      currency: item.currency,
      sample_unit_price: minorToDecimalString(item.sampleUnitPrice, item.currency),
      floor_unit_price: item.floorUnitPrice === null ? "" : minorToDecimalString(item.floorUnitPrice, item.currency),
      tiers: item.tiers.map((t) => `${t.minQty}:${minorToDecimalString(t.unitPrice, item.currency)}`).join("|"),
      active: item.active ? "true" : "false",
    };
    for (const header of attrHeaders) {
      const [code, locale] = header.slice(5).split("@");
      const value = locale ? item.attributes.locales[locale]?.[code] : item.attributes.common[code];
      row[header] = formatAttribute(defs?.find((d) => d.code === code), value);
    }
    return headers.map((h) => safeCell(row[h] ?? ""));
  });
  return Papa.unparse({ fields: headers, data }, { newline: "\n" }) + "\n";
}
