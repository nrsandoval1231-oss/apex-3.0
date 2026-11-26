import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { leads, memberships, tenants } from "./schema";
import { designRevisions, designs } from "./schema-design";
import { designerEstimates } from "./schema-designer-estimates";

/**
 * Priced estimates. `content` is the digest-pinned EstimateContent from @apex/domain; a
 * draft is edited in place under optimistic `lock_version`, an approved row is immutable
 * (trigger) and any later change is a new revision row that supersedes it.
 */
export const estimates = pgTable(
  "estimates",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    opportunityId: uuid("opportunity_id").notNull(),
    /** Series identity, shared by every revision of one estimate. */
    estimateKey: uuid("estimate_key").notNull(),
    revision: integer("revision").notNull(),
    status: text("status").notNull().default("draft"),
    lockVersion: integer("lock_version").notNull().default(1),
    designId: uuid("design_id"),
    designRevisionId: uuid("design_revision_id"),
    designRevision: integer("design_revision"),
    designerEstimateId: uuid("designer_estimate_id"),
    content: jsonb("content").notNull().$type<Record<string, unknown>>(),
    digest: text("digest"),
    totals: jsonb("totals").$type<Record<string, unknown> | null>(),
    supersedesId: uuid("supersedes_id"),
    supersedesDigest: text("supersedes_digest"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    approvedBy: text("approved_by"),
    approverRole: text("approver_role"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    selfApproved: boolean("self_approved").notNull().default(false),
    quantitiesReviewed: boolean("quantities_reviewed"),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("estimates_tenant_id_id_unique").on(t.tenantId, t.id),
    unique("estimates_tenant_id_id_digest_unique").on(
      t.tenantId,
      t.id,
      t.digest,
    ),
    unique("estimates_key_revision").on(t.tenantId, t.estimateKey, t.revision),
    unique("estimates_idempotency").on(t.tenantId, t.idempotencyKey),
    uniqueIndex("estimates_one_open_draft")
      .on(t.tenantId, t.estimateKey)
      .where(sql`${t.status} = 'draft'`),
    foreignKey({
      name: "estimates_opportunity_fk",
      columns: [t.tenantId, t.opportunityId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
    foreignKey({
      name: "estimates_design_fk",
      columns: [t.tenantId, t.designId],
      foreignColumns: [designs.tenantId, designs.id],
    }),
    foreignKey({
      name: "estimates_design_revision_fk",
      columns: [t.tenantId, t.designRevisionId],
      foreignColumns: [designRevisions.tenantId, designRevisions.id],
    }),
    foreignKey({
      name: "estimates_designer_estimate_fk",
      columns: [t.tenantId, t.designerEstimateId],
      foreignColumns: [designerEstimates.tenantId, designerEstimates.id],
    }),
    foreignKey({
      name: "estimates_supersedes_fk",
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: "estimates_created_by_fk",
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      name: "estimates_updated_by_fk",
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      name: "estimates_approved_by_fk",
      columns: [t.tenantId, t.approvedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("estimates_opportunity").on(t.tenantId, t.opportunityId, t.createdAt),
    check(
      "estimates_revision_positive",
      sql`${t.revision} > 0 and ${t.lockVersion} > 0`,
    ),
    check("estimates_status", sql`${t.status} in ('draft','approved')`),
    check(
      "estimates_content_object",
      sql`jsonb_typeof(${t.content}) = 'object'`,
    ),
    check(
      "estimates_digest_hex",
      sql`${t.digest} is null or ${t.digest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "estimates_supersedes_digest_hex",
      sql`${t.supersedesDigest} is null or ${t.supersedesDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check("estimates_request_hash", sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "estimates_design_pin_together",
      sql`(${t.designId} is null) = (${t.designRevisionId} is null) and (${t.designId} is null) = (${t.designerEstimateId} is null) and (${t.designId} is null) = (${t.designRevision} is null)`,
    ),
    check(
      "estimates_approval_complete",
      sql`(${t.status} = 'draft' and ${t.digest} is null and ${t.totals} is null and ${t.approvedBy} is null and ${t.approvedAt} is null and ${t.approverRole} is null and ${t.quantitiesReviewed} is null and ${t.selfApproved} = false) or (${t.status} = 'approved' and ${t.digest} is not null and ${t.totals} is not null and ${t.approvedBy} is not null and ${t.approvedAt} is not null and ${t.approverRole} in ('admin','manager') and ${t.quantitiesReviewed} is not null)`,
    ),
    check(
      "estimates_supersedes_pair",
      sql`(${t.supersedesId} is null) = (${t.supersedesDigest} is null)`,
    ),
  ],
);

/** Relational projection of the lines in `estimates.content`; never the digest authority. */
export const estimateLines = pgTable(
  "estimate_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    estimateId: uuid("estimate_id").notNull(),
    lineId: text("line_id").notNull(),
    position: integer("position").notNull(),
    scopeId: text("scope_id").notNull(),
    kind: text("kind").notNull(),
    description: text("description").notNull(),
    quantityCode: text("quantity_code"),
    quantity: text("quantity"),
    unit: text("unit"),
    priceKind: text("price_kind"),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }),
    extendedCents: bigint("extended_cents", { mode: "number" }),
    basisReference: text("basis_reference"),
  },
  (t) => [
    unique("estimate_lines_tenant_estimate_line").on(
      t.tenantId,
      t.estimateId,
      t.lineId,
    ),
    foreignKey({
      name: "estimate_lines_estimate_fk",
      columns: [t.tenantId, t.estimateId],
      foreignColumns: [estimates.tenantId, estimates.id],
    }),
    index("estimate_lines_estimate").on(t.tenantId, t.estimateId, t.position),
    check(
      "estimate_lines_kind",
      sql`${t.kind} in ('direct','allowance','tax')`,
    ),
    check(
      "estimate_lines_money",
      sql`(${t.extendedCents} is null or ${t.extendedCents} >= 0) and (${t.unitPriceCents} is null or ${t.unitPriceCents} >= 0)`,
    ),
  ],
);

/** Append-only audit of every estimate change, with actor and the digest it pinned. */
export const estimateEvents = pgTable(
  "estimate_events",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    estimateId: uuid("estimate_id").notNull(),
    actorId: text("actor_id").notNull(),
    eventType: text("event_type").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("estimate_events_idempotency").on(t.tenantId, t.idempotencyKey),
    foreignKey({
      name: "estimate_events_estimate_fk",
      columns: [t.tenantId, t.estimateId],
      foreignColumns: [estimates.tenantId, estimates.id],
    }),
    foreignKey({
      name: "estimate_events_actor_fk",
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("estimate_events_history").on(t.tenantId, t.estimateId, t.createdAt),
    check(
      "estimate_events_type",
      sql`${t.eventType} in ('created','edited','repinned','approved','revised')`,
    ),
    check(
      "estimate_events_key",
      sql`length(trim(${t.idempotencyKey})) between 1 and 160`,
    ),
    check("estimate_events_hash", sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "estimate_events_payload",
      sql`jsonb_typeof(${t.payload}) = 'object'`,
    ),
  ],
);
