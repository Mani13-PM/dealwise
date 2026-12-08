import { bigint, boolean, index, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, ts, updatedAt } from "./columns";
import { customers } from "./crm";
import { merchants } from "./merchant";

// ---------------------------------------------------------------------------
// Conversations, messages and leads. One conversation per channel thread
// (a storefront visitor or a WhatsApp number), with one lead.
// ---------------------------------------------------------------------------

export const channel = pgEnum("channel", ["web", "whatsapp"]);
/** Who is answering: the assistant, the seller (after taking over), or nobody (closed). */
export const conversationStatus = pgEnum("conversation_status", ["assistant", "seller", "closed"]);
export const messageRole = pgEnum("message_role", ["buyer", "assistant", "seller", "system"]);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    channel: channel("channel").notNull(),
    /** Storefront visitor id or WhatsApp number (E.164). */
    externalId: text("external_id").notNull(),
    /** Set only from a verified identity. */
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    status: conversationStatus("status").notNull().default("assistant"),
    lastMessageAt: ts("last_message_at"),
    /** When the buyer last wrote; DW-13 uses it for WhatsApp's 24-hour window (G19). */
    lastBuyerMessageAt: ts("last_buyer_message_at"),
    /** The newest message seq the seller has seen; buyer messages after it are unread (DW-14). */
    sellerReadSeq: bigint("seller_read_seq", { mode: "number" }).notNull().default(0),
    /** The seller's test chat on the assistant setup page (DW-17, G21): tools check the rules but save nothing. */
    isTest: boolean("is_test").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("conversations_thread").on(t.merchantId, t.channel, t.externalId), index("conversations_customer").on(t.merchantId, t.customerId)],
);

/** Product cards and other structured content shown with a message. */
export type MessageCard = { type: "product"; sku: string; /** Why it fits the request (DW-19), checked by smartSearch. */ reason?: string } | { type: "cart"; orderId: string } | { type: "quote"; quoteId: string } | { type: "payment"; url: string };

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Strictly increasing insert order; timestamps can tie. */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    text: text("text").notNull(),
    cards: jsonb("cards").$type<MessageCard[]>().notNull().default([]),
    /** The channel's own message id (e.g. a WhatsApp wamid), for skipping redeliveries. */
    channelMessageId: text("channel_message_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_conversation_seq").on(t.conversationId, t.seq),
    // NULLs are distinct in Postgres, so only messages with a channel id are de-duplicated.
    uniqueIndex("messages_channel_message").on(t.merchantId, t.channelMessageId),
  ],
);

/** Cached translations of messages for the seller (DW-14). */
export const messageTranslations = pgTable(
  "message_translations",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    /** Target language, e.g. "en". */
    lang: text("lang").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.lang] })],
);

export const leadIntent = pgEnum("lead_intent", ["unknown", "product_enquiry", "price_enquiry", "custom_order", "bulk_order", "support"]);
export const leadStage = pgEnum("lead_stage", ["new", "qualifying", "qualified", "quoted", "won", "lost"]);

export interface LeadDetails {
  occasion?: string;
  style?: string;
  colours?: string[];
  sizes?: string[];
  /** Per-piece budget in minor units of the shop currency. */
  budgetMinor?: number;
  quantity?: number;
  /** YYYY-MM-DD. */
  neededBy?: string;
  /** ISO 3166-1 alpha-2. */
  destinationCountry?: string;
  customisation?: string;
  notes?: string;
}

export const leads = pgTable("leads", {
  id: uuid("id").primaryKey().defaultRandom(),
  merchantId: uuid("merchant_id")
    .notNull()
    .references(() => merchants.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .notNull()
    .unique()
    .references(() => conversations.id, { onDelete: "cascade" }),
  intent: leadIntent("intent").notNull().default("unknown"),
  stage: leadStage("stage").notNull().default("new"),
  details: jsonb("details").$type<LeadDetails>().notNull().default({}),
  qualifiedAt: ts("qualified_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
