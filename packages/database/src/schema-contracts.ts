import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  boolean,
  jsonb,
  unique,
  uniqueIndex,
  foreignKey,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import {
  customers,
  memberships,
  projects,
  properties,
  tenants,
} from "./schema";
import { proposalVersions } from "./schema-proposals";

/** A contract binds one immutable proposal version and stays tenant-scoped to that proposal. */
export const contracts = pgTable(
  "contracts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    contentHash: text("content_hash").notNull(),
    totalMinor: integer("total_minor").notNull(),
    currency: text("currency").notNull(),
    termsRevision: text("terms_revision").notNull(),
    state: text("state").notNull().default("pending-signature"),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    voidedBy: text("voided_by"),
    createdBy: text("created_by").notNull(),
    lockVersion: integer("lock_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.versionId),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.versionId],
      foreignColumns: [
        proposalVersions.tenantId,
        proposalVersions.proposalId,
        proposalVersions.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      columns: [t.tenantId, t.voidedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    uniqueIndex("contracts_live_per_proposal")
      .on(t.tenantId, t.proposalId)
      .where(sql`${t.state} <> 'voided'`),
    index("contracts_version").on(t.tenantId, t.versionId),
    check("contract_content_hash", sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check("contract_total_positive", sql`${t.totalMinor} > 0`),
    check("contract_currency", sql`${t.currency} in ('USD','CAD','EUR','GBP')`),
    check(
      "contract_terms_revision",
      sql`length(trim(${t.termsRevision})) between 1 and 160`,
    ),
    check(
      "contract_state",
      sql`${t.state} in ('pending-signature','executed','voided')`,
    ),
    check(
      "contract_void_evidence",
      sql`(${t.state} = 'voided' and ${t.voidedAt} is not null and ${t.voidedBy} is not null and length(trim(${t.voidReason})) between 1 and 2000) or (${t.state} <> 'voided' and ${t.voidedAt} is null and ${t.voidedBy} is null and ${t.voidReason} is null)`,
    ),
    check(
      "contract_execution",
      sql`${t.executedAt} is null or ${t.state} <> 'pending-signature'`,
    ),
    check("contract_lock_positive", sql`${t.lockVersion} > 0`),
  ],
);

/** Immutable signature evidence. One acceptance per contract, never rewritten. */
export const contractAcceptances = pgTable(
  "contract_acceptances",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    signerName: text("signer_name").notNull(),
    signerEmail: text("signer_email"),
    method: text("method").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull(),
    contentHash: text("content_hash").notNull(),
    evidenceSha256: text("evidence_sha256"),
    ipAddress: text("ip_address"),
    recordedBy: text("recorded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.contractId),
    foreignKey({
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contracts.tenantId, contracts.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.recordedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "acceptance_signer_name",
      sql`length(trim(${t.signerName})) between 1 and 200`,
    ),
    check(
      "acceptance_method",
      sql`${t.method} in ('click-accept','e-sign','wet-ink-upload')`,
    ),
    check("acceptance_content_hash", sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "acceptance_evidence_hash",
      sql`${t.evidenceSha256} is null or ${t.evidenceSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "acceptance_evidence_required",
      sql`${t.method} = 'click-accept' or ${t.evidenceSha256} is not null`,
    ),
  ],
);

/** Change orders are per-contract, sequentially numbered and never renumber. */
export const changeOrders = pgTable(
  "change_orders",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    sequence: integer("sequence").notNull(),
    state: text("state").notNull(),
    reason: text("reason").notNull(),
    deltaMinor: integer("delta_minor").notNull(),
    currency: text("currency").notNull(),
    contentHash: text("content_hash"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdBy: text("created_by").notNull(),
    approvedBy: text("approved_by"),
    selfApproved: boolean("self_approved").notNull().default(false),
    customerSignerName: text("customer_signer_name"),
    customerAcceptedAt: timestamp("customer_accepted_at", {
      withTimezone: true,
    }),
    lockVersion: integer("lock_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.idempotencyKey),
    unique().on(t.tenantId, t.contractId, t.sequence),
    foreignKey({
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contracts.tenantId, contracts.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      columns: [t.tenantId, t.approvedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("change_orders_contract").on(t.tenantId, t.contractId, t.sequence),
    check("change_order_sequence_positive", sql`${t.sequence} > 0`),
    check(
      "change_order_state",
      sql`${t.state} in ('draft','internal-review','approved','customer-accepted','rejected','voided')`,
    ),
    check(
      "change_order_reason",
      sql`length(trim(${t.reason})) between 1 and 2000`,
    ),
    check("change_order_delta_nonzero", sql`${t.deltaMinor} <> 0`),
    check(
      "change_order_currency",
      sql`${t.currency} in ('USD','CAD','EUR','GBP')`,
    ),
    check(
      "change_order_content_hash",
      sql`${t.contentHash} is null or ${t.contentHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "change_order_approver_distinct",
      sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.createdBy} or ${t.selfApproved}`,
    ),
    check(
      "change_order_self_approved_own",
      sql`not ${t.selfApproved} or (${t.approvedBy} is not null and ${t.approvedBy} = ${t.createdBy} and ${t.state} in ('approved','customer-accepted','voided'))`,
    ),
    check("change_order_lock_positive", sql`${t.lockVersion} > 0`),
  ],
);

/** Immutable priced lines of a change order; the delta must equal their signed sum. */
export const changeOrderLines = pgTable(
  "change_order_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    changeOrderId: uuid("change_order_id").notNull(),
    lineId: text("line_id").notNull(),
    description: text("description").notNull(),
    kind: text("kind").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.changeOrderId, t.lineId),
    foreignKey({
      columns: [t.tenantId, t.changeOrderId],
      foreignColumns: [changeOrders.tenantId, changeOrders.id],
    }),
    index("change_order_lines_order").on(t.tenantId, t.changeOrderId),
    check(
      "change_order_line_id",
      sql`length(trim(${t.lineId})) between 1 and 160`,
    ),
    check(
      "change_order_line_description",
      sql`length(trim(${t.description})) between 1 and 2000`,
    ),
    check("change_order_line_kind", sql`${t.kind} in ('add','credit')`),
    check("change_order_line_amount_positive", sql`${t.amountMinor} > 0`),
  ],
);

/** Billing schedule for an executed contract; change-order milestones point at their order. */
export const billingMilestones = pgTable(
  "billing_milestones",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    sequence: integer("sequence").notNull(),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    trigger: jsonb("trigger").notNull().$type<Record<string, unknown>>(),
    changeOrderId: uuid("change_order_id"),
    accountingStatus: text("accounting_status")
      .notNull()
      .default("not-requested"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.contractId, t.sequence),
    foreignKey({
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contracts.tenantId, contracts.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.changeOrderId],
      foreignColumns: [changeOrders.tenantId, changeOrders.id],
    }),
    index("billing_milestones_schedule").on(
      t.tenantId,
      t.contractId,
      t.sequence,
    ),
    check("billing_milestone_sequence_positive", sql`${t.sequence} > 0`),
    check(
      "billing_milestone_kind",
      sql`${t.kind} in ('deposit','progress','final','change-order')`,
    ),
    check(
      "billing_milestone_label",
      sql`length(trim(${t.label})) between 1 and 200`,
    ),
    check(
      "billing_milestone_amount",
      sql`(${t.kind} = 'change-order' and ${t.amountMinor} <> 0) or (${t.kind} <> 'change-order' and ${t.amountMinor} > 0)`,
    ),
    check(
      "billing_milestone_currency",
      sql`${t.currency} in ('USD','CAD','EUR','GBP')`,
    ),
    check(
      "billing_milestone_trigger_object",
      sql`jsonb_typeof(${t.trigger}) = 'object'`,
    ),
    check(
      "billing_milestone_change_order",
      sql`${t.kind} = 'change-order' or ${t.changeOrderId} is null`,
    ),
    check(
      "billing_milestone_accounting_status",
      sql`${t.accountingStatus} in ('not-requested','requested','unknown','verified')`,
    ),
  ],
);

/** Immutable accounting snapshots received from the external ledger. */
export const accountingReceipts = pgTable(
  "accounting_receipts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    milestoneId: uuid("milestone_id").notNull(),
    source: text("source").notNull(),
    externalInvoiceId: text("external_invoice_id").notNull(),
    status: text("status").notNull(),
    totalMinor: integer("total_minor").notNull(),
    paidMinor: integer("paid_minor").notNull(),
    currency: text("currency").notNull(),
    documentType: text("document_type"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull(),
    recordedBy: text("recorded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.milestoneId],
      foreignColumns: [billingMilestones.tenantId, billingMilestones.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.recordedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("accounting_receipts_milestone").on(
      t.tenantId,
      t.milestoneId,
      t.verifiedAt,
    ),
    check(
      "accounting_receipt_source",
      sql`${t.source} in ('quickbooks','fake')`,
    ),
    check(
      "accounting_receipt_invoice",
      sql`length(trim(${t.externalInvoiceId})) between 1 and 160`,
    ),
    check(
      "accounting_receipt_status",
      sql`${t.status} in ('open','paid','void')`,
    ),
    check("accounting_receipt_total_positive", sql`${t.totalMinor} > 0`),
    check("accounting_receipt_paid_nonnegative", sql`${t.paidMinor} >= 0`),
    check(
      "accounting_receipt_currency",
      sql`${t.currency} in ('USD','CAD','EUR','GBP')`,
    ),
    check(
      "accounting_receipt_document_type",
      sql`${t.documentType} is null or ${t.documentType} in ('invoice','credit-memo')`,
    ),
  ],
);

/**
 * A job is created from exactly one executed contract and pins the accepted
 * proposal version so later revisions cannot alter issued work. Exactly one
 * job exists per contract, project and idempotency key within a tenant.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    contractId: uuid("contract_id").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    contentHash: text("content_hash").notNull(),
    customerId: uuid("customer_id").notNull(),
    propertyId: uuid("property_id"),
    projectId: uuid("project_id").notNull(),
    status: text("status").notNull().default("pending-schedule"),
    contractTotalMinor: integer("contract_total_minor").notNull(),
    currency: text("currency").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockVersion: integer("lock_version").notNull().default(1),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.contractId),
    unique().on(t.tenantId, t.projectId),
    unique().on(t.tenantId, t.idempotencyKey),
    foreignKey({
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contracts.tenantId, contracts.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.versionId],
      foreignColumns: [
        proposalVersions.tenantId,
        proposalVersions.proposalId,
        proposalVersions.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("jobs_tenant_status").on(t.tenantId, t.status),
    check("job_content_hash", sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "job_status",
      sql`${t.status} in ('pending-schedule','scheduled','in-progress','on-hold','substantially-complete','closed','cancelled')`,
    ),
    check("job_contract_total_positive", sql`${t.contractTotalMinor} > 0`),
    check("job_currency", sql`${t.currency} in ('USD','CAD','EUR','GBP')`),
    check(
      "job_idempotency_key",
      sql`length(trim(${t.idempotencyKey})) between 1 and 160`,
    ),
    check("job_lock_positive", sql`${t.lockVersion} > 0`),
  ],
);
