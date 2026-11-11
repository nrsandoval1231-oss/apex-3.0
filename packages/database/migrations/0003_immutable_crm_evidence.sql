CREATE FUNCTION apex_reject_crm_evidence_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CRM inquiry submissions and activity are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inquiries_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON inquiries
FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_crm_evidence_change();
--> statement-breakpoint
CREATE TRIGGER lead_activities_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON lead_activities
FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_crm_evidence_change();
--> statement-breakpoint
CREATE INDEX inquiry_rate_window ON inquiries (tenant_id, created_at, fingerprint);
