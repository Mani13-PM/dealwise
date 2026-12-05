CREATE TYPE "public"."stripe_event_account" AS ENUM('shop', 'billing');--> statement-breakpoint
CREATE TYPE "public"."stripe_event_status" AS ENUM('received', 'processed', 'ignored', 'failed');--> statement-breakpoint
CREATE TYPE "public"."usage_event_kind" AS ENUM('order_paid', 'order_refunded');--> statement-breakpoint
CREATE TYPE "public"."usage_event_status" AS ENUM('pending', 'sent', 'cancelled', 'skipped', 'failed');--> statement-breakpoint
ALTER TYPE "public"."order_status" ADD VALUE 'refunded' BEFORE 'payment_failed';--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"account" "stripe_event_account" NOT NULL,
	"object_id" text NOT NULL,
	"status" "stripe_event_status" DEFAULT 'received' NOT NULL,
	"error_code" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" "usage_event_kind" NOT NULL,
	"identifier" text NOT NULL,
	"value" integer NOT NULL,
	"status" "usage_event_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"error_code" text,
	CONSTRAINT "usage_events_identifier_unique" UNIQUE("identifier")
);
--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stripe_events_status_received" ON "stripe_events" USING btree ("status","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_events_order_kind" ON "usage_events" USING btree ("order_id","kind");--> statement-breakpoint
CREATE INDEX "usage_events_pending" ON "usage_events" USING btree ("merchant_id","status","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_stripe_payment_intent" ON "orders" USING btree ("stripe_payment_intent_id") WHERE "orders"."stripe_payment_intent_id" IS NOT NULL;
