-- Claim receipts are idempotency/replay evidence and stay append-only, with one narrow
-- exception: a retention purge. A signed claim request is accepted only within five minutes of
-- its timestamp, so a receipt older than that window plus clock skew can never be replayed.
-- DELETE is therefore allowed only (1) for principals that hold apex_automation_receipt_purger with
-- USAGE, i.e. inherited membership (grant it solely to the operator principal that runs the purge
-- CLI, never to the application/Hyperdrive role). Plain MEMBER is not enough on PostgreSQL 16+:
-- the principal that creates a role is automatically a non-inheriting member with ADMIN OPTION,
-- and that implicit membership must not authorize deletes, (2) for receipts at least one day old,
-- and (3) never while the receipt's job still holds a current lease. UPDATE and TRUNCATE stay rejected unconditionally.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apex_automation_receipt_purger') THEN CREATE ROLE apex_automation_receipt_purger NOLOGIN; END IF; END $$;
--> statement-breakpoint
DROP TRIGGER automation_claims_immutable ON automation_claim_receipts;
--> statement-breakpoint
CREATE TRIGGER automation_claims_immutable BEFORE UPDATE OR TRUNCATE ON automation_claim_receipts FOR EACH STATEMENT EXECUTE FUNCTION prevent_automation_event_mutation();
--> statement-breakpoint
CREATE FUNCTION apex_gate_automation_receipt_purge() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT pg_has_role(current_user, 'apex_automation_receipt_purger', 'USAGE') THEN
    RAISE EXCEPTION 'automation job events and claim receipts are immutable append-only evidence; purging expired claim receipts requires membership in apex_automation_receipt_purger';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER automation_claims_purge_gate BEFORE DELETE ON automation_claim_receipts FOR EACH STATEMENT EXECUTE FUNCTION apex_gate_automation_receipt_purge();
--> statement-breakpoint
CREATE FUNCTION apex_guard_automation_receipt_purge() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.created_at > now() - interval '1 day' THEN
    RAISE EXCEPTION 'automation claim receipts are immutable evidence until they are at least one day old';
  END IF;
  IF OLD.job_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM automation_jobs j
    WHERE j.tenant_id = OLD.tenant_id AND j.id = OLD.job_id
      AND j.status = 'running' AND j.lease_expires_at > now()
  ) THEN
    RAISE EXCEPTION 'automation claim receipts are immutable evidence while their job lease is current';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER automation_claims_purge_guard BEFORE DELETE ON automation_claim_receipts FOR EACH ROW EXECUTE FUNCTION apex_guard_automation_receipt_purge();
