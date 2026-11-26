CREATE TABLE "designer_estimates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"design_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"design_revision_id" uuid NOT NULL,
	"design_revision" integer NOT NULL,
	"status" text DEFAULT 'unapproved' NOT NULL,
	"source_envelope" jsonb NOT NULL,
	"engine_version" text NOT NULL,
	"quantity_model_version" text NOT NULL,
	"job_input_sha256" text NOT NULL,
	"quantity_payload_sha256" text NOT NULL,
	"calc_ledger_sha256" text NOT NULL,
	"quantities" jsonb NOT NULL,
	"calc_ledger" jsonb NOT NULL,
	"assumptions" jsonb NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designer_estimates_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "designer_estimates_design_revision" UNIQUE("tenant_id","design_id","revision"),
	CONSTRAINT "designer_estimates_idempotency" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "designer_estimates_revision_positive" CHECK ("revision" > 0 AND "design_revision" > 0),
	CONSTRAINT "designer_estimates_status" CHECK ("status" = 'unapproved'),
	CONSTRAINT "designer_estimates_sha256" CHECK ("job_input_sha256" ~ '^[0-9a-f]{64}$' AND "quantity_payload_sha256" ~ '^[0-9a-f]{64}$' AND "calc_ledger_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "designer_estimates_request_hash" CHECK ("request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "designer_estimates" ADD CONSTRAINT "designer_estimates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "designer_estimates" ADD CONSTRAINT "designer_estimates_design_fk" FOREIGN KEY ("tenant_id","design_id") REFERENCES "public"."designs"("tenant_id","id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "designer_estimates" ADD CONSTRAINT "designer_estimates_opportunity_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "designer_estimates" ADD CONSTRAINT "designer_estimates_design_revision_fk" FOREIGN KEY ("tenant_id","design_revision_id") REFERENCES "public"."design_revisions"("tenant_id","id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "designer_estimates" ADD CONSTRAINT "designer_estimates_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX "designer_estimates_opportunity" ON "designer_estimates" USING btree ("tenant_id","opportunity_id","created_at");
--> statement-breakpoint
CREATE FUNCTION apex_guard_designer_estimate_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM design_revisions dr
    JOIN designs d ON d.tenant_id = dr.tenant_id AND d.id = dr.design_id
    WHERE dr.tenant_id = NEW.tenant_id
      AND dr.id = NEW.design_revision_id
      AND dr.design_id = NEW.design_id
      AND dr.revision = NEW.design_revision
      AND d.opportunity_id = NEW.opportunity_id
  ) THEN
    RAISE EXCEPTION 'Designer estimate must pin a revision from its opportunity and design';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER designer_estimates_source_guard BEFORE INSERT ON designer_estimates FOR EACH ROW EXECUTE FUNCTION apex_guard_designer_estimate_source();
--> statement-breakpoint
CREATE FUNCTION apex_reject_designer_estimate_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Designer estimate revisions are immutable evidence';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER designer_estimates_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON designer_estimates FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_designer_estimate_change();
