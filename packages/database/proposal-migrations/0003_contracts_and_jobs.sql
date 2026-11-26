CREATE TABLE "change_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"price_delta_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"source_reference" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"self_approved" boolean DEFAULT false NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "change_orders_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "change_orders_tenant_id_job_id_sequence_unique" UNIQUE("tenant_id","job_id","sequence"),
	CONSTRAINT "change_orders_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "change_order_status" CHECK ("change_orders"."status" in ('draft','approved','rejected')),
	CONSTRAINT "change_order_decision" CHECK (("change_orders"."status" = 'draft') = ("change_orders"."decided_by" is null and "change_orders"."decided_at" is null)),
	CONSTRAINT "change_order_sequence" CHECK ("change_orders"."sequence" > 0),
	CONSTRAINT "change_order_title" CHECK (length(trim("change_orders"."title")) between 1 and 200),
	CONSTRAINT "change_order_description" CHECK (length(trim("change_orders"."description")) between 1 and 4000),
	CONSTRAINT "change_order_source" CHECK (length(trim("change_orders"."source_reference")) between 1 and 500),
	CONSTRAINT "change_order_amount" CHECK ("change_orders"."price_delta_minor" between -100000000000 and 100000000000),
	CONSTRAINT "change_order_currency" CHECK ("change_orders"."currency" in ('USD','CAD','EUR','GBP')),
	CONSTRAINT "change_order_key" CHECK (length(trim("change_orders"."idempotency_key")) between 1 and 160),
	CONSTRAINT "change_order_request_hash" CHECK ("change_orders"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "change_order_note" CHECK ("change_orders"."decision_note" is null or length("change_orders"."decision_note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "contract_acceptances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"proposal_version_id" uuid NOT NULL,
	"proposal_content_hash" text NOT NULL,
	"signer_name" text NOT NULL,
	"signer_role" text NOT NULL,
	"method" text NOT NULL,
	"executed_on" date NOT NULL,
	"document_reference" text NOT NULL,
	"notes" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "contract_acceptances_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_acceptances_tenant_id_contract_id_unique" UNIQUE("tenant_id","contract_id"),
	CONSTRAINT "contract_acceptances_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "acceptance_hash" CHECK ("contract_acceptances"."proposal_content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "acceptance_request_hash" CHECK ("contract_acceptances"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "acceptance_key" CHECK (length(trim("contract_acceptances"."idempotency_key")) between 1 and 160),
	CONSTRAINT "acceptance_signer_name" CHECK (length(trim("contract_acceptances"."signer_name")) between 1 and 200),
	CONSTRAINT "acceptance_signer_role" CHECK ("contract_acceptances"."signer_role" in ('owner','co-owner','authorized-representative')),
	CONSTRAINT "acceptance_method" CHECK ("contract_acceptances"."method" in ('wet-signature','external-e-sign','recorded-by-staff')),
	CONSTRAINT "acceptance_document_reference" CHECK (length(trim("contract_acceptances"."document_reference")) between 1 and 500),
	CONSTRAINT "acceptance_notes" CHECK ("contract_acceptances"."notes" is null or length("contract_acceptances"."notes") <= 4000),
	CONSTRAINT "acceptance_executed_on" CHECK ("contract_acceptances"."executed_on" >= date '2000-01-01')
);
--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_number" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"proposal_version_id" uuid NOT NULL,
	"proposal_content_hash" text NOT NULL,
	"proposal_readiness" text NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"status" text DEFAULT 'executed' NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contracts_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "contracts_tenant_id_id_proposal_version_id_proposal_content_hash_unique" UNIQUE("tenant_id","id","proposal_version_id","proposal_content_hash"),
	CONSTRAINT "contracts_tenant_id_contract_number_unique" UNIQUE("tenant_id","contract_number"),
	CONSTRAINT "contracts_tenant_id_proposal_id_unique" UNIQUE("tenant_id","proposal_id"),
	CONSTRAINT "contracts_tenant_id_proposal_version_id_unique" UNIQUE("tenant_id","proposal_version_id"),
	CONSTRAINT "contract_status" CHECK ("contracts"."status" in ('executed','completed','terminated')),
	CONSTRAINT "contract_readiness" CHECK ("contracts"."proposal_readiness" in ('ready','preliminary')),
	CONSTRAINT "contract_hash" CHECK ("contracts"."proposal_content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "contract_currency" CHECK ("contracts"."currency" in ('USD','CAD','EUR','GBP')),
	CONSTRAINT "contract_total" CHECK ("contracts"."total_minor" >= 0),
	CONSTRAINT "contract_number" CHECK (length(trim("contracts"."contract_number")) between 1 and 40),
	CONSTRAINT "contract_lock_positive" CHECK ("contracts"."lock_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_number" text NOT NULL,
	"status" text DEFAULT 'contracted' NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "jobs_tenant_id_job_number_unique" UNIQUE("tenant_id","job_number"),
	CONSTRAINT "jobs_tenant_id_contract_id_unique" UNIQUE("tenant_id","contract_id"),
	CONSTRAINT "jobs_project_id_unique" UNIQUE("project_id"),
	CONSTRAINT "job_status" CHECK ("jobs"."status" in ('contracted','in-progress','on-hold','completed','cancelled')),
	CONSTRAINT "job_lock_positive" CHECK ("jobs"."lock_version" > 0),
	CONSTRAINT "job_number" CHECK (length(trim("jobs"."job_number")) between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_job_id_jobs_tenant_id_id_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_decided_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_acceptances" ADD CONSTRAINT "contract_acceptances_tenant_id_contract_id_proposal_version_id_proposal_content_hash_contracts_tenant_id_id_proposal_version_id_proposal_content_hash_fk" FOREIGN KEY ("tenant_id","contract_id","proposal_version_id","proposal_content_hash") REFERENCES "public"."contracts"("tenant_id","id","proposal_version_id","proposal_content_hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_acceptances" ADD CONSTRAINT "contract_acceptances_tenant_id_recorded_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_proposal_id_proposal_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","proposal_version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_proposal_id_customer_id_proposals_tenant_id_id_customer_id_fk" FOREIGN KEY ("tenant_id","proposal_id","customer_id") REFERENCES "public"."proposals"("tenant_id","id","customer_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_opportunity_id_leads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_customer_id_customers_tenant_id_id_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_contract_id_contracts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "public"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_project_id_projects_tenant_id_id_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "change_orders_job" ON "change_orders" USING btree ("tenant_id","job_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "contracts_one_live_per_opportunity" ON "contracts" USING btree ("tenant_id","opportunity_id") WHERE "contracts"."status" in ('executed','completed');--> statement-breakpoint
CREATE INDEX "contracts_customer" ON "contracts" USING btree ("tenant_id","customer_id");
--> statement-breakpoint
-- ===================================================================================================
-- HAND-WRITTEN: commercial integrity (triggers and functions). drizzle-kit does not generate this
-- block; keep it, in order, when regenerating or renumbering this migration.
-- ===================================================================================================
-- Proposal workflow gains the terminal "contracted" status. Declared here by hand (not in
-- schema-proposals.ts) so the proposal schema file stays untouched.
ALTER TABLE "proposals" DROP CONSTRAINT "proposal_status";
--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposal_status" CHECK ("proposals"."status" in ('draft','internal-review','approved','shared','customer-review','accepted','revision-requested','declined','expired','contracted'));
--> statement-breakpoint
CREATE FUNCTION apex_reject_contract_evidence_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Contracts, contract acceptances, jobs and change orders are immutable evidence and cannot be deleted; accepted evidence cannot be changed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER contract_acceptances_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON contract_acceptances FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER contracts_no_delete BEFORE DELETE OR TRUNCATE ON contracts FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER jobs_no_delete BEFORE DELETE OR TRUNCATE ON jobs FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER change_orders_no_delete BEFORE DELETE OR TRUNCATE ON change_orders FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
-- A contract can only pin the CURRENT, priced, approved-or-later proposal version (ready or
-- preliminary, recorded on the contract), with the exact hash and the exact priced total the customer document shows. The database refuses anything else.
CREATE FUNCTION apex_guard_contract_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  p proposals%ROWTYPE;
  v proposal_versions%ROWTYPE;
BEGIN
  SELECT * INTO p FROM proposals WHERE tenant_id = NEW.tenant_id AND id = NEW.proposal_id;
  SELECT * INTO v FROM proposal_versions WHERE tenant_id = NEW.tenant_id AND proposal_id = NEW.proposal_id AND id = NEW.proposal_version_id;
  IF p.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'A contract must pin an existing proposal version';
  END IF;
  IF NEW.status <> 'executed' OR NEW.lock_version <> 1 THEN
    RAISE EXCEPTION 'A contract starts executed';
  END IF;
  IF v.content_hash <> NEW.proposal_content_hash THEN
    RAISE EXCEPTION 'The contract must pin the exact content hash of the proposal version';
  END IF;
  IF v.version <> p.current_version THEN
    RAISE EXCEPTION 'Only the current proposal version can be contracted';
  END IF;
  IF p.status NOT IN ('approved', 'shared', 'customer-review', 'accepted') THEN
    RAISE EXCEPTION 'A % proposal cannot be contracted', p.status;
  END IF;
  IF NEW.proposal_readiness <> v.readiness THEN
    RAISE EXCEPTION 'The contract must record the readiness of the pinned proposal version';
  END IF;
  IF (v.snapshot -> 'source' -> 'financial' ->> 'status') IS DISTINCT FROM 'available' THEN
    RAISE EXCEPTION 'A proposal version without available pricing cannot be contracted';
  END IF;
  IF p.customer_id IS DISTINCT FROM NEW.customer_id OR p.opportunity_id <> NEW.opportunity_id THEN
    RAISE EXCEPTION 'The contract customer and opportunity must match the proposal';
  END IF;
  IF (v.customer_document -> 'investment' ->> 'totalMinor') IS DISTINCT FROM NEW.total_minor::text
     OR (v.customer_document -> 'investment' ->> 'currency') IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION 'The contract total must equal the priced total of the pinned proposal version';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER contracts_insert_guard BEFORE INSERT ON contracts FOR EACH ROW EXECUTE FUNCTION apex_guard_contract_insert();
--> statement-breakpoint
-- After insert only the lifecycle status (with its lock) may change, along a legal path.
CREATE FUNCTION apex_guard_contract_update() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.contract_number IS DISTINCT FROM OLD.contract_number
     OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id
     OR NEW.proposal_version_id IS DISTINCT FROM OLD.proposal_version_id
     OR NEW.proposal_content_hash IS DISTINCT FROM OLD.proposal_content_hash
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
CREATE TRIGGER contracts_update_guard BEFORE UPDATE ON contracts FOR EACH ROW EXECUTE FUNCTION apex_guard_contract_update();
--> statement-breakpoint
-- A job starts contracted, under a live contract, with a project that belongs to the contract customer.
CREATE FUNCTION apex_guard_job_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  c contracts%ROWTYPE;
  project_customer uuid;
BEGIN
  SELECT * INTO c FROM contracts WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_id;
  IF c.id IS NULL OR c.status <> 'executed' THEN
    RAISE EXCEPTION 'A job requires an executed contract';
  END IF;
  IF NEW.status <> 'contracted' OR NEW.lock_version <> 1 THEN
    RAISE EXCEPTION 'A job starts contracted';
  END IF;
  SELECT customer_id INTO project_customer FROM projects WHERE tenant_id = NEW.tenant_id AND id = NEW.project_id;
  IF project_customer IS DISTINCT FROM c.customer_id THEN
    RAISE EXCEPTION 'The job project must belong to the contract customer';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER jobs_insert_guard BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION apex_guard_job_insert();
--> statement-breakpoint
CREATE FUNCTION apex_guard_job_update() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.job_number IS DISTINCT FROM OLD.job_number OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.lock_version <> OLD.lock_version + 1 THEN
    RAISE EXCEPTION 'Job identity is immutable; only its lifecycle status may advance, with the lock';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status, NEW.status) IN (
       ('contracted', 'in-progress'),
       ('contracted', 'cancelled'),
       ('in-progress', 'on-hold'),
       ('in-progress', 'completed'),
       ('in-progress', 'cancelled'),
       ('on-hold', 'in-progress'),
       ('on-hold', 'cancelled')
     ) THEN
    RAISE EXCEPTION 'Illegal job status transition from % to %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER jobs_update_guard BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION apex_guard_job_update();
--> statement-breakpoint
-- A change order is proposed against a live job in the contract currency, next in sequence.
CREATE FUNCTION apex_guard_change_order_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  j jobs%ROWTYPE;
  contract_currency text;
  last_sequence integer;
BEGIN
  SELECT * INTO j FROM jobs WHERE tenant_id = NEW.tenant_id AND id = NEW.job_id;
  IF j.id IS NULL OR j.status NOT IN ('contracted', 'in-progress', 'on-hold') THEN
    RAISE EXCEPTION 'Change orders can only be proposed against a live job';
  END IF;
  IF NEW.status <> 'draft' OR NEW.self_approved THEN
    RAISE EXCEPTION 'A change order starts as a draft';
  END IF;
  SELECT currency INTO contract_currency FROM contracts WHERE tenant_id = NEW.tenant_id AND id = j.contract_id;
  IF contract_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION 'A change order must use the contract currency';
  END IF;
  SELECT coalesce(max(sequence), 0) INTO last_sequence FROM change_orders WHERE tenant_id = NEW.tenant_id AND job_id = NEW.job_id;
  IF NEW.sequence <> last_sequence + 1 THEN
    RAISE EXCEPTION 'Change order sequence must be the next number for the job';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER change_orders_insert_guard BEFORE INSERT ON change_orders FOR EACH ROW EXECUTE FUNCTION apex_guard_change_order_insert();
--> statement-breakpoint
-- Content never changes. A draft is decided exactly once (approved or rejected) by a recorded actor.
CREATE FUNCTION apex_guard_change_order_update() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  job_status text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.job_id IS DISTINCT FROM OLD.job_id OR NEW.sequence IS DISTINCT FROM OLD.sequence
     OR NEW.title IS DISTINCT FROM OLD.title OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.price_delta_minor IS DISTINCT FROM OLD.price_delta_minor OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.source_reference IS DISTINCT FROM OLD.source_reference OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
    RAISE EXCEPTION 'Change order content is immutable evidence';
  END IF;
  IF OLD.status <> 'draft' OR NEW.status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'A change order is decided exactly once, from draft to approved or rejected';
  END IF;
  SELECT status INTO job_status FROM jobs WHERE tenant_id = NEW.tenant_id AND id = NEW.job_id;
  IF job_status NOT IN ('contracted', 'in-progress', 'on-hold') THEN
    RAISE EXCEPTION 'A change order cannot be decided for a completed or cancelled job';
  END IF;
  -- Separation of duties (as proposals and marketing): nobody approves the change order they
  -- proposed, except a workspace administrator with the explicit, recorded self_approved exception.
  -- Rejection stays open to any manager or administrator.
  IF NEW.self_approved AND (NEW.status <> 'approved' OR NEW.decided_by IS DISTINCT FROM NEW.created_by) THEN
    RAISE EXCEPTION 'self_approved applies only to an approval of the approver''s own change order';
  END IF;
  IF NEW.status = 'approved' AND NEW.decided_by = NEW.created_by AND NOT (
    NEW.self_approved AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.tenant_id = NEW.tenant_id AND m.user_id = NEW.decided_by AND m.role = 'admin'
    )
  ) THEN
    RAISE EXCEPTION 'A change order cannot be approved by the person who proposed it';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER change_orders_update_guard BEFORE UPDATE ON change_orders FOR EACH ROW EXECUTE FUNCTION apex_guard_change_order_update();
--> statement-breakpoint
-- Proposal workflow: replaces the 0002 function. "contracted" is terminal, is entered only from an
-- approved-or-later state, and only while a contract pins this proposal's current version.
CREATE OR REPLACE FUNCTION apex_guard_proposal_status_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status = 'contracted' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.current_version IS DISTINCT FROM OLD.current_version) THEN
    RAISE EXCEPTION 'A contracted proposal is terminal; changes after acceptance go through change orders';
  END IF;
  IF NEW.current_version = OLD.current_version AND NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status, NEW.status) IN (
       ('draft', 'internal-review'),
       ('internal-review', 'draft'),
       ('internal-review', 'approved'),
       ('approved', 'shared'),
       ('approved', 'expired'),
       ('approved', 'contracted'),
       ('shared', 'customer-review'),
       ('shared', 'accepted'),
       ('shared', 'revision-requested'),
       ('shared', 'declined'),
       ('shared', 'expired'),
       ('shared', 'contracted'),
       ('customer-review', 'accepted'),
       ('customer-review', 'revision-requested'),
       ('customer-review', 'declined'),
       ('customer-review', 'expired'),
       ('customer-review', 'contracted'),
       ('accepted', 'contracted')
     ) THEN
    RAISE EXCEPTION 'Illegal proposal status transition from % to %', OLD.status, NEW.status;
  END IF;
  IF NEW.status = 'contracted' AND OLD.status IS DISTINCT FROM 'contracted' AND NOT EXISTS (
       SELECT 1 FROM contracts c JOIN proposal_versions v
         ON v.tenant_id = c.tenant_id AND v.proposal_id = c.proposal_id AND v.id = c.proposal_version_id
       WHERE c.tenant_id = NEW.tenant_id AND c.proposal_id = NEW.id AND v.version = NEW.current_version
     ) THEN
    RAISE EXCEPTION 'A proposal becomes contracted only when a contract pins its current version';
  END IF;
  RETURN NEW;
END;
$$;

--> statement-breakpoint
-- Separation of duties on proposal approval (mirrors migration 0011 for marketing): the person who
-- authored a version, or submitted it for internal review, cannot approve it. The one exception is a
-- workspace administrator approving their own version with an explicit, recorded selfApproved flag in
-- the event payload. Managers never approve their own work, and the flag is rejected on any approval
-- that is not the approver's own. Approvals recorded before this migration are left as they are.
CREATE FUNCTION apex_guard_proposal_approval_duties() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  own boolean;
  flagged boolean;
BEGIN
  IF NEW.event_type <> 'approved' OR NEW.to_state IS DISTINCT FROM 'approved' THEN
    RETURN NEW;
  END IF;
  flagged := coalesce(NEW.payload ->> 'selfApproved', 'false') = 'true';
  own := NEW.actor_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM proposal_versions v
      WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.version_id AND v.created_by = NEW.actor_id
    ) OR EXISTS (
      SELECT 1 FROM proposal_events e
      WHERE e.tenant_id = NEW.tenant_id AND e.version_id = NEW.version_id
        AND e.event_type = 'internal-review' AND e.actor_id = NEW.actor_id
    )
  );
  IF flagged AND NOT own THEN
    RAISE EXCEPTION 'selfApproved applies only to an approval of the approver''s own proposal version';
  END IF;
  IF own AND NOT (
    flagged AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.tenant_id = NEW.tenant_id AND m.user_id = NEW.actor_id AND m.role = 'admin'
    )
  ) THEN
    RAISE EXCEPTION 'A proposal version cannot be approved by its own author or submitter';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposal_events_approval_duties BEFORE INSERT ON proposal_events FOR EACH ROW EXECUTE FUNCTION apex_guard_proposal_approval_duties();
