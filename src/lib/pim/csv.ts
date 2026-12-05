import Papa from "papaparse";
import { isCurrency, minorToDecimalString, MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import { LOCALE_PATTERN, ATTRIBUTE_CODE_PATTERN, type FamilyAttribute } from "./attributes";
import { formatIssues, PRODUCT_CURRENCIES, productInputSchema, type ProductCurrency, type ProductInput } from "./product-input";
import type { ProductSnapshot } from "./snapshot";

/**
 * Catalogue CSV format (one product per row):
 *
 *   sku,name,family,category,description,search_description,fabric,style,
 *   occasions,colours,currency,price,min_price,made_to_order,lead_time_days,
 *   variants,active,attr.<code>,attr.<code>@<locale>, …
 *
 * - search_description is optional; a file without the column keeps each
 *   product's stored search description.
 *
 * - Money columns are plain decimals in the row's currency ("220.00").
 * - variants is "size/colour:stock|…", e.g. "S/Pink:2|M/Pink:4|L/Pink:0".
 * - occasions and colours are "a|b"; booleans are true/false/yes/no/1/0.
 * - Attribute cells: multiselect "a|b", measurement "38 cm", price "3.00 USD".
 * Parsing uses strings only; money never passes through floating point.
 */

export const CORE_COLUMNS = [
  "sku",
  "name",
  "family",
  "category",
  "description",
  "search_description",
  "fabric",
  "style",
  "occasions",
  "colours",
  "currency",
  "price",
  "min_price",
  "made_to_order",
  "lead_time_days",
  "variants",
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

export function parseVariants(text: string, errors: string[]): { size: string; colour: string; stock: number }[] {
  const variants: { size: string; colour: string; stock: number }[] = [];
  const parts = text.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    errors.push("variants: at least one variant is required, e.g. S/Pink:2|M/Pink:4");
    return variants;
  }
  for (const part of parts) {
    const match = /^([^/:|]+)\/([^/:|]+):\s*(\S+)$/.exec(part);
    if (!match) {
      errors.push(`variants: "${part}" should look like M/Pink:4`);
      continue;
    }
    const stock = parseInteger(match[3], `variants (${part})`, errors);
    if (stock !== null) variants.push({ size: match[1].trim(), colour: match[2].trim(), stock });
  }
  return variants;
}

const splitList = (text: string) => text.split("|").map((v) => v.trim()).filter(Boolean);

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
  for (const required of ["sku", "name", "category", "currency", "price", "lead_time_days", "variants"]) {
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
    const supported = (PRODUCT_CURRENCIES as readonly string[]).includes(currencyText);
    if (!supported) errors.push(`currency: "${cell("currency")}" is not supported (use ${PRODUCT_CURRENCIES.join(", ")})`);
    const currency: ProductCurrency = supported ? (currencyText as ProductCurrency) : "USD";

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
      category: cell("category"),
      description: cell("description"),
      searchDescription: headers.includes("search_description") ? cell("search_description") : undefined,
      fabric: cell("fabric"),
      style: cell("style"),
      occasions: splitList(cell("occasions")),
      colours: splitList(cell("colours")),
      currency,
      price: parseMoney(cell("price"), currency, "price", errors),
      minPrice: parseMoney(cell("min_price"), currency, "min_price", errors, { optional: true }),
      madeToOrder: parseBool(cell("made_to_order"), "made_to_order", errors, false),
      leadTimeDays: parseInteger(cell("lead_time_days"), "lead_time_days", errors),
      active: parseBool(cell("active"), "active", errors, true),
      attributes: { common, locales },
      variants: parseVariants(cell("variants"), errors),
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
export function toCatalogueCsv(items: (ProductSnapshot & { stock: { sku: string; stock: number }[] })[], families: FamilyLookup): string {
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
      category: item.category,
      description: item.description,
      search_description: item.searchDescription,
      fabric: item.fabric,
      style: item.style,
      occasions: item.occasions.join("|"),
      colours: item.colours.join("|"),
      currency: item.currency,
      price: minorToDecimalString(item.price, item.currency),
      min_price: item.minPrice === null ? "" : minorToDecimalString(item.minPrice, item.currency),
      made_to_order: item.madeToOrder ? "true" : "false",
      lead_time_days: String(item.leadTimeDays),
      variants: item.variants.map((v) => `${v.size}/${v.colour}:${item.stock.find((s) => s.sku === v.sku)?.stock ?? 0}`).join("|"),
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
