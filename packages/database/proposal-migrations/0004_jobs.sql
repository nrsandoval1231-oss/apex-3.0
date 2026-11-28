CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"property_id" uuid,
	"project_id" uuid NOT NULL,
	"status" text DEFAULT 'pending-schedule' NOT NULL,
	"contract_total_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "jobs_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "jobs_tenant_id_contract_id_unique" UNIQUE("tenant_id","contract_id"),
	CONSTRAINT "jobs_tenant_id_project_id_unique" UNIQUE("tenant_id","project_id"),
	CONSTRAINT "jobs_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "job_content_hash" CHECK ("jobs"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "job_status" CHECK ("jobs"."status" in ('pending-schedule','scheduled','in-progress','on-hold','substantially-complete','closed','cancelled')),
	CONSTRAINT "job_contract_total_positive" CHECK ("jobs"."contract_total_minor" > 0),
	CONSTRAINT "job_currency" CHECK ("jobs"."currency" in ('USD','CAD','EUR','GBP')),
	CONSTRAINT "job_idempotency_key" CHECK (length(trim("jobs"."idempotency_key")) between 1 and 160),
	CONSTRAINT "job_lock_positive" CHECK ("jobs"."lock_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_contract_id_contracts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "public"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_proposal_id_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_customer_id_customers_tenant_id_id_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_property_id_properties_tenant_id_id_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_project_id_projects_tenant_id_id_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jobs_tenant_status" ON "jobs" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE TRIGGER jobs_no_delete BEFORE DELETE OR TRUNCATE ON jobs FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();