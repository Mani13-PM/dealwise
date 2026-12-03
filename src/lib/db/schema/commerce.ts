import { sql } from "drizzle-orm";
import { check, index, integer, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, ts, updatedAt } from "./columns";
import { customers } from "./crm";
import { merchants } from "./merchant";
import { products, productVariants } from "./pim";

// ---------------------------------------------------------------------------
// Orders. Line items copy the product name, variant and price at the time of
// sale, and point at the immutable product version they were priced from.
// ---------------------------------------------------------------------------

export const orderStatus = pgEnum("order_status", ["cart", "pending_payment", "paid", "payment_failed", "expired", "cancelled"]);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    /** Human-readable, per merchant, e.g. ORD-1001. */
    number: text("number").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    status: orderStatus("status").notNull().default("cart"),
    currency: text("currency").notNull(),
    subtotal: integer("subtotal").notNull().default(0),
    discountTotal: integer("discount_total").notNull().default(0),
    total: integer("total").notNull().default(0),
    paidAt: ts("paid_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_merchant_number").on(t.merchantId, t.number),
    index("orders_merchant_customer").on(t.merchantId, t.customerId),
    check("orders_amounts", sql`${t.subtotal} >= 0 AND ${t.discountTotal} >= 0 AND ${t.total} = ${t.subtotal} - ${t.discountTotal}`),
  ],
);

/** Columns shared by order and quote line items. */
export const lineColumns = () => ({
  id: uuid("id").primaryKey().defaultRandom(),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  productVersion: integer("product_version").notNull(),
  variantId: uuid("variant_id").references(() => productVariants.id, { onDelete: "set null" }),
  /** Variant SKU, e.g. LG-102-M-PINK. */
  sku: text("sku").notNull(),
  name: text("name").notNull(),
  size: text("size").notNull(),
  colour: text("colour").notNull(),
  quantity: integer("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  discountBps: integer("discount_bps").notNull().default(0),
  lineTotal: integer("line_total").notNull(),
  position: integer("position").notNull().default(0),
});

export const orderLineItems = pgTable(
  "order_line_items",
  {
    ...lineColumns(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
  },
  (t) => [
    index("order_line_items_order").on(t.orderId),
    check("order_line_items_values", sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0 AND ${t.lineTotal} >= 0 AND ${t.discountBps} BETWEEN 0 AND 9000`),
  ],
);

/** Per-merchant counters for human-readable order and quote numbers. */
export const counters = pgTable(
  "counters",
  {
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    value: integer("value").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.name] })],
);
