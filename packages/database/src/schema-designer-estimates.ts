import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { leads, memberships, tenants } from "./schema";
import { designRevisions, designs } from "./schema-design";

/** Immutable unpriced Designer takeoff snapshots; approval and costing live elsewhere. */
export const designerEstimates = pgTable(
  "designer_estimates",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    opportunityId: uuid("opportunity_id").notNull(),
    designId: uuid("design_id").notNull(),
    revision: integer("revision").notNull(),
    designRevisionId: uuid("design_revision_id").notNull(),
    designRevision: integer("design_revision").notNull(),
    status: text("status").notNull().default("unapproved"),
    sourceEnvelope: jsonb("source_envelope")
      .$type<{
        schemaVersion: 1;
        engineVersion: string;
        quantityModelVersion: string;
        jobFile: string;
      }>()
      .notNull(),
    engineVersion: text("engine_version").notNull(),
    quantityModelVersion: text("quantity_model_version").notNull(),
    jobInputSha256: text("job_input_sha256").notNull(),
    quantityPayloadSha256: text("quantity_payload_sha256").notNull(),
    calcLedgerSha256: text("calc_ledger_sha256").notNull(),
    quantities: jsonb("quantities")
      .$type<Record<string, unknown>[]>()
      .notNull(),
    calcLedger: jsonb("calc_ledger")
      .$type<Record<string, unknown>[]>()
      .notNull(),
    assumptions: jsonb("assumptions")
      .$type<Record<string, unknown>[]>()
      .notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("designer_estimates_tenant_id_id_unique").on(t.tenantId, t.id),
    unique("designer_estimates_design_revision").on(
      t.tenantId,
      t.designId,
      t.revision,
    ),
    unique("designer_estimates_idempotency").on(t.tenantId, t.idempotencyKey),
    foreignKey({
      name: "designer_estimates_design_fk",
      columns: [t.tenantId, t.designId],
      foreignColumns: [designs.tenantId, designs.id],
    }),
    foreignKey({
      name: "designer_estimates_opportunity_fk",
      columns: [t.tenantId, t.opportunityId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
    foreignKey({
      name: "designer_estimates_design_revision_fk",
      columns: [t.tenantId, t.designRevisionId],
      foreignColumns: [designRevisions.tenantId, designRevisions.id],
    }),
    foreignKey({
      name: "designer_estimates_created_by_fk",
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "designer_estimates_revision_positive",
      sql`${t.revision} > 0 and ${t.designRevision} > 0`,
    ),
    check("designer_estimates_status", sql`${t.status} = 'unapproved'`),
    check(
      "designer_estimates_sha256",
      sql`${t.jobInputSha256} ~ '^[0-9a-f]{64}$' and ${t.quantityPayloadSha256} ~ '^[0-9a-f]{64}$' and ${t.calcLedgerSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "designer_estimates_request_hash",
      sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    index("designer_estimates_opportunity").on(
      t.tenantId,
      t.opportunityId,
      t.createdAt,
    ),
  ],
);
