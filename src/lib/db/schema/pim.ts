import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { bytea, createdAt, updatedAt } from "./columns";
import { merchants } from "./merchant";

// ---------------------------------------------------------------------------
// PIM-lite: attributes, families, products, variants, images, versions.
// Modelled on the PIM concepts of attribute families and typed attributes;
// written from scratch for this project.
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
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label").notNull(),
    type: attributeType("type").notNull(),
    localizable: boolean("localizable").notNull().default(false),
    options: jsonb("options").$type<AttributeOption[]>().notNull().default([]),
    validation: jsonb("validation").$type<AttributeValidation>().notNull().default({}),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pim_attributes_merchant_code").on(t.merchantId, t.code)],
);

export const pimFamilies = pgTable(
  "pim_families",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pim_families_merchant_code").on(t.merchantId, t.code)],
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
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    familyId: uuid("family_id").references(() => pimFamilies.id, { onDelete: "restrict" }),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Seller-editable words buyers search with (DW-18); a content field, so edits bump the version. */
    searchDescription: text("search_description").notNull().default(""),
    category: text("category").notNull(),
    fabric: text("fabric").notNull().default(""),
    style: text("style").notNull().default(""),
    occasions: jsonb("occasions").$type<string[]>().notNull().default([]),
    colours: jsonb("colours").$type<string[]>().notNull().default([]),
    currency: text("currency").notNull(),
    /** Retail price per piece, minor units. */
    price: integer("price").notNull(),
    /** Lowest price per piece the merchant accepts, minor units. Defaults to the retail price when null. */
    minPrice: integer("min_price"),
    madeToOrder: boolean("made_to_order").notNull().default(false),
    /** Days to make (made to order) or dispatch (in stock). */
    leadTimeDays: integer("lead_time_days").notNull(),
    active: boolean("active").notNull().default(true),
    attributes: jsonb("attributes").$type<ProductAttributeValues>().notNull().default({ common: {}, locales: {} }),
    completeness: integer("completeness").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_merchant_sku").on(t.merchantId, t.sku),
    index("products_family").on(t.familyId),
    check("products_amounts", sql`${t.price} >= 0 AND (${t.minPrice} IS NULL OR (${t.minPrice} >= 0 AND ${t.minPrice} <= ${t.price}))`),
    check("products_lead_time", sql`${t.leadTimeDays} BETWEEN 0 AND 365`),
    check("products_completeness_range", sql`${t.completeness} BETWEEN 0 AND 100`),
    check("products_version_positive", sql`${t.version} > 0`),
  ],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    size: text("size").notNull(),
    colour: text("colour").notNull(),
    /** Units on hand. Made-to-order products can sell variants with zero stock. */
    stock: integer("stock").notNull().default(0),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    uniqueIndex("product_variants_merchant_sku").on(t.merchantId, t.sku),
    uniqueIndex("product_variants_product_size_colour").on(t.productId, t.size, t.colour),
    check("product_variants_stock", sql`${t.stock} >= 0`),
  ],
);

export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    contentType: text("content_type").notNull(),
    bytes: bytea("bytes").notNull(),
    byteLength: integer("byte_length").notNull(),
    alt: text("alt").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("product_images_product").on(t.productId, t.position)],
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
