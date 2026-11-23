import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { closeDatabase, getDatabase, type Database } from "./db";
import { handleAutomation } from "./automation";
import {
  MIN_RECEIPT_RETENTION_DAYS,
  ReceiptPurgeRetryError,
  ReceiptRetentionError,
  assertSafeRetention,
  purgeAutomationClaimReceipts,
} from "./automation-receipts";
import { AUTOMATION_SIGNATURE_TOLERANCE_MS, signAutomationBody } from "../automation";
import * as s from "../../../../packages/database/src/schema";

describe("receipt retention floor (no database)", () => {
  it("is at least one day and strictly more than twice the signature tolerance plus a margin", () => {
    expect(MIN_RECEIPT_RETENTION_DAYS).toBeGreaterThanOrEqual(1);
    expect(MIN_RECEIPT_RETENTION_DAYS * 24 * 60 * 60_000).toBeGreaterThan(
      2 * AUTOMATION_SIGNATURE_TOLERANCE_MS,
    );
  });

  it("rejects an unsafe retention before touching the database", async () => {
    const neverCalled = {
      execute: async () => {
        throw new Error("database must not be queried");
      },
    };
    for (const olderThanDays of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 3651, "30" as unknown as number])
      await expect(purgeAutomationClaimReceipts(neverCalled, { olderThanDays, apply: true })).rejects.toBeInstanceOf(ReceiptRetentionError);
    for (const batchSize of [0, -5, 1.5, 5001])
      await expect(purgeAutomationClaimReceipts(neverCalled, { olderThanDays: 30, batchSize, apply: true })).rejects.toBeInstanceOf(ReceiptRetentionError);
    expect(assertSafeRetention(1)).toBe(1);
  });
});

const enabled = !!process.env.DATABASE_URL;
describe.skipIf(!enabled)("claim receipt retention against PostgreSQL", () => {
  const secret = "integration-automation-secret-at-least-32-characters";
  let db: Database;
  let pool: Pool;
  const tenants: string[] = [];
  const roles: string[] = [];

  const hash = () => createHash("sha256").update(randomUUID()).digest("hex");
  async function newTenant() {
    const id = randomUUID();
    tenants.push(id);
    await db.insert(s.tenants).values({ id, name: "Receipt retention" });
    return id;
  }
  async function receipt(tenantId: string, ageHours: number, jobId: string | null = null) {
    const requestHash = hash();
    await db.execute(sql`
      INSERT INTO automation_claim_receipts (tenant_id, request_hash, job_id, response, created_at)
      VALUES (${tenantId}::uuid, ${requestHash}, ${jobId}::uuid, '{"job":null}'::jsonb, now() - make_interval(hours => ${ageHours}))`);
    return requestHash;
  }
  // Drizzle wraps driver errors; the database's own message is on `cause`.
  const dbError = (promise: Promise<unknown>) =>
    promise.then(() => "no error", (error: { cause?: { message?: string }; message: string }) => error.cause?.message ?? error.message);
  async function remaining(tenantId: string) {
    const result = await db.execute(sql`SELECT request_hash FROM automation_claim_receipts WHERE tenant_id = ${tenantId}::uuid`);
    return (result.rows as Array<{ request_hash: string }>).map((row) => row.request_hash);
  }
  async function job(tenantId: string, running: "current" | "expired" | "queued") {
    const id = randomUUID();
    await db.execute(sql`
      INSERT INTO automation_jobs (id, tenant_id, idempotency_key, kind, status, payload_digest, lease_token, lease_expires_at, attempts)
      VALUES (${id}::uuid, ${tenantId}::uuid, ${randomUUID()}::uuid, 'production', ${running === "queued" ? "queued" : "running"}, 'digest',
        ${running === "queued" ? null : randomUUID()}::uuid,
        ${running === "current" ? sql`now() + interval '5 minutes'` : running === "expired" ? sql`now() - interval '5 minutes'` : sql`NULL`}, 1)`);
    return id;
  }
  // DROP OWNED only sees this database; a role left with privileges elsewhere cannot be dropped
  // here. That is harmless leftover state, so cleanup never fails a test run.
  async function dropRole(role: string) {
    try {
      await pool.query(`DROP OWNED BY "${role}"`);
      await pool.query(`DROP ROLE IF EXISTS "${role}"`);
    } catch {
      // ignored by design
    }
  }
  // Non-superuser roles. FOR UPDATE SKIP LOCKED needs UPDATE privilege; the trigger still refuses real updates.
  // Only the member role may delete.
  async function restrictedPool(member: boolean) {
    const role = `apex_test_purge_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    roles.push(role);
    await pool.query(`CREATE ROLE "${role}" NOLOGIN`);
    await pool.query(`GRANT SELECT, UPDATE, DELETE ON automation_claim_receipts TO "${role}"`);
    await pool.query(`GRANT SELECT ON automation_jobs TO "${role}"`);
    if (member) await pool.query(`GRANT apex_automation_receipt_purger TO "${role}"`);
    return new Pool({ connectionString: process.env.DATABASE_URL, options: `-c role=${role}` });
  }

  beforeAll(async () => {
    process.env.BETTER_AUTH_URL ??= "http://localhost:3100";
    db = await getDatabase();
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const stale = await pool.query("select rolname from pg_roles where rolname like 'apex\\_test\\_purge\\_%' or rolname like 'apex\\_test\\_creator\\_%'");
    for (const { rolname } of stale.rows as Array<{ rolname: string }>) await dropRole(rolname);
  });

  afterAll(async () => {
    // Test cleanup only: evidence tables reject deletes, so bypass the triggers on this
    // disposable database exactly as the other integration suites do.
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      for (const id of tenants) {
        await tx.execute(sql`DELETE FROM automation_claim_receipts WHERE tenant_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM automation_job_events WHERE tenant_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM automation_jobs WHERE tenant_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM tenants WHERE id = ${id}::uuid`);
      }
    });
    for (const role of roles) await dropRole(role);
    await pool.end();
    await closeDatabase();
  });

  it("is a dry run by default and purges only receipts older than the retention, idempotently", async () => {
    const tenantId = await newTenant();
    const old = [await receipt(tenantId, 24 * 40), await receipt(tenantId, 24 * 31)];
    const recent = [await receipt(tenantId, 1), await receipt(tenantId, 24 * 29)];

    const dry = await purgeAutomationClaimReceipts(db, { olderThanDays: 30, tenantId });
    expect(dry).toMatchObject({ apply: false, eligible: 2, deleted: 0, batches: 0 });
    expect(await remaining(tenantId)).toHaveLength(4);

    const applied = await purgeAutomationClaimReceipts(db, { olderThanDays: 30, apply: true, tenantId });
    expect(applied).toMatchObject({ apply: true, eligible: 2, deleted: 2 });
    expect((await remaining(tenantId)).sort()).toEqual(recent.sort());
    const left = await remaining(tenantId);
    for (const purged of old) expect(left).not.toContain(purged);

    const again = await purgeAutomationClaimReceipts(db, { olderThanDays: 30, apply: true, tenantId });
    expect(again).toMatchObject({ eligible: 0, deleted: 0, batches: 0 });
    expect(await remaining(tenantId)).toHaveLength(2);
  });

  it("loops in bounded batches until nothing eligible remains", async () => {
    const tenantId = await newTenant();
    for (let index = 0; index < 7; index++) await receipt(tenantId, 24 * 10 + index);
    const kept = await receipt(tenantId, 2);
    const result = await purgeAutomationClaimReceipts(db, { olderThanDays: 5, batchSize: 3, apply: true, tenantId });
    expect(result).toMatchObject({ eligible: 7, deleted: 7, batches: 3, batchSize: 3 });
    expect(await remaining(tenantId)).toEqual([kept]);
  });

  it("keeps receipts whose job lease is still current and purges them once it is not", async () => {
    const tenantId = await newTenant();
    const current = await receipt(tenantId, 24 * 40, await job(tenantId, "current"));
    const expiredJob = await job(tenantId, "expired");
    const expired = await receipt(tenantId, 24 * 40, expiredJob);
    const idle = await receipt(tenantId, 24 * 40);
    const result = await purgeAutomationClaimReceipts(db, { olderThanDays: 30, apply: true, tenantId });
    expect(result.deleted).toBe(2);
    expect(await remaining(tenantId)).toEqual([current]);
    const left = await remaining(tenantId);
    expect(left).not.toContain(expired);
    expect(left).not.toContain(idle);
    // The row-level guard also refuses it, independent of the application query.
    expect(await dbError(db.execute(sql`DELETE FROM automation_claim_receipts WHERE tenant_id = ${tenantId}::uuid`))).toMatch(/job lease is current/);
  });

  it("skips a receipt locked by a concurrent claim instead of blocking or deleting it", async () => {
    const tenantId = await newTenant();
    const locked = await receipt(tenantId, 24 * 40);
    const free = await receipt(tenantId, 24 * 40);
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      // Exactly what a claim replay does: lock the receipt row and keep the transaction open.
      await holder.query("SELECT 1 FROM automation_claim_receipts WHERE tenant_id = $1 AND request_hash = $2 FOR UPDATE", [tenantId, locked]);
      const started = Date.now();
      const result = await Promise.race([
        purgeAutomationClaimReceipts(db, { olderThanDays: 30, apply: true, tenantId }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("purge blocked on a locked receipt")), 5000)),
      ]);
      expect(Date.now() - started).toBeLessThan(5000);
      expect(result.deleted).toBe(1);
      expect(await remaining(tenantId)).toEqual([locked]);
      expect(await remaining(tenantId)).not.toContain(free);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    const after = await purgeAutomationClaimReceipts(db, { olderThanDays: 30, apply: true, tenantId });
    expect(after.deleted).toBe(1);
    expect(await remaining(tenantId)).toEqual([]);
  });

  it("leaves recent receipts so a claim replay still returns the original lease", async () => {
    const tenantId = await newTenant();
    process.env.APEX_AUTOMATION_TENANT_ID = tenantId;
    process.env.APEX_AUTOMATION_HMAC_SECRET = secret;
    try {
      const send = async (command: Record<string, unknown>, timestamp: string) => {
        const body = JSON.stringify(command);
        return handleAutomation(new Request("http://localhost/api/automation/jobs", {
          method: "POST",
          headers: { "content-type": "application/json", "x-apex-timestamp": timestamp, "x-apex-signature": await signAutomationBody(secret, timestamp, body) },
          body,
        }));
      };
      const enqueue = await send({ action: "enqueue", idempotencyKey: randomUUID(), kind: "production", payload: { division: "pools" } }, String(Date.now()));
      expect(enqueue.status).toBe(200);
      const timestamp = String(Date.now());
      const claim = { action: "claim", workerId: "receipt-retention" };
      const first = (await (await send(claim, timestamp)).json()) as { job: { id: string; lease_token: string } };
      expect(first.job.lease_token).toBeTruthy();

      // Retention at the minimum keeps a just-written receipt, and the replay is byte-identical.
      const purge = await purgeAutomationClaimReceipts(db, { olderThanDays: MIN_RECEIPT_RETENTION_DAYS, apply: true, tenantId });
      expect(purge.deleted).toBe(0);
      const replay = await send(claim, timestamp);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(first);
    } finally {
      delete process.env.APEX_AUTOMATION_TENANT_ID;
      delete process.env.APEX_AUTOMATION_HMAC_SECRET;
    }
  });

  it("refuses deletes from the database for non-members, young receipts, and UPDATE/TRUNCATE", async () => {
    const tenantId = await newTenant();
    const old = await receipt(tenantId, 24 * 40);
    const young = await receipt(tenantId, 2);

    const outsider = await restrictedPool(false);
    try {
      await expect(purgeAutomationClaimReceipts(drizzle(outsider), { olderThanDays: 30, apply: true, tenantId })).rejects.toThrow(/apex_automation_receipt_purger/);
      expect(await remaining(tenantId)).toHaveLength(2);
    } finally {
      await outsider.end();
    }

    // Even a privileged principal cannot delete a young receipt directly.
    expect(await dbError(db.execute(sql`DELETE FROM automation_claim_receipts WHERE tenant_id = ${tenantId}::uuid AND request_hash = ${young}`))).toMatch(/at least one day old/);
    expect(await dbError(db.execute(sql`UPDATE automation_claim_receipts SET job_id = NULL WHERE tenant_id = ${tenantId}::uuid`))).toMatch(/immutable/);
    expect(await dbError(db.execute(sql`TRUNCATE automation_claim_receipts CASCADE`))).toMatch(/immutable/);

    // A non-superuser member of the purger role can purge; the young receipt still survives.
    const member = await restrictedPool(true);
    try {
      const result = await purgeAutomationClaimReceipts(drizzle(member), { olderThanDays: 30, apply: true, tenantId });
      expect(result.deleted).toBe(1);
    } finally {
      await member.end();
    }
    expect(await remaining(tenantId)).toEqual([young]);
    expect(await remaining(tenantId)).not.toContain(old);
  });

  it("does not accept a role creator's implicit non-inheriting membership as purge authority (PostgreSQL 16+)", async () => {
    const version = Number((await pool.query("show server_version_num")).rows[0].server_version_num);
    if (version < 160000) return; // earlier servers have no implicit creator membership
    const tenantId = await newTenant();
    const old = await receipt(tenantId, 24 * 40);
    const creator = `apex_test_creator_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    roles.push(creator);
    await pool.query(`CREATE ROLE "${creator}" NOLOGIN CREATEROLE`);
    // Premise: a CREATEROLE principal that creates a role is a MEMBER of it without USAGE.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL ROLE "${creator}"`);
      await client.query("CREATE ROLE apex_test_created_probe NOLOGIN");
      await client.query("RESET ROLE");
      const probe = await client.query("select pg_has_role($1, 'apex_test_created_probe', 'MEMBER') as member, pg_has_role($1, 'apex_test_created_probe', 'USAGE') as usage", [creator]);
      expect(probe.rows[0]).toEqual({ member: true, usage: false });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    // The state a migrating principal is left in for apex_automation_receipt_purger.
    await pool.query(`GRANT apex_automation_receipt_purger TO "${creator}" WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`);
    await pool.query(`GRANT SELECT, UPDATE, DELETE ON automation_claim_receipts TO "${creator}"`);
    await pool.query(`GRANT SELECT ON automation_jobs TO "${creator}"`);
    const restricted = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c role=${creator}` });
    try {
      expect((await restricted.query("select pg_has_role(current_user, 'apex_automation_receipt_purger', 'MEMBER') as m")).rows[0].m).toBe(true);
      await expect(purgeAutomationClaimReceipts(drizzle(restricted), { olderThanDays: 30, apply: true, tenantId })).rejects.toThrow(/apex_automation_receipt_purger/);
    } finally {
      await restricted.end();
    }
    expect(await remaining(tenantId)).toEqual([old]);
  });

  it("reports a guard refusal caused by a lease that became current as a retryable, whole-batch rollback", async () => {
    const summary = { rows: [{ eligible: 1, oldest: null }], rowCount: 1 };
    let calls = 0;
    const racing = {
      execute: async () => {
        if (calls++ === 0) return summary;
        throw Object.assign(new Error("Failed query: delete ..."), { cause: new Error("automation claim receipts are immutable evidence while their job lease is current") });
      },
    };
    const error = await purgeAutomationClaimReceipts(racing, { olderThanDays: 30, apply: true }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptPurgeRetryError);
    expect((error as Error).message).toMatch(/run the purge again/);
    expect((error as Error).message).not.toMatch(/delete|Failed query/i);
  });
});
