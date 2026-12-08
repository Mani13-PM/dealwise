import { sql } from "drizzle-orm";
import { check, pgEnum, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { bytea, updatedAt } from "./columns";
import { merchants } from "./merchant";

// ---------------------------------------------------------------------------
// Seller keys (DW-15): the seller's own Stripe and WhatsApp keys, encrypted
// with AES-256-GCM under SETTINGS_ENCRYPTION_KEY. The merchant and kind are
// the additional data, so a row copied to another shop or kind won't decrypt.
// Only the last four characters are kept in the clear, for the masked view.
// ---------------------------------------------------------------------------

export const secretKind = pgEnum("secret_kind", [
  "stripe_secret_key",
  "stripe_webhook_secret",
  "whatsapp_access_token",
  "whatsapp_app_secret",
  "whatsapp_phone_number_id",
  "whatsapp_verify_token",
]);

export const merchantSecrets = pgTable(
  "merchant_secrets",
  {
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    kind: secretKind("kind").notNull(),
    ciphertext: bytea("ciphertext").notNull(),
    iv: bytea("iv").notNull(),
    authTag: bytea("auth_tag").notNull(),
    last4: text("last4").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.merchantId, t.kind] }),
    check("merchant_secrets_sizes", sql`octet_length(${t.iv}) = 12 AND octet_length(${t.authTag}) = 16 AND char_length(${t.last4}) <= 4`),
  ],
);
