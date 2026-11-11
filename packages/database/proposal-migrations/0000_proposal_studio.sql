CREATE TABLE "proposal_artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"content_hash" text NOT NULL,
	"content_base64" text NOT NULL,
	"mime_type" text NOT NULL,
	"renderer_version" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_artifacts_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "proposal_artifacts_tenant_id_version_id_kind_renderer_version_unique" UNIQUE("tenant_id","version_id","kind","renderer_version"),
	CONSTRAINT "proposal_artifact_content_hash" CHECK ("proposal_artifacts"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "proposal_artifact_kind" CHECK ("proposal_artifacts"."kind" in ('pdf','html')),
	CONSTRAINT "proposal_artifact_mime" CHECK (("proposal_artifacts"."kind" = 'pdf' and "proposal_artifacts"."mime_type" = 'application/pdf') or ("proposal_artifacts"."kind" = 'html' and "proposal_artifacts"."mime_type" = 'text/html')),
	CONSTRAINT "proposal_artifact_bound" CHECK (length("proposal_artifacts"."content_base64") between 1 and 8388608),
	CONSTRAINT "proposal_artifact_base64" CHECK ("proposal_artifacts"."content_base64" ~ '^[A-Za-z0-9+/]*={0,2}$' and length("proposal_artifacts"."content_base64") % 4 = 0),
	CONSTRAINT "proposal_artifact_renderer" CHECK (length(trim("proposal_artifacts"."renderer_version")) between 1 and 160),
	CONSTRAINT "proposal_artifact_metadata_object" CHECK (jsonb_typeof("proposal_artifacts"."metadata") = 'object')
);
--> statement-breakpoint
CREATE TABLE "proposal_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"actor_id" text,
	"grant_id" uuid,
	"event_type" text NOT NULL,
	"from_state" text,
	"to_state" text,
	"payload" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_events_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "proposal_event_actor" CHECK ("proposal_events"."actor_id" is not null or "proposal_events"."grant_id" is not null),
	CONSTRAINT "proposal_event_key" CHECK (length(trim("proposal_events"."idempotency_key")) between 1 and 160),
	CONSTRAINT "proposal_event_hash" CHECK ("proposal_events"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "proposal_event_type" CHECK (length(trim("proposal_events"."event_type")) between 1 and 80),
	CONSTRAINT "proposal_event_payload" CHECK (jsonb_typeof("proposal_events"."payload") = 'object')
);
--> statement-breakpoint
CREATE TABLE "proposal_generation_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_generation_requests_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "proposal_request_key" CHECK (length(trim("proposal_generation_requests"."idempotency_key")) between 1 and 160),
	CONSTRAINT "proposal_request_hash" CHECK ("proposal_generation_requests"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "proposal_share_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_share_grants_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "proposal_share_grants_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "proposal_share_grants_tenant_id_proposal_id_version_id_id_unique" UNIQUE("tenant_id","proposal_id","version_id","id"),
	CONSTRAINT "proposal_grant_token_hash" CHECK ("proposal_share_grants"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "proposal_grant_expiry" CHECK ("proposal_share_grants"."expires_at" > "proposal_share_grants"."created_at"),
	CONSTRAINT "proposal_grant_revocation" CHECK ("proposal_share_grants"."revoked_at" is null or "proposal_share_grants"."revoked_at" >= "proposal_share_grants"."created_at")
);
--> statement-breakpoint
CREATE TABLE "proposal_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"customer_document" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"readiness" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_versions_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "proposal_versions_tenant_id_proposal_id_id_unique" UNIQUE("tenant_id","proposal_id","id"),
	CONSTRAINT "proposal_versions_tenant_id_proposal_id_version_unique" UNIQUE("tenant_id","proposal_id","version"),
	CONSTRAINT "proposal_version_positive" CHECK ("proposal_versions"."version" > 0),
	CONSTRAINT "proposal_snapshot_object" CHECK (jsonb_typeof("proposal_versions"."snapshot") = 'object'),
	CONSTRAINT "proposal_customer_document_object" CHECK (jsonb_typeof("proposal_versions"."customer_document") = 'object'),
	CONSTRAINT "proposal_content_hash" CHECK ("proposal_versions"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "proposal_readiness" CHECK ("proposal_versions"."readiness" in ('ready','preliminary'))
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"customer_id" uuid,
	"current_version" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "proposals_tenant_id_id_customer_id_unique" UNIQUE("tenant_id","id","customer_id"),
	CONSTRAINT "proposal_version_nonnegative" CHECK ("proposals"."current_version" >= 0),
	CONSTRAINT "proposal_lock_positive" CHECK ("proposals"."lock_version" > 0),
	CONSTRAINT "proposal_status" CHECK ("proposals"."status" in ('draft','internal-review','approved','shared','customer-review','accepted','revision-requested','declined','expired'))
);
--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifacts_tenant_id_proposal_id_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifacts_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_tenant_id_proposal_id_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_tenant_id_actor_id_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_tenant_id_proposal_id_version_id_grant_id_proposal_share_grants_tenant_id_proposal_id_version_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id","grant_id") REFERENCES "public"."proposal_share_grants"("tenant_id","proposal_id","version_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_generation_requests" ADD CONSTRAINT "proposal_generation_requests_tenant_id_proposal_id_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_generation_requests" ADD CONSTRAINT "proposal_generation_requests_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_share_grants" ADD CONSTRAINT "proposal_share_grants_tenant_id_proposal_id_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_share_grants" ADD CONSTRAINT "proposal_share_grants_tenant_id_proposal_id_customer_id_proposals_tenant_id_id_customer_id_fk" FOREIGN KEY ("tenant_id","proposal_id","customer_id") REFERENCES "public"."proposals"("tenant_id","id","customer_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_share_grants" ADD CONSTRAINT "proposal_share_grants_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_tenant_id_proposal_id_proposals_tenant_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id") REFERENCES "public"."proposals"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_tenant_id_opportunity_id_leads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_tenant_id_customer_id_customers_tenant_id_id_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposal_events_history" ON "proposal_events" USING btree ("tenant_id","proposal_id","created_at");--> statement-breakpoint
CREATE INDEX "proposal_versions_history" ON "proposal_versions" USING btree ("tenant_id","proposal_id","version");--> statement-breakpoint
CREATE INDEX "proposals_opportunity" ON "proposals" USING btree ("tenant_id","opportunity_id");--> statement-breakpoint
CREATE FUNCTION apex_reject_proposal_evidence_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Proposal versions, artifacts, request receipts and audit events are immutable evidence';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposal_versions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON proposal_versions FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE TRIGGER proposal_artifacts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON proposal_artifacts FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE TRIGGER proposal_requests_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON proposal_generation_requests FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE TRIGGER proposal_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON proposal_events FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE TRIGGER proposals_no_delete BEFORE DELETE OR TRUNCATE ON proposals FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE TRIGGER proposal_grants_no_delete BEFORE DELETE OR TRUNCATE ON proposal_share_grants FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE FUNCTION apex_guard_proposal_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.opportunity_id IS DISTINCT FROM OLD.opportunity_id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.lock_version <> OLD.lock_version + 1
     OR NEW.current_version NOT IN (OLD.current_version, OLD.current_version + 1) THEN
    RAISE EXCEPTION 'Proposal identity is immutable; locks and versions must advance sequentially';
  END IF;
  IF NEW.current_version = OLD.current_version + 1 THEN
    IF NEW.status <> 'draft' OR NOT EXISTS (
      SELECT 1 FROM proposal_versions v WHERE v.tenant_id = NEW.tenant_id AND v.proposal_id = NEW.id AND v.version = NEW.current_version
    ) THEN
      RAISE EXCEPTION 'Regeneration must point to a retained new draft version';
    END IF;
  ELSIF NEW.current_version = 0 AND NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'A proposal without a retained version cannot leave draft';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposals_update_guard BEFORE UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION apex_guard_proposal_update();
--> statement-breakpoint
CREATE FUNCTION apex_guard_proposal_grant_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id OR NEW.version_id IS DISTINCT FROM OLD.version_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'A proposal share grant may only be revoked once';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposal_grants_update_guard BEFORE UPDATE ON proposal_share_grants FOR EACH ROW EXECUTE FUNCTION apex_guard_proposal_grant_update();
