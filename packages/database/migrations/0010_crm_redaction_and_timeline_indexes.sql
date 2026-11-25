ALTER TABLE "inquiries" ADD COLUMN "redacted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead_activities" ADD COLUMN "redacted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "redacted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "inquiry_lead_timeline" ON "inquiries" USING btree ("tenant_id","lead_id","created_at");--> statement-breakpoint
CREATE INDEX "lead_activity_timeline" ON "lead_activities" USING btree ("tenant_id","lead_id","created_at");--> statement-breakpoint
CREATE INDEX "lead_recent" ON "leads" USING btree ("tenant_id","created_at");--> statement-breakpoint
-- Inquiry submissions and lead activity stay append-only evidence, with one narrow exception:
-- an operator-run personal-data redaction. It may only replace personal fields with the fixed
-- redaction form computed below and stamp redacted_at once; nothing else can change, and DELETE
-- and TRUNCATE stay rejected unconditionally. UPDATE is allowed only (1) for principals that hold
-- apex_crm_redactor with USAGE, i.e. inherited membership (grant it solely to the operator
-- principal that runs the redaction CLI, never to the application/Hyperdrive role). Plain MEMBER
-- is not enough on PostgreSQL 16+: the principal that creates a role is automatically a
-- non-inheriting member with ADMIN OPTION, and that implicit membership must not authorize
-- redaction, and (2) when the transaction has declared the intent with
-- SET LOCAL apex.crm_redaction = 'on', so even a superuser cannot rewrite evidence by accident.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apex_crm_redactor') THEN CREATE ROLE apex_crm_redactor NOLOGIN; END IF; END $$;
--> statement-breakpoint
DROP TRIGGER inquiries_immutable ON inquiries;
--> statement-breakpoint
DROP TRIGGER lead_activities_immutable ON lead_activities;
--> statement-breakpoint
-- Caller fingerprints were unkeyed SHA-256 digests of the client IP, which can be reversed by
-- enumerating IPv4. They only key the rolling one-hour intake limit, so retire them; new rows
-- carry a keyed HMAC (see apps/web/lib/server/crm.ts).
UPDATE inquiries SET fingerprint = 'legacy-unkeyed' WHERE fingerprint ~ '^[0-9a-f]{64}$';
--> statement-breakpoint
CREATE TRIGGER inquiries_immutable BEFORE DELETE OR TRUNCATE ON inquiries FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_crm_evidence_change();
--> statement-breakpoint
CREATE TRIGGER lead_activities_immutable BEFORE DELETE OR TRUNCATE ON lead_activities FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_crm_evidence_change();
--> statement-breakpoint
CREATE FUNCTION apex_redact_crm_snapshot(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN value IS NULL OR jsonb_typeof(value) <> 'object' THEN value
    ELSE value || coalesce((SELECT jsonb_object_agg(k, to_jsonb('[redacted]'::text)) FROM unnest(ARRAY['name','email','phone','details']) AS k WHERE value ? k), '{}'::jsonb)
  END
$$;
--> statement-breakpoint
-- Click identifiers and the referrer can identify a visitor; campaign (utm_*) attribution is kept.
CREATE FUNCTION apex_redact_inquiry_payload(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN value IS NULL OR jsonb_typeof(value) <> 'object' THEN value
    ELSE apex_redact_crm_snapshot(value) || CASE WHEN jsonb_typeof(value->'attribution') = 'object'
      THEN jsonb_build_object('attribution', coalesce((SELECT jsonb_object_agg(a.key, a.value) FROM jsonb_each(value->'attribution') AS a WHERE a.key LIKE 'utm\_%'), '{}'::jsonb))
      ELSE '{}'::jsonb END
  END
$$;
--> statement-breakpoint
CREATE FUNCTION apex_gate_crm_redaction() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT pg_has_role(current_user, 'apex_crm_redactor', 'USAGE')
    OR coalesce(current_setting('apex.crm_redaction', true), '') <> 'on' THEN
    RAISE EXCEPTION 'CRM inquiry submissions and activity are immutable; personal-data redaction requires membership in apex_crm_redactor and SET LOCAL apex.crm_redaction = ''on''';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER inquiries_redaction_gate BEFORE UPDATE ON inquiries FOR EACH STATEMENT EXECUTE FUNCTION apex_gate_crm_redaction();
--> statement-breakpoint
CREATE TRIGGER lead_activities_redaction_gate BEFORE UPDATE ON lead_activities FOR EACH STATEMENT EXECUTE FUNCTION apex_gate_crm_redaction();
--> statement-breakpoint
CREATE FUNCTION apex_guard_inquiry_redaction() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.redacted_at IS NOT NULL THEN
    RAISE EXCEPTION 'CRM inquiry submissions are immutable; this submission was already redacted';
  END IF;
  IF NEW.redacted_at IS NULL OR NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.lead_id <> OLD.lead_id
    OR NEW.created_at <> OLD.created_at OR NEW.payload_hash <> 'redacted' OR NEW.fingerprint <> 'redacted'
    OR NEW.payload IS DISTINCT FROM apex_redact_inquiry_payload(OLD.payload) THEN
    RAISE EXCEPTION 'CRM inquiry submissions are immutable; only the fixed personal-data redaction is allowed';
  END IF;
  NEW.redacted_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER inquiries_redaction_guard BEFORE UPDATE ON inquiries FOR EACH ROW EXECUTE FUNCTION apex_guard_inquiry_redaction();
--> statement-breakpoint
CREATE FUNCTION apex_guard_lead_activity_redaction() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  redacted_summary text := OLD.summary;
BEGIN
  IF OLD.event_type = 'lead.note_added' THEN
    redacted_summary := '[redacted]';
  END IF;
  IF OLD.redacted_at IS NOT NULL THEN
    RAISE EXCEPTION 'CRM activity is immutable; this entry was already redacted';
  END IF;
  -- Staff notes are free text and may contain personal data, so their summary is redacted too.
  IF NEW.redacted_at IS NULL OR NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.lead_id <> OLD.lead_id
    OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.event_type <> OLD.event_type OR NEW.created_at <> OLD.created_at
    OR NEW.summary <> redacted_summary
    OR NEW.before IS DISTINCT FROM apex_redact_crm_snapshot(OLD.before)
    OR NEW.after IS DISTINCT FROM apex_redact_crm_snapshot(OLD.after) THEN
    RAISE EXCEPTION 'CRM activity is immutable; only the fixed personal-data redaction is allowed';
  END IF;
  NEW.redacted_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER lead_activities_redaction_guard BEFORE UPDATE ON lead_activities FOR EACH ROW EXECUTE FUNCTION apex_guard_lead_activity_redaction();
