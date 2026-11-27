import { z } from "zod";
import { isCurrency } from "@/lib/money";
import type { AttributeOption, AttributeValidation } from "@/lib/db/schema";

/**
 * Typed attribute definitions and value validation for the mini-PIM.
 * Values are JSON-safe; decimals and measurements are kept as strings so no
 * floating point is ever stored.
 */

export const ATTRIBUTE_TYPES = [
  "text",
  "textarea",
  "integer",
  "decimal",
  "boolean",
  "select",
  "multiselect",
  "measurement",
  "price",
] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

export interface AttributeDefinition {
  code: string;
  label: string;
  type: AttributeType;
  localizable: boolean;
  options: AttributeOption[];
  validation: AttributeValidation;
}

export interface FamilyAttribute extends AttributeDefinition {
  groupCode: string;
  required: boolean;
  position: number;
}

export const ATTRIBUTE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;
export const LOCALE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;
const DECIMAL_STRING = /^\d+(\.\d+)?$/;

export const attributeDefinitionSchema = z
  .object({
    code: z.string().regex(ATTRIBUTE_CODE_PATTERN, "Use lowercase letters, digits and underscores, starting with a letter"),
    label: z.string().trim().min(1).max(120),
    type: z.enum(ATTRIBUTE_TYPES),
    localizable: z.boolean().default(false),
    options: z
      .array(z.object({ code: z.string().regex(ATTRIBUTE_CODE_PATTERN), label: z.string().trim().min(1).max(120) }))
      .max(200)
      .default([]),
    validation: z
      .object({
        min: z.number().int().optional(),
        max: z.number().int().optional(),
        maxLength: z.number().int().positive().max(20_000).optional(),
        pattern: z.string().max(200).optional(),
        units: z.array(z.string().min(1).max(10)).max(20).optional(),
      })
      .default({}),
  })
  .superRefine((def, ctx) => {
    const needsOptions = def.type === "select" || def.type === "multiselect";
    if (needsOptions && def.options.length === 0) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Select attributes need at least one option" });
    }
    if (!needsOptions && def.options.length > 0) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Only select attributes have options" });
    }
    const codes = new Set(def.options.map((o) => o.code));
    if (codes.size !== def.options.length) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Option codes must be unique" });
    }
    if (def.validation.pattern !== undefined) {
      try {
        new RegExp(def.validation.pattern);
      } catch {
        ctx.addIssue({ code: "custom", path: ["validation", "pattern"], message: "Pattern is not a valid regular expression" });
      }
    }
    if (def.type === "measurement" && !(def.validation.units && def.validation.units.length > 0)) {
      ctx.addIssue({ code: "custom", path: ["validation", "units"], message: "Measurement attributes need at least one unit" });
    }
  });

export type AttributeDefinitionInput = z.input<typeof attributeDefinitionSchema>;

export interface MeasurementValue {
  amount: string;
  unit: string;
}

export interface PriceValue {
  amount: number;
  currency: string;
}

/** Returns an error message, or null when `value` is valid for `def`. */
export function validateAttributeValue(def: AttributeDefinition, value: unknown): string | null {
  const v = def.validation;
  switch (def.type) {
    case "text":
    case "textarea": {
      if (typeof value !== "string") return "must be text";
      const max = v.maxLength ?? (def.type === "text" ? 255 : 5000);
      if (value.length > max) return `must be at most ${max} characters`;
      if (v.pattern && !new RegExp(v.pattern).test(value)) return "does not match the required format";
      return null;
    }
    case "integer": {
      if (typeof value !== "number" || !Number.isSafeInteger(value)) return "must be a whole number";
      if (v.min !== undefined && value < v.min) return `must be at least ${v.min}`;
      if (v.max !== undefined && value > v.max) return `must be at most ${v.max}`;
      return null;
    }
    case "decimal":
      return typeof value === "string" && DECIMAL_STRING.test(value) ? null : "must be a plain decimal such as 12.5";
    case "boolean":
      return typeof value === "boolean" ? null : "must be true or false";
    case "select":
      return typeof value === "string" && def.options.some((o) => o.code === value)
        ? null
        : `must be one of: ${def.options.map((o) => o.code).join(", ")}`;
    case "multiselect": {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return "must be a list of options";
      if (new Set(value).size !== value.length) return "must not repeat options";
      const unknown = value.filter((item) => !def.options.some((o) => o.code === item));
      return unknown.length ? `has unknown options: ${unknown.join(", ")}` : null;
    }
    case "measurement": {
      const m = value as MeasurementValue;
      if (!m || typeof m !== "object" || typeof m.amount !== "string" || typeof m.unit !== "string") {
        return "must be an amount and a unit";
      }
      if (!DECIMAL_STRING.test(m.amount)) return "amount must be a plain decimal";
      if (v.units && !v.units.includes(m.unit)) return `unit must be one of: ${v.units.join(", ")}`;
      return null;
    }
    case "price": {
      const p = value as PriceValue;
      if (!p || typeof p !== "object" || !Number.isSafeInteger(p.amount) || p.amount < 0) {
        return "must be a non-negative amount in minor units";
      }
      return typeof p.currency === "string" && isCurrency(p.currency) ? null : "has an unsupported currency";
    }
  }
}

export function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}
