import {
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  integer,
  jsonb,
  boolean,
  unique,
  foreignKey,
  check,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenants, memberships } from "./schema";

export const marketingCampaigns = pgTable(
  "marketing_campaigns",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    division: text("division").notNull(),
    objective: text("objective").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "marketing_campaign_division",
      sql`${t.division} in ('designer-pools','concrete-coating','design-renovation')`,
    ),
  ],
);

export const marketingAssets = pgTable(
  "marketing_assets",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    division: text("division").notNull(),
    sourceUrl: text("source_url").notNull(),
    sha256: text("sha256").notNull(),
    rights: text("rights").notNull(),
    consent: boolean("consent").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "marketing_asset_division",
      sql`${t.division} in ('designer-pools','concrete-coating','design-renovation')`,
    ),
    check(
      "marketing_asset_rights",
      sql`${t.rights} in ('owned','licensed','concept')`,
    ),
    check("marketing_asset_sha", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const marketingContents = pgTable(
  "marketing_contents",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    campaignId: uuid("campaign_id"),
    title: text("title").notNull(),
    division: text("division").notNull(),
    format: text("format").notNull(),
    caption: text("caption").notNull(),
    headline: text("headline").notNull(),
    status: text("status").notNull().default("draft"),
    version: integer("version").notNull().default(1),
    currentRevisionId: uuid("current_revision_id").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    channel: text("channel"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [marketingCampaigns.tenantId, marketingCampaigns.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "marketing_content_division",
      sql`${t.division} in ('designer-pools','concrete-coating','design-renovation')`,
    ),
    check(
      "marketing_content_format",
      sql`${t.format} in ('static','carousel','reel')`,
    ),
    check(
      "marketing_content_status",
      sql`${t.status} in ('draft','in_review','approved','scheduled','rejected')`,
    ),
    check("marketing_content_version", sql`${t.version} > 0`),
    check(
      "marketing_content_channel",
      sql`${t.channel} is null or ${t.channel} in ('instagram','facebook')`,
    ),
    check(
      "marketing_content_schedule",
      sql`(${t.status} = 'scheduled') = (${t.scheduledAt} is not null and ${t.channel} is not null)`,
    ),
  ],
);

export const marketingRevisions = pgTable(
  "marketing_revisions",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    contentId: uuid("content_id").notNull(),
    version: integer("version").notNull(),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    contentHash: text("content_hash").notNull(),
    assetHashes: jsonb("asset_hashes")
      .notNull()
      .$type<Record<string, string>>(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.contentId, t.version),
    unique().on(t.tenantId, t.contentId, t.id),
    foreignKey({
      columns: [t.tenantId, t.contentId],
      foreignColumns: [marketingContents.tenantId, marketingContents.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check("marketing_revision_version", sql`${t.version} > 0`),
  ],
);

export const marketingApprovals = pgTable(
  "marketing_approvals",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    contentId: uuid("content_id").notNull(),
    revisionId: uuid("revision_id").notNull(),
    contentHash: text("content_hash").notNull(),
    assetHashes: jsonb("asset_hashes")
      .notNull()
      .$type<Record<string, string>>(),
    actorId: text("actor_id").notNull(),
    decision: text("decision").notNull(),
    reason: text("reason"),
    // An administrator approving their own revision as an explicit, recorded
    // exception to separation of duties (migration 0011 enforces when it is allowed).
    selfApproved: boolean("self_approved").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.contentId],
      foreignColumns: [marketingContents.tenantId, marketingContents.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.contentId, t.revisionId],
      foreignColumns: [
        marketingRevisions.tenantId,
        marketingRevisions.contentId,
        marketingRevisions.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "marketing_approval_decision",
      sql`${t.decision} in ('approved','rejected')`,
    ),
  ],
);

export const marketingEvents = pgTable(
  "marketing_events",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    actorId: text("actor_id").notNull(),
    eventType: text("event_type").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    details: jsonb("details").notNull().$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("marketing_events_timeline").on(t.tenantId, t.createdAt.desc()),
  ],
);

export const marketingCommands = pgTable(
  "marketing_commands",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    result: jsonb("result").notNull().$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.key] })],
);
