import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { ts } from "./columns";
import { merchants } from "./merchant";
import { orders } from "./commerce";

export const stripeEventAccount = pgEnum("stripe_event_account", ["shop", "billing"]);
export const stripeEventStatus = pgEnum("stripe_event_status", ["received", "processed", "ignored", "failed"]);

export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  account: stripeEventAccount("account").notNull(),
  objectId: text("object_id").notNull(),
  status: stripeEventStatus("status").notNull().default("received"),
  errorCode: text("error_code"),
  receivedAt: timestamp("received_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  processedAt: ts("processed_at"),
}, (t) => [index("stripe_events_status_received").on(t.status, t.receivedAt)]);

export const usageEventKind = pgEnum("usage_event_kind", ["order_paid", "order_refunded"]);
export const usageEventStatus = pgEnum("usage_event_status", ["pending", "sent", "cancelled", "skipped", "failed"]);

/** Durable billing outbox. DW-11 writes it atomically; DW-12 sends it to Stripe. */
export const usageEvents = pgTable("usage_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  merchantId: uuid("merchant_id").notNull().references(() => merchants.id, { onDelete: "cascade" }),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  kind: usageEventKind("kind").notNull(),
  identifier: text("identifier").notNull().unique(),
  value: integer("value").notNull(),
  status: usageEventStatus("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  sentAt: ts("sent_at"),
  errorCode: text("error_code"),
}, (t) => [
  uniqueIndex("usage_events_order_kind").on(t.orderId, t.kind),
  index("usage_events_pending").on(t.merchantId, t.status, t.occurredAt),
]);

/**
 * The seller's Dealwise plan (DW-12): one row per merchant, copied from the
 * billing account's Stripe customer, subscription and latest invoice. The
 * `*_event_at` columns hold the Stripe event time last applied, so an older
 * event delivered late never overwrites a newer state.
 */
export const billingAccounts = pgTable("billing_accounts", {
  merchantId: uuid("merchant_id").primaryKey().references(() => merchants.id, { onDelete: "cascade" }),
  stripeCustomerId: text("stripe_customer_id").notNull().unique(),
  stripeSubscriptionId: text("stripe_subscription_id"),
  stripeSubscriptionItemId: text("stripe_subscription_item_id"),
  /** Copied from Stripe: incomplete, active, trialing, past_due, canceled… */
  subscriptionStatus: text("subscription_status"),
  priceLookupKey: text("price_lookup_key").notNull(),
  currentPeriodStart: ts("current_period_start"),
  currentPeriodEnd: ts("current_period_end"),
  /**
   * Real time when this period was first seen. With a test clock the period
   * dates are clock time, so "usage this period" counts rows sent since here.
   */
  periodSeenAt: ts("period_seen_at"),
  subscriptionEventAt: ts("subscription_event_at"),
  /** Demo only: the Stripe test clock the customer is attached to. */
  testClockId: text("test_clock_id"),
  lastInvoiceId: text("last_invoice_id"),
  /** The invoice's status, or `payment_failed` after a failed payment. */
  lastInvoiceStatus: text("last_invoice_status"),
  lastInvoiceTotal: integer("last_invoice_total"),
  lastInvoiceCurrency: text("last_invoice_currency"),
  invoiceEventAt: ts("invoice_event_at"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type BillingAccount = typeof billingAccounts.$inferSelect;
