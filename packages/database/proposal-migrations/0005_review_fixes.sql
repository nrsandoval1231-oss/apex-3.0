ALTER TABLE "accounting_receipts" ADD COLUMN "document_type" text;--> statement-breakpoint
ALTER TABLE "change_orders" ADD COLUMN "idempotency_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "change_orders" ADD COLUMN "request_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key");--> statement-breakpoint
ALTER TABLE "accounting_receipts" ADD CONSTRAINT "accounting_receipt_document_type" CHECK ("accounting_receipts"."document_type" is null or "accounting_receipts"."document_type" in ('invoice','credit-memo'));