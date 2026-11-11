CREATE TABLE "marketing_approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"content_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"asset_hashes" jsonb NOT NULL,
	"actor_id" text NOT NULL,
	"decision" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_approval_decision" CHECK ("marketing_approvals"."decision" in ('approved','rejected'))
);
--> statement-breakpoint
CREATE TABLE "marketing_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"division" text NOT NULL,
	"source_url" text NOT NULL,
	"sha256" text NOT NULL,
	"rights" text NOT NULL,
	"consent" boolean NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_assets_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "marketing_asset_division" CHECK ("marketing_assets"."division" in ('designer-pools','concrete-coating','design-renovation')),
	CONSTRAINT "marketing_asset_rights" CHECK ("marketing_assets"."rights" in ('owned','licensed','concept')),
	CONSTRAINT "marketing_asset_sha" CHECK ("marketing_assets"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "marketing_campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"division" text NOT NULL,
	"objective" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_campaigns_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "marketing_campaign_division" CHECK ("marketing_campaigns"."division" in ('designer-pools','concrete-coating','design-renovation'))
);
--> statement-breakpoint
CREATE TABLE "marketing_commands" (
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_commands_tenant_id_key_pk" PRIMARY KEY("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE "marketing_contents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid,
	"title" text NOT NULL,
	"division" text NOT NULL,
	"format" text NOT NULL,
	"caption" text NOT NULL,
	"headline" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"current_revision_id" uuid NOT NULL,
	"scheduled_at" timestamp with time zone,
	"channel" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_contents_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "marketing_content_division" CHECK ("marketing_contents"."division" in ('designer-pools','concrete-coating','design-renovation')),
	CONSTRAINT "marketing_content_format" CHECK ("marketing_contents"."format" in ('static','carousel','reel')),
	CONSTRAINT "marketing_content_status" CHECK ("marketing_contents"."status" in ('draft','in_review','approved','scheduled','rejected')),
	CONSTRAINT "marketing_content_version" CHECK ("marketing_contents"."version" > 0),
	CONSTRAINT "marketing_content_channel" CHECK ("marketing_contents"."channel" is null or "marketing_contents"."channel" in ('instagram','facebook')),
	CONSTRAINT "marketing_content_schedule" CHECK (("marketing_contents"."status" = 'scheduled') = ("marketing_contents"."scheduled_at" is not null and "marketing_contents"."channel" is not null))
);
--> statement-breakpoint
CREATE TABLE "marketing_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"event_type" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marketing_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"content_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"asset_hashes" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_revisions_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "marketing_revisions_tenant_id_content_id_version_unique" UNIQUE("tenant_id","content_id","version"),
	CONSTRAINT "marketing_revisions_tenant_id_content_id_id_unique" UNIQUE("tenant_id","content_id","id"),
	CONSTRAINT "marketing_revision_version" CHECK ("marketing_revisions"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "marketing_approvals" ADD CONSTRAINT "marketing_approvals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_approvals" ADD CONSTRAINT "marketing_approvals_tenant_id_content_id_marketing_contents_tenant_id_id_fk" FOREIGN KEY ("tenant_id","content_id") REFERENCES "public"."marketing_contents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_approvals" ADD CONSTRAINT "marketing_approvals_tenant_id_content_id_revision_id_marketing_revisions_tenant_id_content_id_id_fk" FOREIGN KEY ("tenant_id","content_id","revision_id") REFERENCES "public"."marketing_revisions"("tenant_id","content_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_approvals" ADD CONSTRAINT "marketing_approvals_tenant_id_actor_id_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_assets" ADD CONSTRAINT "marketing_assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_assets" ADD CONSTRAINT "marketing_assets_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_campaigns" ADD CONSTRAINT "marketing_campaigns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_campaigns" ADD CONSTRAINT "marketing_campaigns_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_commands" ADD CONSTRAINT "marketing_commands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_contents" ADD CONSTRAINT "marketing_contents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_contents" ADD CONSTRAINT "marketing_contents_tenant_id_campaign_id_marketing_campaigns_tenant_id_id_fk" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "public"."marketing_campaigns"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_contents" ADD CONSTRAINT "marketing_contents_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_tenant_id_actor_id_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_revisions" ADD CONSTRAINT "marketing_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_revisions" ADD CONSTRAINT "marketing_revisions_tenant_id_content_id_marketing_contents_tenant_id_id_fk" FOREIGN KEY ("tenant_id","content_id") REFERENCES "public"."marketing_contents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_revisions" ADD CONSTRAINT "marketing_revisions_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_events_timeline" ON "marketing_events" USING btree ("tenant_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
-- Custom evidence protections and the deferred cycle are intentionally SQL-owned.
-- Drizzle snapshots describe declarative tables; PostgreSQL enforces these invariants.
CREATE FUNCTION marketing_immutable_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'marketing evidence is immutable'; END $$;
--> statement-breakpoint
CREATE TRIGGER marketing_revisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON marketing_revisions FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
--> statement-breakpoint
CREATE TRIGGER marketing_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON marketing_events FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
--> statement-breakpoint
CREATE TRIGGER marketing_approvals_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON marketing_approvals FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
--> statement-breakpoint
CREATE TRIGGER marketing_assets_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON marketing_assets FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
--> statement-breakpoint
CREATE TRIGGER marketing_commands_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON marketing_commands FOR EACH STATEMENT EXECUTE FUNCTION marketing_immutable_row();
--> statement-breakpoint
ALTER TABLE marketing_contents ADD CONSTRAINT marketing_current_revision_fk
 FOREIGN KEY (tenant_id,id,current_revision_id) REFERENCES marketing_revisions(tenant_id,content_id,id)
 DEFERRABLE INITIALLY DEFERRED;
