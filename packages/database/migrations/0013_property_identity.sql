CREATE TABLE "properties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"street" text NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"postal_code" text DEFAULT '' NOT NULL,
	"normalized_key" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_by" text,
	CONSTRAINT "properties_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "properties_tenant_id_customer_id_id_unique" UNIQUE("tenant_id","customer_id","id")
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "property_id" uuid;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_tenant_id_customer_id_customers_tenant_id_id_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "property_match" ON "properties" USING btree ("tenant_id","normalized_key");--> statement-breakpoint
CREATE INDEX "property_customer" ON "properties" USING btree ("tenant_id","customer_id");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "lead_property_fk" FOREIGN KEY ("tenant_id","customer_id","property_id") REFERENCES "public"."properties"("tenant_id","customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "lead_property_customer" CHECK ("leads"."property_id" is null or "leads"."customer_id" is not null);--> statement-breakpoint
-- Inquiry payloads may now carry an optional projectAddress, which is personal data: the
-- fixed redaction form (migration 0010) also replaces it. Rows redacted before this change
-- never carried the field, so their stored form is unchanged.
CREATE OR REPLACE FUNCTION apex_redact_crm_snapshot(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN value IS NULL OR jsonb_typeof(value) <> 'object' THEN value
    ELSE value || coalesce((SELECT jsonb_object_agg(k, to_jsonb('[redacted]'::text)) FROM unnest(ARRAY['name','email','phone','details','projectAddress']) AS k WHERE value ? k), '{}'::jsonb)
  END
$$;
