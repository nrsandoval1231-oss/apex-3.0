import {
  pgTable,
  text,
  timestamp,
  uuid,
  integer,
  bigint,
  boolean,
  jsonb,
  unique,
  uniqueIndex,
  foreignKey,
  check,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { memberships, milestones, projects } from "./schema";

// Construction execution on core projects (migration 0013). Every table is
// scoped by (tenant_id, project_id) through composite foreign keys, and every
// table is append-only: corrections are new rows that supersede old ones.

/** One row per project: which versioned template was applied, by whom, when. */
export const constructionPlans = pgTable(
  "construction_plans",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    templateKey: text("template_key").notNull(),
    templateVersion: integer("template_version").notNull(),
    // `unapproved_default` marks the placeholder phase list awaiting an owner decision.
    templateStatus: text("template_status").notNull(),
    appliedBy: text("applied_by").notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.projectId),
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.appliedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check("construction_plan_version", sql`${t.templateVersion} > 0`),
    check(
      "construction_plan_template_status",
      sql`${t.templateStatus} in ('unapproved_default','approved')`,
    ),
  ],
);

export const constructionPhases = pgTable(
  "construction_phases",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    phaseKey: text("phase_key").notNull(),
    name: text("name").notNull(),
    sequence: integer("sequence").notNull(),
  },
  (t) => [
    unique().on(t.tenantId, t.projectId, t.id),
    unique().on(t.tenantId, t.projectId, t.phaseKey),
    unique().on(t.tenantId, t.projectId, t.sequence),
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    check("construction_phase_sequence", sql`${t.sequence} > 0`),
    check(
      "construction_phase_name",
      sql`length(trim(${t.name})) between 1 and 200`,
    ),
  ],
);

/** A named evidence requirement a milestone must satisfy before it can be completed. */
export const milestoneGates = pgTable(
  "milestone_gates",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    milestoneId: uuid("milestone_id").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    evidenceType: text("evidence_type").notNull(),
    required: boolean("required").notNull().default(true),
    // Display order within the milestone.
    sequence: integer("sequence").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    unique().on(t.tenantId, t.projectId, t.milestoneId, t.id),
    unique().on(t.tenantId, t.projectId, t.milestoneId, t.key),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.milestoneId],
      foreignColumns: [
        milestones.tenantId,
        milestones.projectId,
        milestones.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "milestone_gate_label",
      sql`length(trim(${t.label})) between 1 and 200`,
    ),
    check(
      "milestone_gate_type",
      sql`${t.evidenceType} in ('inspection','photo_reference','sign_off','document_reference','measurement','other')`,
    ),
  ],
);

/**
 * Append-only supporting evidence and gate outcomes. A gate's outcome is its
 * current (unsuperseded) record; actor and time are recorded_by / recorded_at.
 * No file is stored: `reference` is plain reference text (never a link).
 */
export const milestoneEvidence = pgTable(
  "milestone_evidence",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    milestoneId: uuid("milestone_id").notNull(),
    gateId: uuid("gate_id"),
    evidenceType: text("evidence_type").notNull(),
    outcome: text("outcome").notNull(),
    description: text("description").notNull(),
    reference: text("reference"),
    supersedesId: uuid("supersedes_id"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    idempotencyKey: uuid("idempotency_key").notNull(),
  },
  (t) => [
    unique().on(t.tenantId, t.projectId, t.milestoneId, t.id),
    unique().on(t.tenantId, t.idempotencyKey),
    // A record can be superseded at most once, so a gate's history is a single chain.
    uniqueIndex("milestone_evidence_superseded_once")
      .on(t.tenantId, t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    index("milestone_evidence_timeline").on(
      t.tenantId,
      t.projectId,
      t.milestoneId,
      t.recordedAt,
    ),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.milestoneId],
      foreignColumns: [
        milestones.tenantId,
        milestones.projectId,
        milestones.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.milestoneId, t.gateId],
      foreignColumns: [
        milestoneGates.tenantId,
        milestoneGates.projectId,
        milestoneGates.milestoneId,
        milestoneGates.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.milestoneId, t.supersedesId],
      foreignColumns: [t.tenantId, t.projectId, t.milestoneId, t.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.recordedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "milestone_evidence_type",
      sql`${t.evidenceType} in ('inspection','photo_reference','sign_off','document_reference','measurement','other')`,
    ),
    check(
      "milestone_evidence_outcome",
      sql`${t.outcome} in ('passed','failed','noted')`,
    ),
    // Gate outcomes are passed/failed; supporting evidence outside any gate is only noted.
    check(
      "milestone_evidence_gate_outcome",
      sql`(${t.gateId} is null) = (${t.outcome} = 'noted')`,
    ),
    check(
      "milestone_evidence_description",
      sql`length(trim(${t.description})) between 1 and 2000`,
    ),
    check(
      "milestone_evidence_reference",
      sql`${t.reference} is null or (length(trim(${t.reference})) between 1 and 500 and position('://' in ${t.reference}) = 0)`,
    ),
  ],
);

/**
 * Append-only record of authorized completion and reopen decisions. It is the
 * audit trail, the idempotency ledger and the evidence basis of each completion.
 */
export const milestoneTransitions = pgTable(
  "milestone_transitions",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    milestoneId: uuid("milestone_id").notNull(),
    action: text("action").notNull(),
    fromVersion: integer("from_version").notNull(),
    toVersion: integer("to_version").notNull(),
    actorId: text("actor_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    reason: text("reason"),
    // Ids of the evidence records that were current for each gate at completion.
    evidenceBasis: jsonb("evidence_basis")
      .notNull()
      .$type<string[]>()
      .default(sql`'[]'::jsonb`),
    idempotencyKey: uuid("idempotency_key").notNull(),
    // Lets the milestone guard trigger prove a status change came with its record.
    txid: bigint("txid", { mode: "number" })
      .notNull()
      .default(sql`txid_current()`),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.idempotencyKey),
    unique().on(t.tenantId, t.milestoneId, t.toVersion),
    index("milestone_transitions_history").on(
      t.tenantId,
      t.projectId,
      t.occurredAt,
    ),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.milestoneId],
      foreignColumns: [
        milestones.tenantId,
        milestones.projectId,
        milestones.id,
      ],
    }),
    foreignKey({
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "milestone_transition_action",
      sql`${t.action} in ('complete','reopen')`,
    ),
    check(
      "milestone_transition_version",
      sql`${t.fromVersion} > 0 and ${t.toVersion} = ${t.fromVersion} + 1`,
    ),
    check(
      "milestone_transition_reason",
      sql`(${t.action} = 'reopen') = (${t.reason} is not null and length(trim(${t.reason})) >= 3)`,
    ),
  ],
);
