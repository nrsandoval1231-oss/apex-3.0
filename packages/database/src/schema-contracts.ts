import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  bigint,
  boolean,
  date,
  unique,
  uniqueIndex,
  foreignKey,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { customers, leads, memberships, projects, tenants } from "./schema";
import { proposals, proposalVersions } from "./schema-proposals";

// COMMERCIAL ledger (packages/database/proposal-migrations). Core tables never reference these.
// Like schema-proposals.ts this file is deliberately NOT exported from index.ts: the core drizzle
// config reads index.ts and must not generate commercial tables into the core ledger.
// NOTE: migration 0003 also widens proposals.status to allow 'contracted' by hand-written SQL (the
// declaration in schema-proposals.ts is deliberately left untouched to avoid churn in that file).

/**
 * One executed construction contract per accepted origin. The pinned proposal version (id AND content
 * hash) is the evidence of scope and price; nothing here copies or edits it. Only `status` and its
 * lock may change after insert (guarded by trigger).
 */
export const contracts = pgTable(
  "contracts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    contractNumber: text("contract_number").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    proposalVersionId: uuid("proposal_version_id").notNull(),
    proposalContentHash: text("proposal_content_hash").notNull(),
    /** Readiness label when recorded: a priced preliminary version may be contracted. */
    proposalReadiness: text("proposal_readiness").notNull(),
    opportunityId: uuid("opportunity_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    currency: text("currency").notNull(),
    /** Denormalised from the pinned version's customer document and verified against it by trigger. */
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    status: text("status").notNull().default("executed"),
    lockVersion: integer("lock_version").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.id, t.proposalVersionId, t.proposalContentHash),
    unique().on(t.tenantId, t.contractNumber),
    // One accepted origin: a proposal (and therefore its exact version) can be contracted once.
    unique().on(t.tenantId, t.proposalId),
    unique().on(t.tenantId, t.proposalVersionId),
    // An opportunity carries one live contract; later scope changes are change orders.
    uniqueIndex("contracts_one_live_per_opportunity")
      .on(t.tenantId, t.opportunityId)
      .where(sql`${t.status} in ('executed','completed')`),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.proposalVersionId],
      foreignColumns: [
        proposalVersions.tenantId,
        proposalVersions.proposalId,
        proposalVersions.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.customerId],
      foreignColumns: [proposals.tenantId, proposals.id, proposals.customerId],
    }),
    foreignKey({
      columns: [t.tenantId, t.opportunityId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("contracts_customer").on(t.tenantId, t.customerId),
    check(
      "contract_status",
      sql`${t.status} in ('executed','completed','terminated')`,
    ),
    check(
      "contract_readiness",
      sql`${t.proposalReadiness} in ('ready','preliminary')`,
    ),
    check("contract_hash", sql`${t.proposalContentHash} ~ '^[0-9a-f]{64}$'`),
    check("contract_currency", sql`${t.currency} in ('USD','CAD','EUR','GBP')`),
    check("contract_total", sql`${t.totalMinor} >= 0`),
    check(
      "contract_number",
      sql`length(trim(${t.contractNumber})) between 1 and 40`,
    ),
    check("contract_lock_positive", sql`${t.lockVersion} > 0`),
  ],
);

/** Append-only evidence that an executed contract exists outside Apex. Never updated or deleted. */
export const contractAcceptances = pgTable(
  "contract_acceptances",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    proposalVersionId: uuid("proposal_version_id").notNull(),
    proposalContentHash: text("proposal_content_hash").notNull(),
    signerName: text("signer_name").notNull(),
    signerRole: text("signer_role").notNull(),
    method: text("method").notNull(),
    executedOn: date("executed_on").notNull(),
    documentReference: text("document_reference").notNull(),
    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    // Exactly one acceptance per contract and one per idempotency key.
    unique().on(t.tenantId, t.contractId),
    unique().on(t.tenantId, t.idempotencyKey),
    foreignKey({
      columns: [
        t.tenantId,
        t.contractId,
        t.proposalVersionId,
        t.proposalContentHash,
      ],
      foreignColumns: [
        contracts.tenantId,
        contracts.id,
        contracts.proposalVersionId,
        contracts.proposalContentHash,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.recordedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check("acceptance_hash", sql`${t.proposalContentHash} ~ '^[0-9a-f]{64}$'`),
    check("acceptance_request_hash", sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "acceptance_key",
      sql`length(trim(${t.idempotencyKey})) between 1 and 160`,
    ),
    check(
      "acceptance_signer_name",
      sql`length(trim(${t.signerName})) between 1 and 200`,
    ),
    check(
      "acceptance_signer_role",
      sql`${t.signerRole} in ('owner','co-owner','authorized-representative')`,
    ),
    check(
      "acceptance_method",
      sql`${t.method} in ('wet-signature','external-e-sign','recorded-by-staff')`,
    ),
    check(
      "acceptance_document_reference",
      sql`length(trim(${t.documentReference})) between 1 and 500`,
    ),
    check(
      "acceptance_notes",
      sql`${t.notes} is null or length(${t.notes}) <= 4000`,
    ),
    check("acceptance_executed_on", sql`${t.executedOn} >= date '2000-01-01'`),
  ],
);

/**
 * The contracted unit of work. A job is linked to, but distinct from, its execution project.
 * Both are created in one transaction with the contract; each can exist once per contract.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    projectId: uuid("project_id").notNull(),
    jobNumber: text("job_number").notNull(),
    status: text("status").notNull().default("contracted"),
    lockVersion: integer("lock_version").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.jobNumber),
    // A second job for the same contract, or a project shared by two jobs, is impossible.
    unique().on(t.tenantId, t.contractId),
    unique("jobs_project_id_unique").on(t.projectId),
    foreignKey({
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contracts.tenantId, contracts.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "job_status",
      sql`${t.status} in ('contracted','in-progress','on-hold','completed','cancelled')`,
    ),
    check("job_lock_positive", sql`${t.lockVersion} > 0`),
    check("job_number", sql`length(trim(${t.jobNumber})) between 1 and 40`),
  ],
);

/**
 * Proposed/decided scope-and-price deltas against a job. Content is immutable from insert; the only
 * permitted change is a single draft -> approved|rejected decision. They never mutate the contract or
 * the issued proposal version; the adjusted contract value is a read model over approved deltas.
 * No pricing engine exists: the amount is staff-entered and must cite its source document.
 */
export const changeOrders = pgTable(
  "change_orders",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    jobId: uuid("job_id").notNull(),
    sequence: integer("sequence").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    priceDeltaMinor: bigint("price_delta_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    sourceReference: text("source_reference").notNull(),
    status: text("status").notNull().default("draft"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    /** An admin approved their own proposal as a recorded owner exception (managers never can). */
    selfApproved: boolean("self_approved").notNull().default(false),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.jobId, t.sequence),
    unique().on(t.tenantId, t.idempotencyKey),
    foreignKey({
      columns: [t.tenantId, t.jobId],
      foreignColumns: [jobs.tenantId, jobs.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      columns: [t.tenantId, t.decidedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("change_orders_job").on(t.tenantId, t.jobId, t.sequence),
    check(
      "change_order_status",
      sql`${t.status} in ('draft','approved','rejected')`,
    ),
    check(
      "change_order_decision",
      sql`(${t.status} = 'draft') = (${t.decidedBy} is null and ${t.decidedAt} is null)`,
    ),
    check("change_order_sequence", sql`${t.sequence} > 0`),
    check(
      "change_order_title",
      sql`length(trim(${t.title})) between 1 and 200`,
    ),
    check(
      "change_order_description",
      sql`length(trim(${t.description})) between 1 and 4000`,
    ),
    check(
      "change_order_source",
      sql`length(trim(${t.sourceReference})) between 1 and 500`,
    ),
    check(
      "change_order_amount",
      sql`${t.priceDeltaMinor} between -100000000000 and 100000000000`,
    ),
    check(
      "change_order_currency",
      sql`${t.currency} in ('USD','CAD','EUR','GBP')`,
    ),
    check(
      "change_order_key",
      sql`length(trim(${t.idempotencyKey})) between 1 and 160`,
    ),
    check(
      "change_order_request_hash",
      sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "change_order_note",
      sql`${t.decisionNote} is null or length(${t.decisionNote}) <= 2000`,
    ),
  ],
);
