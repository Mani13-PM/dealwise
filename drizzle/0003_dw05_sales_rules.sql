CREATE TABLE "sales_policies" (
	"merchant_id" uuid PRIMARY KEY NOT NULL,
	"max_auto_discount_bps" integer DEFAULT 500 NOT NULL,
	"max_approval_discount_bps" integer DEFAULT 3000 NOT NULL,
	"min_bulk_qty" integer DEFAULT 10 NOT NULL,
	"custom_orders_need_approval" boolean DEFAULT true NOT NULL,
	"special_price_needs_approval" boolean DEFAULT true NOT NULL,
	"repeat_buyer_draft_only" boolean DEFAULT true NOT NULL,
	"quote_validity_days" integer DEFAULT 7 NOT NULL,
	"transit_days" integer DEFAULT 7 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_policies_discounts" CHECK (0 <= "sales_policies"."max_auto_discount_bps" AND "sales_policies"."max_auto_discount_bps" <= "sales_policies"."max_approval_discount_bps" AND "sales_policies"."max_approval_discount_bps" <= 9000),
	CONSTRAINT "sales_policies_bulk" CHECK ("sales_policies"."min_bulk_qty" BETWEEN 2 AND 10000),
	CONSTRAINT "sales_policies_days" CHECK ("sales_policies"."quote_validity_days" BETWEEN 1 AND 90 AND "sales_policies"."transit_days" BETWEEN 0 AND 60)
);
--> statement-breakpoint
ALTER TABLE "sales_policies" ADD CONSTRAINT "sales_policies_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;