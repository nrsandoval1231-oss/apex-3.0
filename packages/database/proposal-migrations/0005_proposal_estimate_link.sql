ALTER TABLE "proposal_versions" ADD COLUMN "estimate_id" uuid;--> statement-breakpoint
ALTER TABLE "proposal_versions" ADD COLUMN "estimate_digest" text;--> statement-breakpoint
ALTER TABLE "proposal_versions" ADD COLUMN "priced" boolean GENERATED ALWAYS AS ((snapshot #>> '{source,financial,status}') = 'available' and (snapshot #>> '{source,pricing,status}') = 'available') STORED;--> statement-breakpoint
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_estimate_fk" FOREIGN KEY ("tenant_id","estimate_id","estimate_digest") REFERENCES "public"."estimates"("tenant_id","id","digest") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_version_estimate_pair" CHECK (("proposal_versions"."estimate_id" is null) = ("proposal_versions"."estimate_digest" is null));--> statement-breakpoint
-- ===== Hand-written guard (keep this block when regenerating the migration) =====
-- A version that pins an estimate must pin one for the same opportunity. The composite
-- foreign key (tenant, estimate, digest) already proves the estimate is approved with that
-- exact digest, because only an approved estimate has a digest.
CREATE FUNCTION apex_guard_proposal_version_estimate() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.estimate_id IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM proposals p JOIN estimates e ON e.tenant_id = p.tenant_id
    WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.proposal_id
      AND e.id = NEW.estimate_id AND e.opportunity_id = p.opportunity_id AND e.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'A proposal version can pin only an approved estimate of its own opportunity';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER proposal_versions_estimate_guard BEFORE INSERT ON proposal_versions FOR EACH ROW EXECUTE FUNCTION apex_guard_proposal_version_estimate();
