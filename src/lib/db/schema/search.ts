import { sql } from "drizzle-orm";
import { check, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, updatedAt } from "./columns";
import { merchants } from "./merchant";

/**
 * Words buyers use that the catalogue doesn't (DW-19): "saari" → "saree",
 * "ethnic" → "kurta set". A search for the term also matches what it expands
 * to. Terms are one lower-case word; each expansion is a word or short phrase.
 */
export const searchSynonyms = pgTable(
  "search_synonyms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    expandsTo: text("expands_to").array().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("search_synonyms_merchant_term").on(t.merchantId, t.term),
    check("search_synonyms_term", sql`${t.term} ~ '^[a-z0-9]{2,30}$'`),
    check("search_synonyms_expands_to", sql`cardinality(${t.expandsTo}) BETWEEN 1 AND 8`),
  ],
);

export type SearchSynonym = typeof searchSynonyms.$inferSelect;
