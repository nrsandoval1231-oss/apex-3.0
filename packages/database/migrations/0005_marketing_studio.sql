CREATE TABLE marketing_campaigns (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL, division text NOT NULL,
 objective text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (tenant_id,id), FOREIGN KEY (tenant_id,created_by) REFERENCES memberships(tenant_id,user_id),
 CHECK (division IN ('designer-pools','concrete-coating','design-renovation'))
);
CREATE TABLE marketing_assets (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL, division text NOT NULL,
 source_url text NOT NULL, sha256 text NOT NULL, rights text NOT NULL, consent boolean NOT NULL,
 created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES memberships(tenant_id,user_id),
 CHECK (division IN ('designer-pools','concrete-coating','design-renovation')),
 CHECK (rights IN ('owned','licensed','concept')), CHECK (sha256 ~ '^[0-9a-f]{64}$')
);
CREATE TABLE marketing_contents (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), campaign_id uuid, title text NOT NULL, division text NOT NULL,
 format text NOT NULL, caption text NOT NULL, headline text NOT NULL, status text NOT NULL DEFAULT 'draft', version int NOT NULL DEFAULT 1,
 current_revision_id uuid NOT NULL, scheduled_at timestamptz, channel text, created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,campaign_id) REFERENCES marketing_campaigns(tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES memberships(tenant_id,user_id),
 CHECK (division IN ('designer-pools','concrete-coating','design-renovation')),
 CHECK (format IN ('static','carousel','reel')),
 CHECK (status IN ('draft','in_review','approved','scheduled','rejected')), CHECK (version > 0),
 CHECK ((status = 'scheduled') = (scheduled_at IS NOT NULL AND channel IS NOT NULL)),
 CHECK (channel IS NULL OR channel IN ('instagram','facebook'))
);
CREATE TABLE marketing_revisions (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), content_id uuid NOT NULL, version int NOT NULL, payload jsonb NOT NULL,
 content_hash text NOT NULL, asset_hashes jsonb NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (tenant_id,id), UNIQUE (tenant_id,content_id,version),
 UNIQUE (tenant_id,content_id,id),
 FOREIGN KEY (tenant_id,content_id) REFERENCES marketing_contents(tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES memberships(tenant_id,user_id), CHECK(version > 0)
);
CREATE TABLE marketing_approvals (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), content_id uuid NOT NULL, revision_id uuid NOT NULL, content_hash text NOT NULL,
 asset_hashes jsonb NOT NULL, actor_id text NOT NULL, decision text NOT NULL, reason text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (tenant_id,content_id) REFERENCES marketing_contents(tenant_id,id),
 FOREIGN KEY (tenant_id,content_id,revision_id) REFERENCES marketing_revisions(tenant_id,content_id,id),
 FOREIGN KEY (tenant_id,actor_id) REFERENCES memberships(tenant_id,user_id),
 CHECK (decision IN ('approved','rejected'))
);
CREATE TABLE marketing_events (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), actor_id text NOT NULL, event_type text NOT NULL,
 entity_type text NOT NULL, entity_id uuid NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (tenant_id,actor_id) REFERENCES memberships(tenant_id,user_id)
);
CREATE INDEX marketing_events_timeline ON marketing_events(tenant_id,created_at DESC);
CREATE TABLE marketing_commands (
 tenant_id uuid NOT NULL REFERENCES tenants(id), key text NOT NULL, request_hash text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (tenant_id,key)
);
CREATE FUNCTION marketing_immutable_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'marketing evidence is immutable'; END $$;
CREATE TRIGGER marketing_revisions_immutable BEFORE UPDATE OR DELETE ON marketing_revisions FOR EACH ROW EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_events_immutable BEFORE UPDATE OR DELETE ON marketing_events FOR EACH ROW EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_approvals_immutable BEFORE UPDATE OR DELETE ON marketing_approvals FOR EACH ROW EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_assets_immutable BEFORE UPDATE OR DELETE ON marketing_assets FOR EACH ROW EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_revisions_immutable_truncate BEFORE TRUNCATE ON marketing_revisions FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_events_immutable_truncate BEFORE TRUNCATE ON marketing_events FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_approvals_immutable_truncate BEFORE TRUNCATE ON marketing_approvals FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
CREATE TRIGGER marketing_assets_immutable_truncate BEFORE TRUNCATE ON marketing_assets FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
ALTER TABLE marketing_contents ADD CONSTRAINT marketing_current_revision_fk
 FOREIGN KEY (tenant_id,id,current_revision_id) REFERENCES marketing_revisions(tenant_id,content_id,id)
 DEFERRABLE INITIALLY DEFERRED;
