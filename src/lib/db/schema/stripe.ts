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
