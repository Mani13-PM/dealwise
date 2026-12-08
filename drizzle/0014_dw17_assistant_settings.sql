CREATE TYPE "public"."assistant_tone" AS ENUM('warm', 'formal', 'playful');--> statement-breakpoint
CREATE TABLE "assistant_settings" (
	"merchant_id" uuid PRIMARY KEY NOT NULL,
	"tone" "assistant_tone" DEFAULT 'warm' NOT NULL,
	"first_message" text DEFAULT '' NOT NULL,
	"shop_notes" text DEFAULT '' NOT NULL,
	"seller_instructions" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_settings_lengths" CHECK (char_length("assistant_settings"."first_message") <= 300 AND char_length("assistant_settings"."shop_notes") <= 2000 AND char_length("assistant_settings"."seller_instructions") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;