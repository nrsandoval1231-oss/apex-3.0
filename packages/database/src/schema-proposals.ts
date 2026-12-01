import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  unique,
  foreignKey,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { customers, leads, memberships, tenants } from "./schema";

/** Operational identity only. Resolved commercial evidence belongs to immutable versions. */
export const proposals = pgTable(
  "proposals",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    opportunityId: uuid("opportunity_id").notNull(),
    customerId: uuid("customer_id"),
    currentVersion: integer("current_version").notNull().default(0),
    status: text("status").notNull().default("draft"),
    lockVersion: integer("lock_version").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.id, t.customerId),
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
    index("proposals_opportunity").on(t.tenantId, t.opportunityId),
    check("proposal_version_nonnegative", sql`${t.currentVersion} >= 0`),
    check("proposal_lock_positive", sql`${t.lockVersion} > 0`),
    check(
      "proposal_status",
      sql`${t.status} in ('draft','internal-review','approved','shared','customer-review','accepted','revision-requested','declined','expired')`,
    ),
  ],
);

export const proposalVersions = pgTable(
  "proposal_versions",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").notNull().$type<Record<string, unknown>>(),
    customerDocument: jsonb("customer_document")
      .notNull()
      .$type<Record<string, unknown>>(),
    contentHash: text("content_hash").notNull(),
    readiness: text("readiness").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.proposalId, t.id),
    unique().on(t.tenantId, t.proposalId, t.version),
    foreignKey({
      columns: [t.tenantId, t.proposalId],
      foreignColumns: [proposals.tenantId, proposals.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("proposal_versions_history").on(t.tenantId, t.proposalId, t.version),
    check("proposal_version_positive", sql`${t.version} > 0`),
    check(
      "proposal_snapshot_object",
      sql`jsonb_typeof(${t.snapshot}) = 'object'`,
    ),
    check(
      "proposal_customer_document_object",
      sql`jsonb_typeof(${t.customerDocument}) = 'object'`,
    ),
    check("proposal_content_hash", sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check("proposal_readiness", sql`${t.readiness} in ('ready','preliminary')`),
  ],
);

/** Customer access is private, revocable, expiring and bound to one immutable version/customer. */
export const proposalShareGrants = pgTable(
  "proposal_share_grants",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tokenHash),
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.proposalId, t.versionId, t.id),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.versionId],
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
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check("proposal_grant_token_hash", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check("proposal_grant_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      "proposal_grant_revocation",
      sql`${t.revokedAt} is null or ${t.revokedAt} >= ${t.createdAt}`,
    ),
  ],
);

/**
 * Private artifact metadata; never expose this table through a customer projection.
 * New rows keep the bytes in object storage (content-addressed `storageKey`) and only the
 * hash/size here. `contentBase64` is retained solely for legacy rows until they are offloaded.
 */
export const proposalArtifacts = pgTable(
  "proposal_artifacts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    kind: text("kind").notNull(),
    contentHash: text("content_hash").notNull(),
    contentBase64: text("content_base64"),
    storageKey: text("storage_key"),
    byteSize: integer("byte_size"),
    mimeType: text("mime_type").notNull(),
    rendererVersion: text("renderer_version").notNull(),
    metadata: jsonb("metadata").notNull().$type<Record<string, unknown>>(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.versionId, t.kind, t.rendererVersion),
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
    check(
      "proposal_artifact_content_hash",
      sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check("proposal_artifact_kind", sql`${t.kind} in ('pdf','html')`),
    check(
      "proposal_artifact_mime",
      sql`(${t.kind} = 'pdf' and ${t.mimeType} = 'application/pdf') or (${t.kind} = 'html' and ${t.mimeType} = 'text/html')`,
    ),
    check(
      "proposal_artifact_bound",
      sql`${t.contentBase64} is null or length(${t.contentBase64}) between 1 and 8388608`,
    ),
    check(
      "proposal_artifact_base64",
      sql`${t.contentBase64} is null or (${t.contentBase64} ~ '^[A-Za-z0-9+/]*={0,2}$' and length(${t.contentBase64}) % 4 = 0)`,
    ),
    check(
      "proposal_artifact_storage_location",
      sql`(${t.contentBase64} is not null and ${t.storageKey} is null and ${t.byteSize} is null) or (${t.contentBase64} is null and ${t.storageKey} is not null and ${t.byteSize} is not null)`,
    ),
    check(
      "proposal_artifact_storage_key",
      sql`${t.storageKey} is null or ${t.storageKey} = 'proposal-artifacts/' || ${t.tenantId}::text || '/' || ${t.contentHash}`,
    ),
    check(
      "proposal_artifact_byte_size",
      sql`${t.byteSize} is null or ${t.byteSize} between 1 and 6291456`,
    ),
    check(
      "proposal_artifact_renderer",
      sql`length(trim(${t.rendererVersion})) between 1 and 160`,
    ),
    check(
      "proposal_artifact_metadata_object",
      sql`jsonb_typeof(${t.metadata}) = 'object'`,
    ),
  ],
);

export const proposalGenerationRequests = pgTable(
  "proposal_generation_requests",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.idempotencyKey),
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
    check(
      "proposal_request_key",
      sql`length(trim(${t.idempotencyKey})) between 1 and 160`,
    ),
    check("proposal_request_hash", sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/** Staff approvals, customer reviews and change requests are append-only version-pinned events. */
export const proposalEvents = pgTable(
  "proposal_events",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    actorId: text("actor_id"),
    grantId: uuid("grant_id"),
    eventType: text("event_type").notNull(),
    fromState: text("from_state"),
    toState: text("to_state"),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.idempotencyKey),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.versionId],
      foreignColumns: [
        proposalVersions.tenantId,
        proposalVersions.proposalId,
        proposalVersions.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      columns: [t.tenantId, t.proposalId, t.versionId, t.grantId],
      foreignColumns: [
        proposalShareGrants.tenantId,
        proposalShareGrants.proposalId,
        proposalShareGrants.versionId,
        proposalShareGrants.id,
      ],
    }),
    index("proposal_events_history").on(t.tenantId, t.proposalId, t.createdAt),
    check(
      "proposal_event_actor",
      sql`${t.actorId} is not null or ${t.grantId} is not null`,
    ),
    check(
      "proposal_event_key",
      sql`length(trim(${t.idempotencyKey})) between 1 and 160`,
    ),
    check("proposal_event_hash", sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "proposal_event_type",
      sql`length(trim(${t.eventType})) between 1 and 80`,
    ),
    check("proposal_event_payload", sql`jsonb_typeof(${t.payload}) = 'object'`),
  ],
);

/**
 * The working estimate behind a proposal: one editable, versioned draft per opportunity.
 * Issued evidence never reads this row again; generating a proposal freezes the derived
 * inputs into an immutable version, so editing the estimate later changes nothing issued.
 */
export const estimates = pgTable(
  "estimates",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    opportunityId: uuid("opportunity_id").notNull(),
    content: jsonb("content").notNull().$type<Record<string, unknown>>(),
    /**
     * Who confirmed what and when, written only by the server from the session and the
     * database clock: { <confirmation>: { by, at, hash } } where hash covers the content
     * the confirmation applies to.
     */
    confirmationEvidence: jsonb("confirmation_evidence")
      .notNull()
      .default(sql`'{}'::jsonb`)
      .$type<Record<string, { by: string; at: string; hash: string }>>(),
    version: integer("version").notNull().default(1),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.opportunityId),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.opportunityId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check("estimate_version_positive", sql`${t.version} > 0`),
    check(
      "estimate_content_object",
      sql`jsonb_typeof(${t.content}) = 'object'`,
    ),
    check(
      "estimate_evidence_object",
      sql`jsonb_typeof(${t.confirmationEvidence}) = 'object'`,
    ),
  ],
);
