CREATE TABLE automation_jobs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  idempotency_key uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('competitor_intelligence','weekly_planning','production','quality_review','approval_notification','meta_publish','performance_snapshot')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','blocked')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_digest text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CONSTRAINT automation_jobs_attempts CHECK (attempts >= 0),
  worker_id text,
  lease_token uuid,
  claimed_at timestamptz,
  lease_expires_at timestamptz,
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT automation_jobs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT automation_jobs_tenant_idempotency UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX automation_jobs_claimable ON automation_jobs (tenant_id, status, created_at);

CREATE TABLE automation_job_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  job_id uuid NOT NULL,
  event text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT automation_job_events_job_fk FOREIGN KEY (tenant_id, job_id) REFERENCES automation_jobs (tenant_id, id)
);
CREATE INDEX automation_job_events_job ON automation_job_events (tenant_id, job_id, created_at);

CREATE FUNCTION prevent_automation_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'automation job events are append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER automation_events_no_row_mutation
  BEFORE UPDATE OR DELETE ON automation_job_events
  FOR EACH ROW EXECUTE FUNCTION prevent_automation_event_mutation();
CREATE TRIGGER automation_events_no_truncate
  BEFORE TRUNCATE ON automation_job_events
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_automation_event_mutation();
