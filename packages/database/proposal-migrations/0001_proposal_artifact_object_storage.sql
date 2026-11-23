ALTER TABLE "proposal_artifacts" DROP CONSTRAINT "proposal_artifact_bound";--> statement-breakpoint
ALTER TABLE "proposal_artifacts" DROP CONSTRAINT "proposal_artifact_base64";--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ALTER COLUMN "content_base64" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD COLUMN "storage_key" text;--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD COLUMN "byte_size" integer;--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifact_storage_location" CHECK (("proposal_artifacts"."content_base64" is not null and "proposal_artifacts"."storage_key" is null and "proposal_artifacts"."byte_size" is null) or ("proposal_artifacts"."content_base64" is null and "proposal_artifacts"."storage_key" is not null and "proposal_artifacts"."byte_size" is not null));--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifact_storage_key" CHECK ("proposal_artifacts"."storage_key" is null or "proposal_artifacts"."storage_key" = 'proposal-artifacts/' || "proposal_artifacts"."tenant_id"::text || '/' || "proposal_artifacts"."content_hash");--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifact_byte_size" CHECK ("proposal_artifacts"."byte_size" is null or "proposal_artifacts"."byte_size" between 1 and 6291456);--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifact_bound" CHECK ("proposal_artifacts"."content_base64" is null or length("proposal_artifacts"."content_base64") between 1 and 8388608);--> statement-breakpoint
ALTER TABLE "proposal_artifacts" ADD CONSTRAINT "proposal_artifact_base64" CHECK ("proposal_artifacts"."content_base64" is null or ("proposal_artifacts"."content_base64" ~ '^[A-Za-z0-9+/]*={0,2}$' and length("proposal_artifacts"."content_base64") % 4 = 0));
--> statement-breakpoint
-- Artifact bytes now live in private object storage under a content-addressed key. The only
-- UPDATE that remains legal is the one-way "offload" of a legacy base64 row, and only for
-- members of apex_artifact_offloader (grant it solely to the principal that runs the backfill,
-- never to the application/Hyperdrive role): the row must prove that the stored bytes hash to
-- the immutable content_hash, that the new key/size are exactly derived from that evidence,
-- and that every other column is unchanged. The role gate keeps a runtime principal from
-- discarding the only copy of the bytes before they are verified in object storage. DELETE
-- and TRUNCATE stay rejected by the statement-level trigger.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apex_artifact_offloader') THEN CREATE ROLE apex_artifact_offloader NOLOGIN; END IF; END $$;
--> statement-breakpoint
DROP TRIGGER proposal_artifacts_immutable ON proposal_artifacts;
--> statement-breakpoint
CREATE TRIGGER proposal_artifacts_immutable BEFORE DELETE OR TRUNCATE ON proposal_artifacts FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_proposal_evidence_change();
--> statement-breakpoint
CREATE FUNCTION apex_guard_proposal_artifact_update() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  legacy_bytes bytea;
BEGIN
  IF NOT pg_has_role(current_user, 'apex_artifact_offloader', 'MEMBER') THEN
    RAISE EXCEPTION 'Proposal artifacts are immutable evidence; offloading legacy bytes requires membership in apex_artifact_offloader';
  END IF;
  IF OLD.content_base64 IS NULL OR OLD.storage_key IS NOT NULL OR OLD.byte_size IS NOT NULL
     OR NEW.content_base64 IS NOT NULL OR NEW.storage_key IS NULL OR NEW.byte_size IS NULL
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id OR NEW.version_id IS DISTINCT FROM OLD.version_id
     OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
     OR NEW.mime_type IS DISTINCT FROM OLD.mime_type OR NEW.renderer_version IS DISTINCT FROM OLD.renderer_version
     OR NEW.metadata::text IS DISTINCT FROM OLD.metadata::text OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.storage_key <> 'proposal-artifacts/' || OLD.tenant_id::text || '/' || OLD.content_hash THEN
    RAISE EXCEPTION 'Proposal versions, artifacts, request receipts and audit events are immutable evidence';
  END IF;
  legacy_bytes := decode(OLD.content_base64, 'base64');
  IF encode(sha256(legacy_bytes), 'hex') <> OLD.content_hash OR NEW.byte_size <> octet_length(legacy_bytes) THEN
    RAISE EXCEPTION 'Proposal versions, artifacts, request receipts and audit events are immutable evidence';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposal_artifacts_offload_only BEFORE UPDATE ON proposal_artifacts FOR EACH ROW EXECUTE FUNCTION apex_guard_proposal_artifact_update();
