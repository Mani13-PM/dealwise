CREATE TYPE "public"."pim_attribute_type" AS ENUM('text', 'textarea', 'integer', 'decimal', 'boolean', 'select', 'multiselect', 'measurement', 'price');--> statement-breakpoint
CREATE TABLE "exporters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"address_lines" text DEFAULT '' NOT NULL,
	"country" text NOT NULL,
	"base_currency" text DEFAULT 'EUR' NOT NULL,
	"default_incoterm" text DEFAULT 'FOB' NOT NULL,
	"port_of_loading" text NOT NULL,
	"standard_sample_qty" integer DEFAULT 5 NOT NULL,
	"default_locale" text DEFAULT 'en' NOT NULL,
	"stripe_platform_customer_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exporters_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "pim_attributes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exporter_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"type" "pim_attribute_type" NOT NULL,
	"localizable" boolean DEFAULT false NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"validation" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pim_families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exporter_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pim_family_attributes" (
	"family_id" uuid NOT NULL,
	"attribute_id" uuid NOT NULL,
	"group_code" text DEFAULT 'general' NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pim_family_attributes_family_id_attribute_id_pk" PRIMARY KEY("family_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "price_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"min_qty" integer NOT NULL,
	"unit_price" integer NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "price_tiers_values" CHECK ("price_tiers"."min_qty" > 0 AND "price_tiers"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pricing_settings" (
	"exporter_id" uuid PRIMARY KEY NOT NULL,
	"currency" text NOT NULL,
	"print_setup_per_colour" integer NOT NULL,
	"print_per_unit_per_colour" integer NOT NULL,
	"sample_print_setup" integer NOT NULL,
	"fob_charge_per_unit" integer NOT NULL,
	"fob_min_charge" integer NOT NULL,
	"courier_by_region" jsonb NOT NULL,
	"quote_validity_days" integer NOT NULL,
	"sample_pack_price" integer NOT NULL,
	"discount_auto_max_bps" integer DEFAULT 500 NOT NULL,
	"discount_approval_max_bps" integer DEFAULT 1200 NOT NULL,
	"discount_allow_samples" boolean DEFAULT false NOT NULL,
	"auto_send_in_band" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_settings_amounts_non_negative" CHECK ("pricing_settings"."print_setup_per_colour" >= 0 AND "pricing_settings"."print_per_unit_per_colour" >= 0 AND "pricing_settings"."sample_print_setup" >= 0 AND "pricing_settings"."fob_charge_per_unit" >= 0 AND "pricing_settings"."fob_min_charge" >= 0 AND "pricing_settings"."sample_pack_price" >= 0),
	CONSTRAINT "pricing_settings_discount_order" CHECK (0 <= "pricing_settings"."discount_auto_max_bps" AND "pricing_settings"."discount_auto_max_bps" <= "pricing_settings"."discount_approval_max_bps" AND "pricing_settings"."discount_approval_max_bps" <= 5000)
);
--> statement-breakpoint
CREATE TABLE "product_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"actor" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exporter_id" uuid NOT NULL,
	"family_id" uuid,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"material" text DEFAULT '' NOT NULL,
	"dimensions" text DEFAULT '' NOT NULL,
	"gsm" integer,
	"moq" integer NOT NULL,
	"lead_time_days" integer NOT NULL,
	"currency" text NOT NULL,
	"sample_unit_price" integer NOT NULL,
	"floor_unit_price" integer,
	"active" boolean DEFAULT true NOT NULL,
	"attributes" jsonb DEFAULT '{"common":{},"locales":{}}'::jsonb NOT NULL,
	"completeness" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_moq_positive" CHECK ("products"."moq" > 0),
	CONSTRAINT "products_amounts_non_negative" CHECK ("products"."sample_unit_price" >= 0 AND ("products"."floor_unit_price" IS NULL OR "products"."floor_unit_price" >= 0)),
	CONSTRAINT "products_completeness_range" CHECK ("products"."completeness" BETWEEN 0 AND 100),
	CONSTRAINT "products_version_positive" CHECK ("products"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "pim_attributes" ADD CONSTRAINT "pim_attributes_exporter_id_exporters_id_fk" FOREIGN KEY ("exporter_id") REFERENCES "public"."exporters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pim_families" ADD CONSTRAINT "pim_families_exporter_id_exporters_id_fk" FOREIGN KEY ("exporter_id") REFERENCES "public"."exporters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pim_family_attributes" ADD CONSTRAINT "pim_family_attributes_family_id_pim_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."pim_families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pim_family_attributes" ADD CONSTRAINT "pim_family_attributes_attribute_id_pim_attributes_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."pim_attributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_tiers" ADD CONSTRAINT "price_tiers_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_exporter_id_exporters_id_fk" FOREIGN KEY ("exporter_id") REFERENCES "public"."exporters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_versions" ADD CONSTRAINT "product_versions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_exporter_id_exporters_id_fk" FOREIGN KEY ("exporter_id") REFERENCES "public"."exporters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_family_id_pim_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."pim_families"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pim_attributes_exporter_code" ON "pim_attributes" USING btree ("exporter_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "pim_families_exporter_code" ON "pim_families" USING btree ("exporter_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "price_tiers_product_min_qty" ON "price_tiers" USING btree ("product_id","min_qty");--> statement-breakpoint
CREATE UNIQUE INDEX "product_versions_product_version" ON "product_versions" USING btree ("product_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "products_exporter_sku" ON "products" USING btree ("exporter_id","sku");--> statement-breakpoint
CREATE INDEX "products_family" ON "products" USING btree ("family_id");