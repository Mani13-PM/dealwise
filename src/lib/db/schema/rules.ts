import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, uuid } from "drizzle-orm/pg-core";
import { updatedAt } from "./columns";
import { merchants } from "./merchant";

/** One sales policy per merchant (PRD section 6). Defaults are the PRD defaults. */
export const salesPolicies = pgTable(
  "sales_policies",
  {
    merchantId: uuid("merchant_id")
      .primaryKey()
      .references(() => merchants.id, { onDelete: "cascade" }),
    /** Largest discount the assistant may apply on its own, in basis points (500 = 5%). */
    maxAutoDiscountBps: integer("max_auto_discount_bps").notNull().default(500),
    /** Largest discount the seller may approve, in basis points. */
    maxApprovalDiscountBps: integer("max_approval_discount_bps").notNull().default(3000),
    /** Bulk pricing starts at this many pieces. */
    minBulkQty: integer("min_bulk_qty").notNull().default(10),
    customOrdersNeedApproval: boolean("custom_orders_need_approval").notNull().default(true),
    specialPriceNeedsApproval: boolean("special_price_needs_approval").notNull().default(true),
    repeatBuyerDraftOnly: boolean("repeat_buyer_draft_only").notNull().default(true),
    quoteValidityDays: integer("quote_validity_days").notNull().default(7),
    /** Door-to-door shipping days, added to a product's lead time for delivery estimates. */
    transitDays: integer("transit_days").notNull().default(7),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("sales_policies_discounts", sql`0 <= ${t.maxAutoDiscountBps} AND ${t.maxAutoDiscountBps} <= ${t.maxApprovalDiscountBps} AND ${t.maxApprovalDiscountBps} <= 9000`),
    check("sales_policies_bulk", sql`${t.minBulkQty} BETWEEN 2 AND 10000`),
    check("sales_policies_days", sql`${t.quoteValidityDays} BETWEEN 1 AND 90 AND ${t.transitDays} BETWEEN 0 AND 60`),
  ],
);
