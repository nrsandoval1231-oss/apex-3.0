-- Separation of duties for marketing approvals: the person who wrote a revision cannot
-- approve that exact revision. Rejection (sending work back) stays open to any reviewer.
-- The application enforces the same rule; this trigger keeps it true for every writer.
-- Approvals recorded before this migration are left as they are.
CREATE FUNCTION apex_guard_marketing_approval_author() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.decision = 'approved' AND EXISTS (
    SELECT 1 FROM marketing_revisions r
    WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.revision_id AND r.created_by = NEW.actor_id
  ) THEN
    RAISE EXCEPTION 'A marketing revision cannot be approved by its own author';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER marketing_approvals_author_guard BEFORE INSERT ON marketing_approvals FOR EACH ROW EXECUTE FUNCTION apex_guard_marketing_approval_author();
