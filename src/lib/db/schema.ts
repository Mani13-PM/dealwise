import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Database schema. IDs are UUIDs, timestamps are UTC (timestamptz), and money
 * is integer minor units next to an ISO 4217 currency code.
 *
 * This file currently holds the exporter, pricing and mini-PIM tables. The
 * enquiry, quote, order, Stripe and usage tables from the spec are added by
 * their own milestones.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

export const exporters = pgTable("exporters", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  addressLines: text("address_lines").notNull().default(""),
  country: text("country").notNull(),
  baseCurrency: text("base_currency").notNull().default("EUR"),
  defaultIncoterm: text("default_incoterm").notNull().default("FOB"),
  portOfLoading: text("port_of_loading").notNull(),
  standardSampleQty: integer("standard_sample_qty").notNull().default(5),
  defaultLocale: text("default_locale").notNull().default("en"),
  stripePlatformCustomerId: text("stripe_platform_customer_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const pricingSettings = pgTable(
  "pricing_settings",
  {
    exporterId: uuid("exporter_id")
      .primaryKey()
      .references(() => exporters.id, { onDelete: "cascade" }),
    currency: text("currency").notNull(),
    printSetupPerColour: integer("print_setup_per_colour").notNull(),
    printPerUnitPerColour: integer("print_per_unit_per_colour").notNull(),
    samplePrintSetup: integer("sample_print_setup").notNull(),
    fobChargePerUnit: integer("fob_charge_per_unit").notNull(),
    fobMinCharge: integer("fob_min_charge").notNull(),
    /** { EU, UK, US, MIDDLE_EAST, REST_OF_WORLD } in minor units. */
    courierByRegion: jsonb("courier_by_region").$type<Record<string, number>>().notNull(),
    quoteValidityDays: integer("quote_validity_days").notNull(),
    samplePackPrice: integer("sample_pack_price").notNull(),
    discountAutoMaxBps: integer("discount_auto_max_bps").notNull().default(500),
    discountApprovalMaxBps: integer("discount_approval_max_bps").notNull().default(1200),
    discountAllowSamples: boolean("discount_allow_samples").notNull().default(false),
    /** When on, quotes whose only discount is in the automatic band send without a click. */
    autoSendInBand: boolean("auto_send_in_band").notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("pricing_settings_amounts_non_negative", sql`${t.printSetupPerColour} >= 0 AND ${t.printPerUnitPerColour} >= 0 AND ${t.samplePrintSetup} >= 0 AND ${t.fobChargePerUnit} >= 0 AND ${t.fobMinCharge} >= 0 AND ${t.samplePackPrice} >= 0`),
    check("pricing_settings_discount_order", sql`0 <= ${t.discountAutoMaxBps} AND ${t.discountAutoMaxBps} <= ${t.discountApprovalMaxBps} AND ${t.discountApprovalMaxBps} <= 5000`),
  ],
);

// ---------------------------------------------------------------------------
// Mini-PIM: attributes, families, products, tiers, versions.
// Modelled on the PIM concepts of attribute families and typed attributes;
// written from scratch for ExportQuote.
// ---------------------------------------------------------------------------

export const attributeType = pgEnum("pim_attribute_type", [
  "text",
  "textarea",
  "integer",
  "decimal",
  "boolean",
  "select",
  "multiselect",
  "measurement",
  "price",
]);

export interface AttributeOption {
  code: string;
  label: string;
}

export interface AttributeValidation {
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: string;
  /** Allowed units for measurement attributes, e.g. ["cm", "mm"]. */
  units?: string[];
}

export const pimAttributes = pgTable(
  "pim_attributes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    exporterId: uuid("exporter_id")
      .notNull()
      .references(() => exporters.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label").notNull(),
    type: attributeType("type").notNull(),
    localizable: boolean("localizable").notNull().default(false),
    options: jsonb("options").$type<AttributeOption[]>().notNull().default([]),
    validation: jsonb("validation").$type<AttributeValidation>().notNull().default({}),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pim_attributes_exporter_code").on(t.exporterId, t.code)],
);

export const pimFamilies = pgTable(
  "pim_families",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    exporterId: uuid("exporter_id")
      .notNull()
      .references(() => exporters.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pim_families_exporter_code").on(t.exporterId, t.code)],
);

export const pimFamilyAttributes = pgTable(
  "pim_family_attributes",
  {
    familyId: uuid("family_id")
      .notNull()
      .references(() => pimFamilies.id, { onDelete: "cascade" }),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => pimAttributes.id, { onDelete: "cascade" }),
    groupCode: text("group_code").notNull().default("general"),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.familyId, t.attributeId] })],
);

/** Family-defined attribute values. Localizable values live under `locales[locale]`. */
export interface ProductAttributeValues {
  common: Record<string, unknown>;
  locales: Record<string, Record<string, unknown>>;
}

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    exporterId: uuid("exporter_id")
      .notNull()
      .references(() => exporters.id, { onDelete: "cascade" }),
    familyId: uuid("family_id").references(() => pimFamilies.id, { onDelete: "restrict" }),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    material: text("material").notNull().default(""),
    dimensions: text("dimensions").notNull().default(""),
    gsm: integer("gsm"),
    moq: integer("moq").notNull(),
    leadTimeDays: integer("lead_time_days").notNull(),
    currency: text("currency").notNull(),
    sampleUnitPrice: integer("sample_unit_price").notNull(),
    floorUnitPrice: integer("floor_unit_price"),
    active: boolean("active").notNull().default(true),
    attributes: jsonb("attributes").$type<ProductAttributeValues>().notNull().default({ common: {}, locales: {} }),
    completeness: integer("completeness").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_exporter_sku").on(t.exporterId, t.sku),
    index("products_family").on(t.familyId),
    check("products_moq_positive", sql`${t.moq} > 0`),
    check("products_amounts_non_negative", sql`${t.sampleUnitPrice} >= 0 AND (${t.floorUnitPrice} IS NULL OR ${t.floorUnitPrice} >= 0)`),
    check("products_completeness_range", sql`${t.completeness} BETWEEN 0 AND 100`),
    check("products_version_positive", sql`${t.version} > 0`),
  ],
);

export const priceTiers = pgTable(
  "price_tiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    minQty: integer("min_qty").notNull(),
    unitPrice: integer("unit_price").notNull(),
    currency: text("currency").notNull(),
  },
  (t) => [
    uniqueIndex("price_tiers_product_min_qty").on(t.productId, t.minQty),
    check("price_tiers_values", sql`${t.minQty} > 0 AND ${t.unitPrice} >= 0`),
  ],
);

export type ProductChange = { field: string; from: unknown; to: unknown };

/**
 * Append-only history. Each row stores the full snapshot at that version, so
 * a quote that references (product_id, version) can always be reproduced.
 */
export const productVersions = pgTable(
  "product_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    changes: jsonb("changes").$type<ProductChange[]>().notNull(),
    actor: text("actor").notNull(),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("product_versions_product_version").on(t.productId, t.version)],
);
