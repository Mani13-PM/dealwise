CREATE TYPE "public"."secret_kind" AS ENUM('stripe_secret_key', 'stripe_webhook_secret', 'whatsapp_access_token', 'whatsapp_app_secret', 'whatsapp_phone_number_id', 'whatsapp_verify_token');--> statement-breakpoint
CREATE TABLE "merchant_secrets" (
	"merchant_id" uuid NOT NULL,
	"kind" "secret_kind" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"iv" "bytea" NOT NULL,
	"auth_tag" "bytea" NOT NULL,
	"last4" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_secrets_merchant_id_kind_pk" PRIMARY KEY("merchant_id","kind"),
	CONSTRAINT "merchant_secrets_sizes" CHECK (octet_length("merchant_secrets"."iv") = 12 AND octet_length("merchant_secrets"."auth_tag") = 16 AND char_length("merchant_secrets"."last4") <= 4)
);
--> statement-breakpoint
ALTER TABLE "merchant_secrets" ADD CONSTRAINT "merchant_secrets_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;