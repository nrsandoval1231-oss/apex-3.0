CREATE TABLE "estimates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"content" jsonb NOT NULL,
	"confirmation_evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "estimates_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "estimates_tenant_id_opportunity_id_unique" UNIQUE("tenant_id","opportunity_id"),
	CONSTRAINT "estimate_version_positive" CHECK ("estimates"."version" > 0),
	CONSTRAINT "estimate_content_object" CHECK (jsonb_typeof("estimates"."content") = 'object'),
	CONSTRAINT "estimate_evidence_object" CHECK (jsonb_typeof("estimates"."confirmation_evidence") = 'object')
);
--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_tenant_id_opportunity_id_leads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_tenant_id_updated_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;