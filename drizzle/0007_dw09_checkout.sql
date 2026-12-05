DROP INDEX "orders_merchant_number";--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "buyer_account_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pay_code" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pay_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stripe_checkout_session_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "checkout_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stripe_payment_intent_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "presentment_currency" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "presentment_total" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ship_country" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "flags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_buyer_account_id_buyer_accounts_id_fk" FOREIGN KEY ("buyer_account_id") REFERENCES "public"."buyer_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_pay_code" ON "orders" USING btree ("pay_code");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_open_cart" ON "orders" USING btree ("conversation_id") WHERE "orders"."status" = 'cart';--> statement-breakpoint
CREATE UNIQUE INDEX "orders_merchant_number" ON "orders" USING btree ("merchant_id","number") WHERE "orders"."number" IS NOT NULL;