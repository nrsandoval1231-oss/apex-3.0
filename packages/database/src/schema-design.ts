import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  boolean,
  unique,
  foreignKey,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { leads, memberships, tenants } from "./schema";

export const designs = pgTable(
  "designs",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    opportunityId: uuid("opportunity_id").notNull(),
    version: integer("version").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.opportunityId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("designs_opportunity").on(t.tenantId, t.opportunityId),
    check("design_version_positive", sql`${t.version} > 0`),
  ],
);

export const designRevisions = pgTable(
  "design_revisions",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    designId: uuid("design_id").notNull(),
    revision: integer("revision").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    sourceReference: text("source_reference").notNull(),
    measurements: jsonb("measurements").$type<Record<string, unknown> | null>(),
    geometryEnvelope: jsonb("geometry_envelope").$type<{
      schemaVersion: number;
      engineVersion: string;
      quantityModelVersion: string;
      jobFile: string;
    } | null>(),
    measurementsVerified: boolean("measurements_verified")
      .notNull()
      .default(false),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.designId, t.revision),
    foreignKey({
      columns: [t.tenantId, t.designId],
      foreignColumns: [designs.tenantId, designs.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("design_revisions_history").on(t.tenantId, t.designId, t.revision),
    check(
      "design_title_length",
      sql`length(trim(${t.title})) BETWEEN 1 AND 160`,
    ),
    check(
      "design_description_length",
      sql`length(trim(${t.description})) BETWEEN 1 AND 10000`,
    ),
    check(
      "design_source_length",
      sql`length(trim(${t.sourceReference})) BETWEEN 1 AND 2000`,
    ),
    check("design_revision_positive", sql`${t.revision} > 0`),
    check("design_measurements_unverified", sql`not ${t.measurementsVerified}`),
  ],
);
