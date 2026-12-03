import { boolean, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, updatedAt } from "./columns";

/** A seller using Dealwise. Every business row belongs to one merchant. */
export const merchants = pgTable("merchants", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull().default(""),
  country: text("country").notNull(),
  baseCurrency: text("base_currency").notNull().default("USD"),
  defaultLocale: text("default_locale").notNull().default("en"),
  contactEmail: text("contact_email").notNull().default(""),
  /** ISO 3166-1 alpha-2 codes the merchant ships to. */
  countriesServed: jsonb("countries_served").$type<string[]>().notNull().default([]),
  shippingPolicy: text("shipping_policy").notNull().default(""),
  returnsPolicy: text("returns_policy").notNull().default(""),
  /** Demo merchants are fictional and labelled as such on every public page. */
  fictional: boolean("fictional").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
