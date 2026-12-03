import { boolean, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, updatedAt } from "./columns";
import { merchants } from "./merchant";

// ---------------------------------------------------------------------------
// CRM-lite: one row per buyer, matched only on a verified email or phone.
// ---------------------------------------------------------------------------

export const customerType = pgEnum("customer_type", ["new", "repeat", "wholesale"]);

export interface CustomerPreferences {
  sizes?: string[];
  colours?: string[];
  styles?: string[];
  occasions?: string[];
}

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    /** Lower-cased and trimmed. */
    email: text("email"),
    /** E.164, e.g. +12015550143. */
    phone: text("phone"),
    /** ISO 3166-1 alpha-2. */
    country: text("country"),
    type: customerType("type").notNull().default("new"),
    preferences: jsonb("preferences").$type<CustomerPreferences>().notNull().default({}),
    notes: text("notes").notNull().default(""),
    /** True for seeded demo buyers. */
    fictional: boolean("fictional").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("customers_merchant_email").on(t.merchantId, t.email), uniqueIndex("customers_merchant_phone").on(t.merchantId, t.phone)],
);
