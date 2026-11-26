CREATE TABLE "construction_phases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_key" text NOT NULL,
	"name" text NOT NULL,
	"sequence" integer NOT NULL,
	CONSTRAINT "construction_phases_tenant_id_project_id_id_unique" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "construction_phases_tenant_id_project_id_phase_key_unique" UNIQUE("tenant_id","project_id","phase_key"),
	CONSTRAINT "construction_phases_tenant_id_project_id_sequence_unique" UNIQUE("tenant_id","project_id","sequence"),
	CONSTRAINT "construction_phase_sequence" CHECK ("construction_phases"."sequence" > 0),
	CONSTRAINT "construction_phase_name" CHECK (length(trim("construction_phases"."name")) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "construction_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"template_version" integer NOT NULL,
	"template_status" text NOT NULL,
	"applied_by" text NOT NULL,
	"applied_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "construction_plans_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "construction_plans_tenant_id_project_id_unique" UNIQUE("tenant_id","project_id"),
	CONSTRAINT "construction_plan_version" CHECK ("construction_plans"."template_version" > 0),
	CONSTRAINT "construction_plan_template_status" CHECK ("construction_plans"."template_status" in ('unapproved_default','approved'))
);
--> statement-breakpoint
CREATE TABLE "milestone_evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"gate_id" uuid,
	"evidence_type" text NOT NULL,
	"outcome" text NOT NULL,
	"description" text NOT NULL,
	"reference" text,
	"supersedes_id" uuid,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"idempotency_key" uuid NOT NULL,
	CONSTRAINT "milestone_evidence_tenant_id_project_id_milestone_id_id_unique" UNIQUE("tenant_id","project_id","milestone_id","id"),
	CONSTRAINT "milestone_evidence_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "milestone_evidence_type" CHECK ("milestone_evidence"."evidence_type" in ('inspection','photo_reference','sign_off','document_reference','measurement','other')),
	CONSTRAINT "milestone_evidence_outcome" CHECK ("milestone_evidence"."outcome" in ('passed','failed','noted')),
	CONSTRAINT "milestone_evidence_gate_outcome" CHECK (("milestone_evidence"."gate_id" is null) = ("milestone_evidence"."outcome" = 'noted')),
	CONSTRAINT "milestone_evidence_description" CHECK (length(trim("milestone_evidence"."description")) between 1 and 2000),
	CONSTRAINT "milestone_evidence_reference" CHECK ("milestone_evidence"."reference" is null or (length(trim("milestone_evidence"."reference")) between 1 and 500 and position('://' in "milestone_evidence"."reference") = 0))
);
--> statement-breakpoint
CREATE TABLE "milestone_gates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"evidence_type" text NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"sequence" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "milestone_gates_tenant_id_project_id_milestone_id_id_unique" UNIQUE("tenant_id","project_id","milestone_id","id"),
	CONSTRAINT "milestone_gates_tenant_id_project_id_milestone_id_key_unique" UNIQUE("tenant_id","project_id","milestone_id","key"),
	CONSTRAINT "milestone_gate_label" CHECK (length(trim("milestone_gates"."label")) between 1 and 200),
	CONSTRAINT "milestone_gate_type" CHECK ("milestone_gates"."evidence_type" in ('inspection','photo_reference','sign_off','document_reference','measurement','other'))
);
--> statement-breakpoint
CREATE TABLE "milestone_transitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"action" text NOT NULL,
	"from_version" integer NOT NULL,
	"to_version" integer NOT NULL,
	"actor_id" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"reason" text,
	"evidence_basis" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"txid" bigint DEFAULT txid_current() NOT NULL,
	CONSTRAINT "milestone_transitions_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "milestone_transitions_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "milestone_transitions_tenant_id_milestone_id_to_version_unique" UNIQUE("tenant_id","milestone_id","to_version"),
	CONSTRAINT "milestone_transition_action" CHECK ("milestone_transitions"."action" in ('complete','reopen')),
	CONSTRAINT "milestone_transition_version" CHECK ("milestone_transitions"."from_version" > 0 and "milestone_transitions"."to_version" = "milestone_transitions"."from_version" + 1),
	CONSTRAINT "milestone_transition_reason" CHECK (("milestone_transitions"."action" = 'reopen') = ("milestone_transitions"."reason" is not null and length(trim("milestone_transitions"."reason")) >= 3))
);
--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "project_status";--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "phase_id" uuid;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "sequence" integer;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "template_key" text;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "completed_by" text;--> statement-breakpoint
ALTER TABLE "construction_phases" ADD CONSTRAINT "construction_phases_tenant_id_project_id_projects_tenant_id_id_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "construction_plans" ADD CONSTRAINT "construction_plans_tenant_id_project_id_projects_tenant_id_id_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "construction_plans" ADD CONSTRAINT "construction_plans_tenant_id_applied_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","applied_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_tenant_id_project_id_milestone_id_milestones_tenant_id_project_id_id_fk" FOREIGN KEY ("tenant_id","project_id","milestone_id") REFERENCES "public"."milestones"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_tenant_id_project_id_milestone_id_gate_id_milestone_gates_tenant_id_project_id_milestone_id_id_fk" FOREIGN KEY ("tenant_id","project_id","milestone_id","gate_id") REFERENCES "public"."milestone_gates"("tenant_id","project_id","milestone_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_tenant_id_project_id_milestone_id_supersedes_id_milestone_evidence_tenant_id_project_id_milestone_id_id_fk" FOREIGN KEY ("tenant_id","project_id","milestone_id","supersedes_id") REFERENCES "public"."milestone_evidence"("tenant_id","project_id","milestone_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_tenant_id_recorded_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_gates" ADD CONSTRAINT "milestone_gates_tenant_id_project_id_milestone_id_milestones_tenant_id_project_id_id_fk" FOREIGN KEY ("tenant_id","project_id","milestone_id") REFERENCES "public"."milestones"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_gates" ADD CONSTRAINT "milestone_gates_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_transitions" ADD CONSTRAINT "milestone_transitions_tenant_id_project_id_milestone_id_milestones_tenant_id_project_id_id_fk" FOREIGN KEY ("tenant_id","project_id","milestone_id") REFERENCES "public"."milestones"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_transitions" ADD CONSTRAINT "milestone_transitions_tenant_id_actor_id_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "milestone_evidence_superseded_once" ON "milestone_evidence" USING btree ("tenant_id","supersedes_id") WHERE "milestone_evidence"."supersedes_id" is not null;--> statement-breakpoint
CREATE INDEX "milestone_evidence_timeline" ON "milestone_evidence" USING btree ("tenant_id","project_id","milestone_id","recorded_at");--> statement-breakpoint
CREATE INDEX "milestone_transitions_history" ON "milestone_transitions" USING btree ("tenant_id","project_id","occurred_at");--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_tenant_id_completed_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","completed_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestone_version_positive" CHECK ("milestones"."version" > 0);--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestone_completed_by" CHECK ("milestones"."completed_by" is null or "milestones"."status" = 'complete');--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "project_status" CHECK ("projects"."status" in ('planned','active','on_hold','complete','cancelled','closed'));--> statement-breakpoint
-- ===== BEGIN HAND-WRITTEN SQL (not generated; keep when regenerating this migration) =====
-- Construction execution: milestone -> phase link, append-only evidence, and the guards that make
-- authorized completion, evidence gates and read-only projects true for every writer.
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_phase_fk" FOREIGN KEY ("tenant_id","project_id","phase_id") REFERENCES "public"."construction_phases"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION apex_reject_construction_record_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Construction plans, phases, gates, evidence and transitions are immutable; record a new superseding record instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER construction_plans_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON construction_plans FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_construction_record_change();
--> statement-breakpoint
CREATE TRIGGER construction_phases_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON construction_phases FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_construction_record_change();
--> statement-breakpoint
CREATE TRIGGER milestone_gates_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON milestone_gates FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_construction_record_change();
--> statement-breakpoint
CREATE TRIGGER milestone_evidence_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON milestone_evidence FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_construction_record_change();
--> statement-breakpoint
CREATE TRIGGER milestone_transitions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON milestone_transitions FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_construction_record_change();
--> statement-breakpoint
-- Construction records can be added only while the project is open for work.
CREATE FUNCTION apex_assert_project_open_for_construction(p_tenant uuid, p_project uuid) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  project_status text;
BEGIN
  SELECT status INTO project_status FROM projects WHERE tenant_id = p_tenant AND id = p_project FOR SHARE;
  IF NOT FOUND THEN
    RETURN; -- the foreign key reports a project outside this workspace
  END IF;
  IF project_status NOT IN ('planned', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'Construction records are read-only once a project is complete, closed or cancelled';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION apex_guard_construction_plan_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM apex_assert_project_open_for_construction(NEW.tenant_id, NEW.project_id);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER construction_plans_guard BEFORE INSERT ON construction_plans FOR EACH ROW EXECUTE FUNCTION apex_guard_construction_plan_insert();
--> statement-breakpoint
CREATE TRIGGER construction_phases_guard BEFORE INSERT ON construction_phases FOR EACH ROW EXECUTE FUNCTION apex_guard_construction_plan_insert();
--> statement-breakpoint
CREATE FUNCTION apex_guard_gate_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  milestone_status text;
BEGIN
  PERFORM apex_assert_project_open_for_construction(NEW.tenant_id, NEW.project_id);
  SELECT status INTO milestone_status FROM milestones
    WHERE tenant_id = NEW.tenant_id AND project_id = NEW.project_id AND id = NEW.milestone_id FOR SHARE;
  IF milestone_status IS NULL THEN
    RETURN NEW; -- the foreign key reports a milestone outside this project or workspace
  END IF;
  IF milestone_status <> 'planned' THEN
    RAISE EXCEPTION 'A gate can be added only to a milestone that is not complete';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER milestone_gates_guard BEFORE INSERT ON milestone_gates FOR EACH ROW EXECUTE FUNCTION apex_guard_gate_insert();
--> statement-breakpoint
-- Evidence belongs to one gate chain: the first record of a gate supersedes nothing, every later
-- record supersedes the gate's current record, and the evidence type must be the gate's type.
-- FOR SHARE/FOR UPDATE serialize against a concurrent completion and a concurrent record.
CREATE FUNCTION apex_guard_evidence_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  milestone_status text;
  gate_type text;
  current_head uuid;
  target_gate uuid;
BEGIN
  PERFORM apex_assert_project_open_for_construction(NEW.tenant_id, NEW.project_id);
  SELECT status INTO milestone_status FROM milestones
    WHERE tenant_id = NEW.tenant_id AND project_id = NEW.project_id AND id = NEW.milestone_id FOR SHARE;
  IF milestone_status IS NULL THEN
    RETURN NEW; -- the foreign key reports a milestone outside this project or workspace
  END IF;
  IF milestone_status <> 'planned' THEN
    RAISE EXCEPTION 'Evidence cannot be recorded on a completed milestone; reopen it first';
  END IF;
  IF NEW.gate_id IS NOT NULL THEN
    SELECT evidence_type INTO gate_type FROM milestone_gates
      WHERE tenant_id = NEW.tenant_id AND project_id = NEW.project_id AND milestone_id = NEW.milestone_id AND id = NEW.gate_id FOR UPDATE;
    IF gate_type IS NULL THEN
      RETURN NEW; -- the foreign key reports a gate that belongs to another milestone or project
    END IF;
    IF gate_type <> NEW.evidence_type THEN
      RAISE EXCEPTION 'Evidence type must match the gate it addresses';
    END IF;
    SELECT e.id INTO current_head FROM milestone_evidence e
      WHERE e.tenant_id = NEW.tenant_id AND e.gate_id = NEW.gate_id
        AND NOT EXISTS (SELECT 1 FROM milestone_evidence s WHERE s.tenant_id = e.tenant_id AND s.supersedes_id = e.id);
    IF NEW.supersedes_id IS NULL AND current_head IS NOT NULL THEN
      RAISE EXCEPTION 'This gate already has a current record; supersede it';
    END IF;
    IF NEW.supersedes_id IS NOT NULL AND current_head IS DISTINCT FROM NEW.supersedes_id THEN
      RAISE EXCEPTION 'Only the current record of a gate can be superseded';
    END IF;
  ELSIF NEW.supersedes_id IS NOT NULL THEN
    SELECT gate_id INTO target_gate FROM milestone_evidence
      WHERE tenant_id = NEW.tenant_id AND project_id = NEW.project_id AND milestone_id = NEW.milestone_id AND id = NEW.supersedes_id;
    IF FOUND AND target_gate IS NOT NULL THEN
      RAISE EXCEPTION 'A record outside any gate cannot supersede a gate record';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER milestone_evidence_guard BEFORE INSERT ON milestone_evidence FOR EACH ROW EXECUTE FUNCTION apex_guard_evidence_insert();
--> statement-breakpoint
-- A transition record must describe the milestone's real current state.
CREATE FUNCTION apex_guard_transition_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  current_status text;
  current_version integer;
BEGIN
  PERFORM apex_assert_project_open_for_construction(NEW.tenant_id, NEW.project_id);
  SELECT status, version INTO current_status, current_version FROM milestones
    WHERE tenant_id = NEW.tenant_id AND project_id = NEW.project_id AND id = NEW.milestone_id FOR UPDATE;
  IF current_status IS NULL THEN
    RETURN NEW; -- the foreign key reports a milestone outside this project or workspace
  END IF;
  IF current_version <> NEW.from_version THEN
    RAISE EXCEPTION 'Milestone changed; the transition is based on a stale version';
  END IF;
  IF (NEW.action = 'complete' AND current_status <> 'planned') OR (NEW.action = 'reopen' AND current_status <> 'complete') THEN
    RAISE EXCEPTION 'Milestone is not in a state that allows this transition';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER milestone_transitions_guard BEFORE INSERT ON milestone_transitions FOR EACH ROW EXECUTE FUNCTION apex_guard_transition_insert();
--> statement-breakpoint
-- The milestone itself: a status change is legal only together with its transition record written in
-- the same transaction; completion also requires every required gate to be currently passed.
CREATE FUNCTION apex_guard_milestone_state() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  unmet integer;
  project_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'planned' OR NEW.version <> 1 OR NEW.completed_by IS NOT NULL THEN
      RAISE EXCEPTION 'A milestone is created planned; completion requires its authorized completion action';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.project_id <> OLD.project_id THEN
    RAISE EXCEPTION 'A milestone cannot move between projects or workspaces';
  END IF;
  SELECT status INTO project_status FROM projects WHERE tenant_id = OLD.tenant_id AND id = OLD.project_id;
  IF project_status = 'closed' THEN
    RAISE EXCEPTION 'The project is closed; its milestones are read-only';
  END IF;
  IF OLD.status = 'complete' AND NEW.status = 'complete' THEN
    IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
      RAISE EXCEPTION 'A completed milestone is read-only; reopen it first';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'planned' AND NEW.status = 'planned' THEN
    IF NEW.version <> OLD.version OR NEW.completed_by IS NOT NULL THEN
      RAISE EXCEPTION 'A milestone version changes only with an authorized transition';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'planned' AND NEW.status = 'complete' THEN
    IF NEW.version <> OLD.version + 1 OR NEW.completed_by IS NULL OR NOT EXISTS (
      SELECT 1 FROM milestone_transitions t
      WHERE t.tenant_id = NEW.tenant_id AND t.project_id = NEW.project_id AND t.milestone_id = NEW.id
        AND t.action = 'complete' AND t.txid = txid_current() AND t.from_version = OLD.version
        AND t.to_version = NEW.version AND t.actor_id = NEW.completed_by
    ) THEN
      RAISE EXCEPTION 'A milestone is completed only by its authorized completion action';
    END IF;
    SELECT count(*) INTO unmet FROM milestone_gates g
    WHERE g.tenant_id = NEW.tenant_id AND g.project_id = NEW.project_id AND g.milestone_id = NEW.id AND g.required
      AND NOT EXISTS (
        SELECT 1 FROM milestone_evidence e
        WHERE e.tenant_id = g.tenant_id AND e.gate_id = g.id AND e.outcome = 'passed' AND e.evidence_type = g.evidence_type
          AND NOT EXISTS (SELECT 1 FROM milestone_evidence s WHERE s.tenant_id = e.tenant_id AND s.supersedes_id = e.id)
      );
    IF unmet > 0 THEN
      RAISE EXCEPTION 'Required gate evidence is missing; the milestone cannot be completed';
    END IF;
    RETURN NEW;
  END IF;
  -- complete -> planned (reopen)
  IF NEW.version <> OLD.version + 1 OR NEW.completed_by IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM milestone_transitions t
    WHERE t.tenant_id = NEW.tenant_id AND t.project_id = NEW.project_id AND t.milestone_id = NEW.id
      AND t.action = 'reopen' AND t.txid = txid_current() AND t.from_version = OLD.version AND t.to_version = NEW.version
  ) THEN
    RAISE EXCEPTION 'A milestone is reopened only by its authorized reopen action';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER milestones_state_guard BEFORE INSERT OR UPDATE ON milestones FOR EACH ROW EXECUTE FUNCTION apex_guard_milestone_state();
--> statement-breakpoint
-- Project status: a project is completed only when its construction milestones are, and 'closed'
-- (read-only history) is reachable only through confirmed closeout, which is not available yet.
-- The closeout migration of the commercial ledger replaces this function to admit confirmed closure.
CREATE FUNCTION apex_guard_project_status() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'A closed project is read-only';
  END IF;
  IF NEW.status = 'closed' THEN
    RAISE EXCEPTION 'A project is closed only by a confirmed closeout';
  END IF;
  IF NEW.status = 'complete' AND OLD.status <> 'complete' AND EXISTS (
    SELECT 1 FROM milestones m
    WHERE m.tenant_id = NEW.tenant_id AND m.project_id = NEW.id AND m.phase_id IS NOT NULL AND m.status <> 'complete'
  ) THEN
    RAISE EXCEPTION 'A project cannot be completed while construction milestones are incomplete';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_status_guard BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION apex_guard_project_status();
--> statement-breakpoint
-- Project activity is the audit trail: append-only like every other evidence table.
CREATE FUNCTION apex_reject_activity_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Project activity is immutable audit evidence';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activity_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON activity FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_activity_change();
-- ===== END HAND-WRITTEN SQL =====
