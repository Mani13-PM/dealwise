CREATE TABLE "search_synonyms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"term" text NOT NULL,
	"expands_to" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_synonyms_term" CHECK ("search_synonyms"."term" ~ '^[a-z0-9]{2,30}$'),
	CONSTRAINT "search_synonyms_expands_to" CHECK (cardinality("search_synonyms"."expands_to") BETWEEN 1 AND 8)
);
--> statement-breakpoint
ALTER TABLE "search_synonyms" ADD CONSTRAINT "search_synonyms_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "search_synonyms_merchant_term" ON "search_synonyms" USING btree ("merchant_id","term");