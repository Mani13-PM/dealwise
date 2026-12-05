import { boolean, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, ts, updatedAt } from "./columns";
import { customers } from "./crm";
import { merchants } from "./merchant";

// ---------------------------------------------------------------------------
// Buyer accounts (DW-20): email and password sign-in on the shop website.
// Each account owns exactly one customer record; a signed-in buyer is the
// only website visitor whose chat is linked to customer history.
// ---------------------------------------------------------------------------

export const buyerAccounts = pgTable(
  "buyer_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    /** Lower-cased and trimmed. */
    email: text("email").notNull(),
    /** scrypt$N$r$p$salt$hash, salt and hash base64. */
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull().default(""),
    /** Always set. On sign-up with an existing customer's email this is a new, empty customer (G2). */
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    /** Carried in the cookie; bumping it signs the account out everywhere. */
    sessionVersion: integer("session_version").notNull().default(1),
    /** True for seeded demo buyers. */
    fictional: boolean("fictional").notNull().default(false),
    lastSignInAt: ts("last_sign_in_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("buyer_accounts_merchant_email").on(t.merchantId, t.email), uniqueIndex("buyer_accounts_customer").on(t.customerId)],
);
