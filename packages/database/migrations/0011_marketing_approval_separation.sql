ALTER TABLE "marketing_approvals" ADD COLUMN "self_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Separation of duties for marketing approvals: the person who wrote a revision cannot
-- approve that exact revision, with one recorded exception. A workspace administrator
-- (the owner) may approve their own revision only when the approval is explicitly flagged
-- self_approved. Managers never approve their own work, and self_approved is rejected on
-- any approval that is not by the revision's author. Rejection stays open to any reviewer.
-- The application enforces the same rules; this trigger keeps them true for every writer.
-- Approvals recorded before this migration are left as they are (approvals are append-only).
CREATE FUNCTION apex_guard_marketing_approval_author() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  own_revision boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM marketing_revisions r
    WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.revision_id AND r.created_by = NEW.actor_id
  ) INTO own_revision;
  IF NEW.self_approved AND (NEW.decision <> 'approved' OR NOT own_revision) THEN
    RAISE EXCEPTION 'self_approved applies only to an approval of the approver''s own revision';
  END IF;
  IF NEW.decision = 'approved' AND own_revision AND NOT (
    NEW.self_approved AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.tenant_id = NEW.tenant_id AND m.user_id = NEW.actor_id AND m.role = 'admin'
    )
  ) THEN
    RAISE EXCEPTION 'A marketing revision cannot be approved by its own author';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER marketing_approvals_author_guard BEFORE INSERT ON marketing_approvals FOR EACH ROW EXECUTE FUNCTION apex_guard_marketing_approval_author();
