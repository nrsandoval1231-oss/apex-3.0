CREATE FUNCTION reject_evidence_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Issued evidence is immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events
FOR EACH STATEMENT EXECUTE FUNCTION reject_evidence_mutation();
--> statement-breakpoint
CREATE TRIGGER proposals_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON proposal_versions
FOR EACH STATEMENT EXECUTE FUNCTION reject_evidence_mutation();
--> statement-breakpoint
CREATE TRIGGER acceptance_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON projects
FOR EACH STATEMENT EXECUTE FUNCTION reject_evidence_mutation();
