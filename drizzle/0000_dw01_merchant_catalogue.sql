CREATE TYPE "public"."pim_attribute_type" AS ENUM('text', 'textarea', 'integer', 'decimal', 'boolean', 'select', 'multiselect', 'measurement', 'price');--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"country" text NOT NULL,
	"base_currency" text DEFAULT 'USD' NOT NULL,
	"default_locale" text DEFAULT 'en' NOT NULL,
	"contact_email" text DEFAULT '' NOT NULL,
	"countries_served" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"shipping_policy" text DEFAULT '' NOT NULL,
	"returns_policy" text DEFAULT '' NOT NULL,
	"fictional" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchants_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "pim_attributes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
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
	"merchant_id" uuid NOT NULL,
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
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"size" text NOT NULL,
	"colour" text NOT NULL,
	"stock" integer DEFAULT 0 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "product_variants_stock" CHECK ("product_variants"."stock" >= 0)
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
	"merchant_id" uuid NOT NULL,
	"family_id" uuid,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text NOT NULL,
	"fabric" text DEFAULT '' NOT NULL,
	"style" text DEFAULT '' NOT NULL,
	"occasions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"colours" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"currency" text NOT NULL,
	"price" integer NOT NULL,
	"min_price" integer,
	"made_to_order" boolean DEFAULT false NOT NULL,
	"lead_time_days" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"attributes" jsonb DEFAULT '{"common":{},"locales":{}}'::jsonb NOT NULL,
	"completeness" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_amounts" CHECK ("products"."price" >= 0 AND ("products"."min_price" IS NULL OR ("products"."min_price" >= 0 AND "products"."min_price" <= "products"."price"))),
	CONSTRAINT "products_lead_time" CHECK ("products"."lead_time_days" BETWEEN 0 AND 365),
	CONSTRAINT "products_completeness_range" CHECK ("products"."completeness" BETWEEN 0 AND 100),
	CONSTRAINT "products_version_positive" CHECK ("products"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "pim_attributes" ADD CONSTRAINT "pim_attributes_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pim_families" ADD CONSTRAINT "pim_families_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pim_family_attributes" ADD CONSTRAINT "pim_family_attributes_family_id_pim_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."pim_families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pim_family_attributes" ADD CONSTRAINT "pim_family_attributes_attribute_id_pim_attributes_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."pim_attributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_versions" ADD CONSTRAINT "product_versions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_family_id_pim_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."pim_families"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pim_attributes_merchant_code" ON "pim_attributes" USING btree ("merchant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "pim_families_merchant_code" ON "pim_families" USING btree ("merchant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_merchant_sku" ON "product_variants" USING btree ("merchant_id","sku");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_product_size_colour" ON "product_variants" USING btree ("product_id","size","colour");--> statement-breakpoint
CREATE UNIQUE INDEX "product_versions_product_version" ON "product_versions" USING btree ("product_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "products_merchant_sku" ON "products" USING btree ("merchant_id","sku");--> statement-breakpoint
CREATE INDEX "products_family" ON "products" USING btree ("family_id");