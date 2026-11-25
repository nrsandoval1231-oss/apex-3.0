-- The database enforces the proposal workflow state machine (packages/domain/src/proposal.ts,
-- assertProposalTransition) in addition to the application. Regeneration to a new draft
-- version stays governed by apex_guard_proposal_update. On the same version a status may
-- only stay unchanged (lock-only update) or take a permitted step. "shared" may move directly
-- to a customer response because the customer action records the intermediate
-- "customer-review" receipt and the response in one transaction (a composite of two legal
-- steps). "expired" is terminal for a version; only regeneration leaves it.
CREATE FUNCTION apex_guard_proposal_status_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.current_version = OLD.current_version AND NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status, NEW.status) IN (
       ('draft', 'internal-review'),
       ('internal-review', 'draft'),
       ('internal-review', 'approved'),
       ('approved', 'shared'),
       ('approved', 'expired'),
       ('shared', 'customer-review'),
       ('shared', 'accepted'),
       ('shared', 'revision-requested'),
       ('shared', 'declined'),
       ('shared', 'expired'),
       ('customer-review', 'accepted'),
       ('customer-review', 'revision-requested'),
       ('customer-review', 'declined'),
       ('customer-review', 'expired')
     ) THEN
    RAISE EXCEPTION 'Illegal proposal status transition from % to %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposals_status_transition_guard BEFORE UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION apex_guard_proposal_status_transition();
