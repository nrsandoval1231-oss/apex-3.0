CREATE TABLE "design_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"design_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"source_reference" text NOT NULL,
	"measurements" jsonb,
	"measurements_verified" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_revisions_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "design_revisions_tenant_id_design_id_revision_unique" UNIQUE("tenant_id","design_id","revision"),
	CONSTRAINT "design_title_length" CHECK (length(trim("design_revisions"."title")) BETWEEN 1 AND 160),
	CONSTRAINT "design_description_length" CHECK (length(trim("design_revisions"."description")) BETWEEN 1 AND 10000),
	CONSTRAINT "design_source_length" CHECK (length(trim("design_revisions"."source_reference")) BETWEEN 1 AND 2000),
	CONSTRAINT "design_revision_positive" CHECK ("design_revisions"."revision" > 0),
	CONSTRAINT "design_measurements_unverified" CHECK (not "design_revisions"."measurements_verified")
);
--> statement-breakpoint
CREATE TABLE "designs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designs_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "design_version_positive" CHECK ("designs"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "design_revisions" ADD CONSTRAINT "design_revisions_tenant_id_design_id_designs_tenant_id_id_fk" FOREIGN KEY ("tenant_id","design_id") REFERENCES "public"."designs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_revisions" ADD CONSTRAINT "design_revisions_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_tenant_id_opportunity_id_leads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_revisions_history" ON "design_revisions" USING btree ("tenant_id","design_id","revision");--> statement-breakpoint
CREATE INDEX "designs_opportunity" ON "designs" USING btree ("tenant_id","opportunity_id");
--> statement-breakpoint
CREATE FUNCTION apex_reject_design_evidence_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Design records and revisions are immutable evidence';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_revisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON design_revisions FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_design_evidence_change();
--> statement-breakpoint
CREATE TRIGGER designs_immutable BEFORE DELETE OR TRUNCATE ON designs FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_design_evidence_change();
--> statement-breakpoint
CREATE FUNCTION apex_guard_design_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.opportunity_id <> OLD.opportunity_id
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Design identity and provenance are immutable; versions advance one at a time';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER designs_update_guard BEFORE UPDATE ON designs FOR EACH ROW EXECUTE FUNCTION apex_guard_design_update();
