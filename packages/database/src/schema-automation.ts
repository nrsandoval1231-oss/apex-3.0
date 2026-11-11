import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { tenants } from "./schema";

export const automationJobs = pgTable("automation_jobs", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  idempotencyKey: uuid("idempotency_key").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("queued"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  payloadDigest: text("payload_digest").notNull(),
  attempts: integer("attempts").notNull().default(0),
  workerId: text("worker_id"),
  leaseToken: uuid("lease_token"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  result: jsonb("result").$type<Record<string, unknown>>(),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique("automation_jobs_tenant_id_id").on(t.tenantId, t.id),
  unique("automation_jobs_tenant_idempotency").on(t.tenantId, t.idempotencyKey),
  check("automation_jobs_kind", sql`${t.kind} in ('competitor_intelligence','weekly_planning','production','quality_review','approval_notification','meta_publish','performance_snapshot')`),
  check("automation_jobs_status", sql`${t.status} in ('queued','running','succeeded','failed','blocked')`),
  check("automation_jobs_attempts", sql`${t.attempts} >= 0`),
  index("automation_jobs_claimable").on(t.tenantId, t.status, t.createdAt),
]);

export const automationJobEvents = pgTable("automation_job_events", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  jobId: uuid("job_id").notNull(),
  event: text("event").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("automation_job_events_job").on(t.tenantId, t.jobId, t.createdAt),
  foreignKey({ name: "automation_job_events_job_fk", columns: [t.tenantId, t.jobId], foreignColumns: [automationJobs.tenantId, automationJobs.id] }),
]);

export const automationClaimReceipts = pgTable("automation_claim_receipts", {
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  requestHash: text("request_hash").notNull(),
  jobId: uuid("job_id"),
  response: jsonb("response").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: "automation_claim_receipts_pk", columns: [t.tenantId, t.requestHash] }),
  check("automation_claim_receipts_hash", sql`${t.requestHash} ~ '^[a-f0-9]{64}$'`),
  foreignKey({ name: "automation_claim_receipts_job_fk", columns: [t.tenantId, t.jobId], foreignColumns: [automationJobs.tenantId, automationJobs.id] }),
]);
