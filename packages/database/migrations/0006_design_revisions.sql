CREATE TABLE designs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  opportunity_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, opportunity_id) REFERENCES leads(tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships(tenant_id, user_id)
);
--> statement-breakpoint
CREATE INDEX designs_opportunity ON designs (tenant_id, opportunity_id);
--> statement-breakpoint
CREATE TABLE design_revisions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  design_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 10000),
  source_reference text NOT NULL CHECK (length(trim(source_reference)) BETWEEN 1 AND 2000),
  measurements jsonb,
  measurements_verified boolean NOT NULL DEFAULT false CHECK (measurements_verified = false),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, design_id, revision),
  FOREIGN KEY (tenant_id, design_id) REFERENCES designs(tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships(tenant_id, user_id)
);
--> statement-breakpoint
CREATE INDEX design_revisions_history ON design_revisions (tenant_id, design_id, revision);
--> statement-breakpoint
CREATE FUNCTION apex_reject_design_evidence_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Design records and revisions are immutable evidence';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_revisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON design_revisions FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_design_evidence_change();
--> statement-breakpoint
CREATE TRIGGER designs_immutable BEFORE DELETE OR TRUNCATE ON designs FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_design_evidence_change();
--> statement-breakpoint
CREATE FUNCTION apex_guard_design_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.opportunity_id <> OLD.opportunity_id
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Design identity and provenance are immutable; versions advance one at a time';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER designs_update_guard BEFORE UPDATE ON designs FOR EACH ROW EXECUTE FUNCTION apex_guard_design_update();
