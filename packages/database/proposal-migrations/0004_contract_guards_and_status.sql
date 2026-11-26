ALTER TABLE "proposals" DROP CONSTRAINT "proposal_status";--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposal_status" CHECK ("proposals"."status" in ('draft','internal-review','approved','shared','customer-review','accepted','revision-requested','declined','expired','contracted'));
--> statement-breakpoint
-- ===================================================================================================
-- HAND-WRITTEN: commercial integrity (triggers and functions). drizzle-kit does not generate this
-- block; keep it, in order, when regenerating or renumbering this migration.
-- ===================================================================================================
-- The readiness label recorded on a contract is evidence too: add it to the immutable columns.
CREATE OR REPLACE FUNCTION apex_guard_contract_update() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.contract_number IS DISTINCT FROM OLD.contract_number
     OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id
     OR NEW.proposal_version_id IS DISTINCT FROM OLD.proposal_version_id
     OR NEW.proposal_content_hash IS DISTINCT FROM OLD.proposal_content_hash
     OR NEW.proposal_readiness IS DISTINCT FROM OLD.proposal_readiness
     OR NEW.opportunity_id IS DISTINCT FROM OLD.opportunity_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.total_minor IS DISTINCT FROM OLD.total_minor
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.lock_version <> OLD.lock_version + 1 THEN
    RAISE EXCEPTION 'Accepted contract evidence is immutable; only its lifecycle status may advance, with the lock';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status, NEW.status) IN (('executed', 'completed'), ('executed', 'terminated')) THEN
    RAISE EXCEPTION 'Illegal contract status transition from % to %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- A project created from a contract keeps its customer (and, once linked, its property); it cannot be
-- cancelled while its job is live (the job's own transitions decide that). The property link is read
-- through to_jsonb so this guard needs no column that only a later migration adds: it may be set once
-- (NULL -> value) but never re-pointed or cleared.
CREATE FUNCTION apex_guard_contract_project() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  job_status text;
BEGIN
  SELECT status INTO job_status FROM jobs WHERE tenant_id = OLD.tenant_id AND project_id = OLD.id;
  IF job_status IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'The customer of a project created from a contract cannot be changed';
  END IF;
  IF (to_jsonb(OLD) -> 'property_id') IS NOT NULL AND jsonb_typeof(to_jsonb(OLD) -> 'property_id') <> 'null'
     AND (to_jsonb(NEW) -> 'property_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'property_id') THEN
    RAISE EXCEPTION 'The property of a project created from a contract cannot be changed';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND job_status IN ('contracted', 'in-progress', 'on-hold') THEN
    RAISE EXCEPTION 'A project cannot be cancelled while its job is %; cancel the job instead', job_status;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_contract_guard BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION apex_guard_contract_project();
--> statement-breakpoint
-- An opportunity with a live contract cannot be marked lost or moved to another customer.
CREATE FUNCTION apex_guard_contract_opportunity() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (NEW.stage = 'lost' AND OLD.stage <> 'lost') OR NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    IF EXISTS (
      SELECT 1 FROM contracts c
      WHERE c.tenant_id = OLD.tenant_id AND c.opportunity_id = OLD.id AND c.status IN ('executed', 'completed')
    ) THEN
      RAISE EXCEPTION 'An opportunity with a live contract cannot be marked lost or moved to another customer';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER leads_contract_guard BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION apex_guard_contract_opportunity();
