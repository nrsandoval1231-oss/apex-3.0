CREATE TABLE "estimate_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"estimate_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"event_type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"payload" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "estimate_events_idempotency" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "estimate_events_type" CHECK ("estimate_events"."event_type" in ('created','edited','repinned','approved','revised')),
	CONSTRAINT "estimate_events_key" CHECK (length(trim("estimate_events"."idempotency_key")) between 1 and 160),
	CONSTRAINT "estimate_events_hash" CHECK ("estimate_events"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "estimate_events_payload" CHECK (jsonb_typeof("estimate_events"."payload") = 'object')
);
--> statement-breakpoint
CREATE TABLE "estimate_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"estimate_id" uuid NOT NULL,
	"line_id" text NOT NULL,
	"position" integer NOT NULL,
	"scope_id" text NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"quantity_code" text,
	"quantity" text,
	"unit" text,
	"price_kind" text,
	"unit_price_cents" bigint,
	"extended_cents" bigint,
	"basis_reference" text,
	CONSTRAINT "estimate_lines_tenant_estimate_line" UNIQUE("tenant_id","estimate_id","line_id"),
	CONSTRAINT "estimate_lines_kind" CHECK ("estimate_lines"."kind" in ('direct','allowance','tax')),
	CONSTRAINT "estimate_lines_money" CHECK (("estimate_lines"."extended_cents" is null or "estimate_lines"."extended_cents" >= 0) and ("estimate_lines"."unit_price_cents" is null or "estimate_lines"."unit_price_cents" >= 0))
);
--> statement-breakpoint
CREATE TABLE "estimates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"estimate_key" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"design_id" uuid,
	"design_revision_id" uuid,
	"design_revision" integer,
	"designer_estimate_id" uuid,
	"content" jsonb NOT NULL,
	"digest" text,
	"totals" jsonb,
	"supersedes_id" uuid,
	"supersedes_digest" text,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text,
	"approver_role" text,
	"approved_at" timestamp with time zone,
	"self_approved" boolean DEFAULT false NOT NULL,
	"quantities_reviewed" boolean,
	"idempotency_key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "estimates_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "estimates_tenant_id_id_digest_unique" UNIQUE("tenant_id","id","digest"),
	CONSTRAINT "estimates_key_revision" UNIQUE("tenant_id","estimate_key","revision"),
	CONSTRAINT "estimates_idempotency" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "estimates_revision_positive" CHECK ("estimates"."revision" > 0 and "estimates"."lock_version" > 0),
	CONSTRAINT "estimates_status" CHECK ("estimates"."status" in ('draft','approved')),
	CONSTRAINT "estimates_content_object" CHECK (jsonb_typeof("estimates"."content") = 'object'),
	CONSTRAINT "estimates_digest_hex" CHECK ("estimates"."digest" is null or "estimates"."digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "estimates_supersedes_digest_hex" CHECK ("estimates"."supersedes_digest" is null or "estimates"."supersedes_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "estimates_request_hash" CHECK ("estimates"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "estimates_design_pin_together" CHECK (("estimates"."design_id" is null) = ("estimates"."design_revision_id" is null) and ("estimates"."design_id" is null) = ("estimates"."designer_estimate_id" is null) and ("estimates"."design_id" is null) = ("estimates"."design_revision" is null)),
	CONSTRAINT "estimates_approval_complete" CHECK (("estimates"."status" = 'draft' and "estimates"."digest" is null and "estimates"."totals" is null and "estimates"."approved_by" is null and "estimates"."approved_at" is null and "estimates"."approver_role" is null and "estimates"."quantities_reviewed" is null and "estimates"."self_approved" = false) or ("estimates"."status" = 'approved' and "estimates"."digest" is not null and "estimates"."totals" is not null and "estimates"."approved_by" is not null and "estimates"."approved_at" is not null and "estimates"."approver_role" in ('admin','manager') and "estimates"."quantities_reviewed" is not null)),
	CONSTRAINT "estimates_supersedes_pair" CHECK (("estimates"."supersedes_id" is null) = ("estimates"."supersedes_digest" is null))
);
--> statement-breakpoint
ALTER TABLE "estimate_events" ADD CONSTRAINT "estimate_events_estimate_fk" FOREIGN KEY ("tenant_id","estimate_id") REFERENCES "public"."estimates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_events" ADD CONSTRAINT "estimate_events_actor_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_estimate_fk" FOREIGN KEY ("tenant_id","estimate_id") REFERENCES "public"."estimates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_opportunity_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_design_fk" FOREIGN KEY ("tenant_id","design_id") REFERENCES "public"."designs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_design_revision_fk" FOREIGN KEY ("tenant_id","design_revision_id") REFERENCES "public"."design_revisions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_designer_estimate_fk" FOREIGN KEY ("tenant_id","designer_estimate_id") REFERENCES "public"."designer_estimates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "public"."estimates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_approved_by_fk" FOREIGN KEY ("tenant_id","approved_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "estimate_events_history" ON "estimate_events" USING btree ("tenant_id","estimate_id","created_at");--> statement-breakpoint
CREATE INDEX "estimate_lines_estimate" ON "estimate_lines" USING btree ("tenant_id","estimate_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "estimates_one_open_draft" ON "estimates" USING btree ("tenant_id","estimate_key") WHERE "estimates"."status" = 'draft';--> statement-breakpoint
CREATE INDEX "estimates_opportunity" ON "estimates" USING btree ("tenant_id","opportunity_id","created_at");--> statement-breakpoint
-- ===== Hand-written guards (keep this block when regenerating the migration) =====
-- Estimates: a draft is edited in place; an approved estimate is immutable evidence and a
-- change is a new revision that supersedes it. Approval enforces separation of duties in
-- the database as well as the application: nobody approves an estimate they created or last
-- edited, except a workspace administrator using the recorded owner exception (self_approved).
CREATE FUNCTION apex_guard_estimate_write() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  prior estimates%ROWTYPE;
  source designer_estimates%ROWTYPE;
  own_work boolean;
  approver_membership text;
  line_direct bigint;
  line_allowance bigint;
  line_tax bigint;
  unresolved bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    RAISE EXCEPTION 'An approved estimate is immutable evidence; create a new revision';
  END IF;
  -- The pinned design revision must be the revision of its Designer quantity source.
  IF NEW.designer_estimate_id IS NOT NULL THEN
    SELECT * INTO source FROM designer_estimates
      WHERE tenant_id = NEW.tenant_id AND id = NEW.designer_estimate_id;
    IF NOT FOUND OR source.design_id <> NEW.design_id
       OR source.design_revision_id <> NEW.design_revision_id
       OR source.design_revision <> NEW.design_revision
       OR source.opportunity_id <> NEW.opportunity_id THEN
      RAISE EXCEPTION 'An estimate must pin the design revision of its Designer quantity source and opportunity';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'An estimate revision starts as a draft';
    END IF;
    IF NEW.supersedes_id IS NOT NULL THEN
      SELECT * INTO prior FROM estimates
        WHERE tenant_id = NEW.tenant_id AND id = NEW.supersedes_id;
      IF NOT FOUND OR prior.status <> 'approved'
         OR prior.digest IS DISTINCT FROM NEW.supersedes_digest
         OR prior.estimate_key <> NEW.estimate_key
         OR prior.opportunity_id <> NEW.opportunity_id
         OR prior.revision + 1 <> NEW.revision THEN
        RAISE EXCEPTION 'An estimate revision must supersede the preceding approved revision of the same estimate';
      END IF;
    ELSIF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'Only the first estimate revision may have no superseded revision';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.id <> OLD.id OR NEW.opportunity_id <> OLD.opportunity_id
     OR NEW.estimate_key <> OLD.estimate_key OR NEW.revision <> OLD.revision
     OR NEW.design_id IS DISTINCT FROM OLD.design_id
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
     OR NEW.supersedes_digest IS DISTINCT FROM OLD.supersedes_digest
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at
     OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.request_hash <> OLD.request_hash THEN
    RAISE EXCEPTION 'An estimate revision keeps its identity, design and lineage; only a draft may re-pin to a newer revision of the same design';
  END IF;
  IF NEW.lock_version <> OLD.lock_version + 1 THEN
    RAISE EXCEPTION 'Estimate updates must advance the lock version by one';
  END IF;
  IF NEW.status = 'draft' THEN
    RETURN NEW;
  END IF;
  -- draft -> approved
  own_work := NEW.approved_by IN (OLD.created_by, OLD.updated_by);
  SELECT role INTO approver_membership FROM memberships
    WHERE tenant_id = NEW.tenant_id AND user_id = NEW.approved_by;
  IF approver_membership IS DISTINCT FROM NEW.approver_role THEN
    RAISE EXCEPTION 'The recorded approver role must match the approver''s membership';
  END IF;
  IF NEW.self_approved AND NOT own_work THEN
    RAISE EXCEPTION 'self_approved applies only to approving your own estimate';
  END IF;
  IF own_work AND NOT (NEW.self_approved AND approver_membership = 'admin') THEN
    RAISE EXCEPTION 'An estimate cannot be approved by the person who prepared it';
  END IF;
  SELECT coalesce(sum(extended_cents) FILTER (WHERE kind = 'direct'), 0),
         coalesce(sum(extended_cents) FILTER (WHERE kind = 'allowance'), 0),
         coalesce(sum(extended_cents) FILTER (WHERE kind = 'tax'), 0),
         count(*) FILTER (WHERE extended_cents IS NULL)
    INTO line_direct, line_allowance, line_tax, unresolved
    FROM estimate_lines WHERE tenant_id = NEW.tenant_id AND estimate_id = NEW.id;
  IF unresolved > 0
     OR line_direct <> (NEW.totals->>'directCents')::bigint
     OR line_allowance <> (NEW.totals->>'allowanceCents')::bigint
     OR line_tax <> (NEW.totals->>'taxCents')::bigint THEN
    RAISE EXCEPTION 'Approved totals must equal the sum of the resolved estimate lines';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER estimates_write_guard BEFORE INSERT OR UPDATE ON estimates FOR EACH ROW EXECUTE FUNCTION apex_guard_estimate_write();
--> statement-breakpoint
CREATE FUNCTION apex_reject_estimate_evidence_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Estimates and their events are retained evidence and cannot be deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER estimates_no_delete BEFORE DELETE OR TRUNCATE ON estimates FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_estimate_evidence_change();
--> statement-breakpoint
CREATE TRIGGER estimate_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON estimate_events FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_estimate_evidence_change();
--> statement-breakpoint
CREATE FUNCTION apex_guard_estimate_line_write() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  parent_status text;
  parent_id uuid;
  parent_tenant uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    parent_id := OLD.estimate_id; parent_tenant := OLD.tenant_id;
  ELSE
    parent_id := NEW.estimate_id; parent_tenant := NEW.tenant_id;
  END IF;
  SELECT status INTO parent_status FROM estimates WHERE tenant_id = parent_tenant AND id = parent_id;
  IF parent_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Lines of an approved estimate are immutable evidence';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER estimate_lines_write_guard BEFORE INSERT OR UPDATE OR DELETE ON estimate_lines FOR EACH ROW EXECUTE FUNCTION apex_guard_estimate_line_write();
--> statement-breakpoint
CREATE FUNCTION apex_reject_estimate_line_truncate() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Estimate lines cannot be truncated';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER estimate_lines_no_truncate BEFORE TRUNCATE ON estimate_lines FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_estimate_line_truncate();
