CREATE TABLE "accounting_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"source" text NOT NULL,
	"external_invoice_id" text NOT NULL,
	"status" text NOT NULL,
	"total_minor" integer NOT NULL,
	"paid_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounting_receipts_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "accounting_receipt_source" CHECK ("accounting_receipts"."source" in ('quickbooks','fake')),
	CONSTRAINT "accounting_receipt_invoice" CHECK (length(trim("accounting_receipts"."external_invoice_id")) between 1 and 160),
	CONSTRAINT "accounting_receipt_status" CHECK ("accounting_receipts"."status" in ('open','paid','void')),
	CONSTRAINT "accounting_receipt_total_positive" CHECK ("accounting_receipts"."total_minor" > 0),
	CONSTRAINT "accounting_receipt_paid_nonnegative" CHECK ("accounting_receipts"."paid_minor" >= 0),
	CONSTRAINT "accounting_receipt_currency" CHECK ("accounting_receipts"."currency" in ('USD','CAD','EUR','GBP'))
);
--> statement-breakpoint
CREATE TABLE "billing_milestones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"change_order_id" uuid,
	"accounting_status" text DEFAULT 'not-requested' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_milestones_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "billing_milestones_tenant_id_contract_id_sequence_unique" UNIQUE("tenant_id","contract_id","sequence"),
	CONSTRAINT "billing_milestone_sequence_positive" CHECK ("billing_milestones"."sequence" > 0),
	CONSTRAINT "billing_milestone_kind" CHECK ("billing_milestones"."kind" in ('deposit','progress','final','change-order')),
	CONSTRAINT "billing_milestone_label" CHECK (length(trim("billing_milestones"."label")) between 1 and 200),
	CONSTRAINT "billing_milestone_amount" CHECK (("billing_milestones"."kind" = 'change-order' and "billing_milestones"."amount_minor" <> 0) or ("billing_milestones"."kind" <> 'change-order' and "billing_milestones"."amount_minor" > 0)),
	CONSTRAINT "billing_milestone_currency" CHECK ("billing_milestones"."currency" in ('USD','CAD','EUR','GBP')),
	CONSTRAINT "billing_milestone_trigger_object" CHECK (jsonb_typeof("billing_milestones"."trigger") = 'object'),
	CONSTRAINT "billing_milestone_change_order" CHECK ("billing_milestones"."kind" = 'change-order' or "billing_milestones"."change_order_id" is null),
	CONSTRAINT "billing_milestone_accounting_status" CHECK ("billing_milestones"."accounting_status" in ('not-requested','requested','unknown','verified'))
);
--> statement-breakpoint
CREATE TABLE "change_order_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"change_order_id" uuid NOT NULL,
	"line_id" text NOT NULL,
	"description" text NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_order_lines_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "change_order_lines_tenant_id_change_order_id_line_id_unique" UNIQUE("tenant_id","change_order_id","line_id"),
	CONSTRAINT "change_order_line_id" CHECK (length(trim("change_order_lines"."line_id")) between 1 and 160),
	CONSTRAINT "change_order_line_description" CHECK (length(trim("change_order_lines"."description")) between 1 and 2000),
	CONSTRAINT "change_order_line_kind" CHECK ("change_order_lines"."kind" in ('add','credit')),
	CONSTRAINT "change_order_line_amount_positive" CHECK ("change_order_lines"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "change_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"state" text NOT NULL,
	"reason" text NOT NULL,
	"delta_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"content_hash" text,
	"created_by" text NOT NULL,
	"approved_by" text,
	"customer_signer_name" text,
	"customer_accepted_at" timestamp with time zone,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_orders_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "change_orders_tenant_id_contract_id_sequence_unique" UNIQUE("tenant_id","contract_id","sequence"),
	CONSTRAINT "change_order_sequence_positive" CHECK ("change_orders"."sequence" > 0),
	CONSTRAINT "change_order_state" CHECK ("change_orders"."state" in ('draft','internal-review','approved','customer-accepted','rejected','voided')),
	CONSTRAINT "change_order_reason" CHECK (length(trim("change_orders"."reason")) between 1 and 2000),
	CONSTRAINT "change_order_delta_nonzero" CHECK ("change_orders"."delta_minor" <> 0),
	CONSTRAINT "change_order_currency" CHECK ("change_orders"."currency" in ('USD','CAD','EUR','GBP')),
	CONSTRAINT "change_order_content_hash" CHECK ("change_orders"."content_hash" is null or "change_orders"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "change_order_approver_distinct" CHECK ("change_orders"."approved_by" is null or "change_orders"."approved_by" <> "change_orders"."created_by"),
	CONSTRAINT "change_order_lock_positive" CHECK ("change_orders"."lock_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "contract_acceptances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"signer_name" text NOT NULL,
	"signer_email" text,
	"method" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"content_hash" text NOT NULL,
	"evidence_sha256" text,
	"ip_address" text,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_acceptances_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_acceptances_tenant_id_contract_id_unique" UNIQUE("tenant_id","contract_id"),
	CONSTRAINT "acceptance_signer_name" CHECK (length(trim("contract_acceptances"."signer_name")) between 1 and 200),
	CONSTRAINT "acceptance_method" CHECK ("contract_acceptances"."method" in ('click-accept','e-sign','wet-ink-upload')),
	CONSTRAINT "acceptance_content_hash" CHECK ("contract_acceptances"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "acceptance_evidence_hash" CHECK ("contract_acceptances"."evidence_sha256" is null or "contract_acceptances"."evidence_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "acceptance_evidence_required" CHECK ("contract_acceptances"."method" = 'click-accept' or "contract_acceptances"."evidence_sha256" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"total_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"terms_revision" text NOT NULL,
	"state" text DEFAULT 'pending-signature' NOT NULL,
	"executed_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"voided_by" text,
	"created_by" text NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contracts_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "contracts_tenant_id_version_id_unique" UNIQUE("tenant_id","version_id"),
	CONSTRAINT "contract_content_hash" CHECK ("contracts"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "contract_total_positive" CHECK ("contracts"."total_minor" > 0),
	CONSTRAINT "contract_currency" CHECK ("contracts"."currency" in ('USD','CAD','EUR','GBP')),
	CONSTRAINT "contract_terms_revision" CHECK (length(trim("contracts"."terms_revision")) between 1 and 160),
	CONSTRAINT "contract_state" CHECK ("contracts"."state" in ('pending-signature','executed','voided')),
	CONSTRAINT "contract_void_evidence" CHECK (("contracts"."state" = 'voided' and "contracts"."voided_at" is not null and "contracts"."voided_by" is not null and length(trim("contracts"."void_reason")) between 1 and 2000) or ("contracts"."state" <> 'voided' and "contracts"."voided_at" is null and "contracts"."voided_by" is null and "contracts"."void_reason" is null)),
	CONSTRAINT "contract_execution" CHECK ("contracts"."executed_at" is null or "contracts"."state" <> 'pending-signature'),
	CONSTRAINT "contract_lock_positive" CHECK ("contracts"."lock_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "accounting_receipts" ADD CONSTRAINT "accounting_receipts_tenant_id_milestone_id_billing_milestones_tenant_id_id_fk" FOREIGN KEY ("tenant_id","milestone_id") REFERENCES "public"."billing_milestones"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting_receipts" ADD CONSTRAINT "accounting_receipts_tenant_id_recorded_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_milestones" ADD CONSTRAINT "billing_milestones_tenant_id_contract_id_contracts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "public"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_milestones" ADD CONSTRAINT "billing_milestones_tenant_id_change_order_id_change_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","change_order_id") REFERENCES "public"."change_orders"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_tenant_id_change_order_id_change_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","change_order_id") REFERENCES "public"."change_orders"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_contract_id_contracts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "public"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_approved_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","approved_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_acceptances" ADD CONSTRAINT "contract_acceptances_tenant_id_contract_id_contracts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "public"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_acceptances" ADD CONSTRAINT "contract_acceptances_tenant_id_recorded_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_proposal_id_version_id_proposal_versions_tenant_id_proposal_id_id_fk" FOREIGN KEY ("tenant_id","proposal_id","version_id") REFERENCES "public"."proposal_versions"("tenant_id","proposal_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_created_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenant_id_voided_by_memberships_tenant_id_user_id_fk" FOREIGN KEY ("tenant_id","voided_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounting_receipts_milestone" ON "accounting_receipts" USING btree ("tenant_id","milestone_id","verified_at");--> statement-breakpoint
CREATE INDEX "billing_milestones_schedule" ON "billing_milestones" USING btree ("tenant_id","contract_id","sequence");--> statement-breakpoint
CREATE INDEX "change_order_lines_order" ON "change_order_lines" USING btree ("tenant_id","change_order_id");--> statement-breakpoint
CREATE INDEX "change_orders_contract" ON "change_orders" USING btree ("tenant_id","contract_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "contracts_live_per_proposal" ON "contracts" USING btree ("tenant_id","proposal_id") WHERE "contracts"."state" <> 'voided';--> statement-breakpoint
CREATE INDEX "contracts_version" ON "contracts" USING btree ("tenant_id","version_id");--> statement-breakpoint
CREATE FUNCTION apex_reject_contract_evidence_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Contract acceptances, change-order lines and accounting receipts are immutable evidence';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER contract_acceptances_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON contract_acceptances FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER change_order_lines_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON change_order_lines FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER accounting_receipts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON accounting_receipts FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER contracts_no_delete BEFORE DELETE OR TRUNCATE ON contracts FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER change_orders_no_delete BEFORE DELETE OR TRUNCATE ON change_orders FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();
--> statement-breakpoint
CREATE TRIGGER billing_milestones_no_delete BEFORE DELETE OR TRUNCATE ON billing_milestones FOR EACH STATEMENT EXECUTE FUNCTION apex_reject_contract_evidence_change();