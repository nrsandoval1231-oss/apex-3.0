ALTER TABLE "change_orders" DROP CONSTRAINT "change_order_approver_distinct";--> statement-breakpoint
ALTER TABLE "change_orders" ADD COLUMN "self_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_order_self_approved_own" CHECK (not "change_orders"."self_approved" or ("change_orders"."approved_by" is not null and "change_orders"."approved_by" = "change_orders"."created_by" and "change_orders"."state" in ('approved','customer-accepted','voided')));--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_order_approver_distinct" CHECK ("change_orders"."approved_by" is null or "change_orders"."approved_by" <> "change_orders"."created_by" or "change_orders"."self_approved");
--> statement-breakpoint
-- Only a workspace administrator may approve a change order they created, and the
-- row must say so. The application enforces the same rule; this trigger keeps it
-- true for every writer. The flag may only sit on a row whose approval has happened
-- (approved, then accepted or voided), and it is only established by an update from
-- internal review to approved, never by an insert. The role is checked when the flag
-- is established; a later move of an already approved, self-approved row (accept,
-- void) survives a demotion. The membership table is named with its schema so
-- nothing earlier on the search path (a temporary table) can stand in for it.
-- Earlier rows all have self_approved = false and a distinct
-- approver, so they stay valid.
CREATE FUNCTION apex_guard_change_order_self_approval() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.self_approved
    AND OLD.approved_by IS NOT DISTINCT FROM NEW.approved_by
    AND OLD.tenant_id = NEW.tenant_id
    AND OLD.state IN ('approved', 'customer-accepted', 'voided') THEN
    RETURN NEW;
  END IF;
  IF NEW.self_approved THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'A change order is self-approved only by approving it from internal review' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.state <> 'approved' OR OLD.state <> 'internal-review' THEN
      RAISE EXCEPTION 'A change order is self-approved only by approving it from internal review' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.self_approved AND NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.tenant_id = NEW.tenant_id AND m.user_id = NEW.approved_by AND m.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Only a workspace administrator may self-approve a change order' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER change_orders_self_approval_guard BEFORE INSERT OR UPDATE ON change_orders FOR EACH ROW EXECUTE FUNCTION apex_guard_change_order_self_approval();
