CREATE TABLE "automation_claim_receipts" (
	"tenant_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"job_id" uuid,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_claim_receipts_pk" PRIMARY KEY("tenant_id","request_hash"),
	CONSTRAINT "automation_claim_receipts_hash" CHECK ("automation_claim_receipts"."request_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "automation_job_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"event" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"payload_digest" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"worker_id" text,
	"lease_token" uuid,
	"claimed_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_jobs_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "automation_jobs_tenant_idempotency" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "automation_jobs_kind" CHECK ("automation_jobs"."kind" in ('competitor_intelligence','weekly_planning','production','quality_review','approval_notification','meta_publish','performance_snapshot')),
	CONSTRAINT "automation_jobs_status" CHECK ("automation_jobs"."status" in ('queued','running','succeeded','failed','blocked')),
	CONSTRAINT "automation_jobs_attempts" CHECK ("automation_jobs"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "automation_claim_receipts" ADD CONSTRAINT "automation_claim_receipts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_claim_receipts" ADD CONSTRAINT "automation_claim_receipts_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."automation_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_job_events" ADD CONSTRAINT "automation_job_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_job_events" ADD CONSTRAINT "automation_job_events_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."automation_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_jobs" ADD CONSTRAINT "automation_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_job_events_job" ON "automation_job_events" USING btree ("tenant_id","job_id","created_at");--> statement-breakpoint
CREATE INDEX "automation_jobs_claimable" ON "automation_jobs" USING btree ("tenant_id","status","created_at");
--> statement-breakpoint
CREATE FUNCTION prevent_automation_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'automation job events and claim receipts are immutable append-only evidence'; END $$;
--> statement-breakpoint
CREATE TRIGGER automation_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON automation_job_events FOR EACH STATEMENT EXECUTE FUNCTION prevent_automation_event_mutation();
--> statement-breakpoint
CREATE TRIGGER automation_claims_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON automation_claim_receipts FOR EACH STATEMENT EXECUTE FUNCTION prevent_automation_event_mutation();
