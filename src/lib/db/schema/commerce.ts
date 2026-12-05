import { sql } from "drizzle-orm";
import { check, index, integer, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { buyerAccounts } from "./buyers";
import { createdAt, ts, updatedAt } from "./columns";
import { conversations } from "./conversations";
import { customers } from "./crm";
import { merchants } from "./merchant";
import { products, productVariants } from "./pim";

// ---------------------------------------------------------------------------
// Orders. Line items copy the product name, variant and price at the time of
// sale, and point at the immutable product version they were priced from.
// ---------------------------------------------------------------------------

export const orderStatus = pgEnum("order_status", ["cart", "pending_payment", "paid", "refunded", "payment_failed", "expired", "cancelled"]);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    /** Human-readable, per merchant, e.g. ORD-1001. Given when checkout starts, so abandoned carts use no numbers (G8). */
    number: text("number"),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** The chat that owns this cart (G8). */
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    /** Set when a signed-in buyer checks out. */
    buyerAccountId: uuid("buyer_account_id").references(() => buyerAccounts.id, { onDelete: "set null" }),
    /** The /pay/<code> link: 12 base32 characters from a CSPRNG. */
    payCode: text("pay_code"),
    /** The pay link works until then (quote validity, G11). */
    payExpiresAt: ts("pay_expires_at"),
    /** The newest Checkout Session; an older one is expired before a new one is made (G10). */
    stripeCheckoutSessionId: text("stripe_checkout_session_id"),
    /** Counts Checkout Sessions made, for their idempotency keys. */
    checkoutAttempts: integer("checkout_attempts").notNull().default(0),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    /** What the buyer actually paid under Adaptive Pricing. */
    presentmentCurrency: text("presentment_currency"),
    presentmentTotal: integer("presentment_total"),
    /** Country only; no address is stored. */
    shipCountry: text("ship_country"),
    /** oversold, double_payment, payment_failed_attempt. */
    flags: text("flags").array().notNull().default(sql`'{}'::text[]`),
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
    uniqueIndex("orders_merchant_number").on(t.merchantId, t.number).where(sql`${t.number} IS NOT NULL`),
    uniqueIndex("orders_pay_code").on(t.payCode),
    // One open cart per chat.
    uniqueIndex("orders_open_cart").on(t.conversationId).where(sql`${t.status} = 'cart'`),
    index("orders_merchant_customer").on(t.merchantId, t.customerId),
    uniqueIndex("orders_stripe_payment_intent").on(t.stripePaymentIntentId).where(sql`${t.stripePaymentIntentId} IS NOT NULL`),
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
