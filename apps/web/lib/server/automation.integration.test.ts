import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { getDatabase, closeDatabase, type Database } from "./db";
import { handleAutomation } from "./automation";
import { signAutomationBody } from "../automation";
import * as s from "../../../../packages/database/src/schema";

const enabled = !!process.env.DATABASE_URL;
describe.skipIf(!enabled)("signed automation job receipts", () => {
  const tenantId = crypto.randomUUID();
  const secret = "integration-automation-secret-at-least-32-characters";
  let db: Database;
  beforeAll(async () => {
    process.env.APEX_AUTOMATION_TENANT_ID = tenantId;
    process.env.APEX_AUTOMATION_HMAC_SECRET = secret;
    db = await getDatabase();
    await db.insert(s.tenants).values({ id: tenantId, name: "Automation test" });
  });
  afterAll(async () => {
    delete process.env.APEX_AUTOMATION_TENANT_ID;
    delete process.env.APEX_AUTOMATION_HMAC_SECRET;
    await closeDatabase();
  });
  async function send(command: Record<string, unknown>, timestamp = String(Date.now())) {
    const body = JSON.stringify(command);
    return handleAutomation(new Request("http://localhost/api/automation/jobs", {
      method: "POST", headers: {
        "content-type": "application/json",
        "x-apex-timestamp": timestamp,
        "x-apex-signature": await signAutomationBody(secret, timestamp, body),
      }, body,
    }));
  }
  it("returns the same job on idempotent retry and rejects key reuse with a changed payload", async () => {
    const command = { action: "enqueue", idempotencyKey: crypto.randomUUID(), kind: "production", payload: { division: "pools", asset: { id: "asset-1", label: "approved" } } };
    const first = await send(command);
    const second = await send({ ...command, payload: { asset: { label: "approved", id: "asset-1" }, division: "pools" } });
    const firstBody = await first.json() as { job: { id: string }; duplicate: boolean };
    const secondBody = await second.json() as { job: { id: string }; duplicate: boolean };
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(secondBody.job.id).toBe(firstBody.job.id);
    expect(secondBody.duplicate).toBe(true);
    const collision = await send({ ...command, payload: { division: "renovation" } });
    expect(collision.status).toBe(409);
  });
  it("enforces the server-mapped tenant, publishing block, and lease token on completion", async () => {
    await db.execute(sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`);
    const forgedTenant = await send({ action: "claim", workerId: "worker", tenantId: crypto.randomUUID() });
    expect(forgedTenant.status).toBe(400);
    const publish = await send({ action: "enqueue", idempotencyKey: crypto.randomUUID(), kind: "meta_publish", payload: {} });
    expect(publish.status).toBe(400);
    const queued = await send({ action: "enqueue", idempotencyKey: crypto.randomUUID(), kind: "quality_review", payload: {} });
    const jobId = ((await queued.json()) as { job: { id: string } }).job.id;
    const claimed = await send({ action: "claim", workerId: "worker-1" });
    const lease = ((await claimed.json()) as { job: { id: string; lease_token: string } }).job;
    expect(lease.id).toBe(jobId);
    const wrongLease = await send({ action: "complete", jobId, leaseToken: crypto.randomUUID(), outcome: "succeeded" });
    expect(wrongLease.status).toBe(409);
    const completed = await send({ action: "complete", jobId, leaseToken: lease.lease_token, outcome: "succeeded", result: { approved: false } });
    expect(completed.status).toBe(200);
    const replay = await send({ action: "complete", jobId, leaseToken: lease.lease_token, outcome: "succeeded", result: { approved: false } });
    expect(replay.status).toBe(200);
    expect((await replay.json() as { duplicate: boolean }).duplicate).toBe(true);
    const conflictingReplay = await send({ action: "complete", jobId, leaseToken: lease.lease_token, outcome: "succeeded", result: { approved: true } });
    expect(conflictingReplay.status).toBe(409);
  });
  it("rejects expired leases and stops oversized request bodies while streaming", async () => {
    const queued = await send({ action: "enqueue", idempotencyKey: crypto.randomUUID(), kind: "production", payload: {} });
    const jobId = ((await queued.json()) as { job: { id: string } }).job.id;
    const claimCommand = { action: "claim", workerId: "worker-expiry" };
    const claimTimestamp = String(Date.now());
    const claimed = await send(claimCommand, claimTimestamp);
    const lease = ((await claimed.json()) as { job: { id: string; lease_token: string } }).job;
    await db.execute(sql`UPDATE automation_jobs SET lease_expires_at = now() - interval '1 second' WHERE tenant_id = ${tenantId}::uuid AND id = ${jobId}::uuid`);
    const expired = await send({ action: "complete", jobId, leaseToken: lease.lease_token, outcome: "succeeded" });
    expect(expired.status).toBe(409);
    const replayedExpiredClaim = await send(claimCommand, claimTimestamp);
    expect(replayedExpiredClaim.status).toBe(409);
    const hugeBody = JSON.stringify({ action: "claim", workerId: "x".repeat(17_000) });
    const timestamp = String(Date.now());
    const oversized = await handleAutomation(new Request("http://localhost/api/automation/jobs", {
      method: "POST", headers: { "x-apex-timestamp": timestamp, "x-apex-signature": await signAutomationBody(secret, timestamp, hugeBody) }, body: hugeBody,
    }));
    expect(oversized.status).toBe(413);
  });
  it("claims distinct jobs concurrently and keeps the event journal append-only", async () => {
    await db.execute(sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`);
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const idempotencyKey of ids) await send({ action: "enqueue", idempotencyKey, kind: "weekly_planning", payload: {} });
    const sameClaim = { action: "claim", workerId: "parallel-a" };
    const sameTimestamp = String(Date.now());
    const [a, replay] = await Promise.all([
      send(sameClaim, sameTimestamp),
      send(sameClaim, sameTimestamp),
    ]);
    const jobA = ((await a.json()) as { job: { id: string; lease_token: string } }).job;
    const replayedJob = ((await replay.json()) as { job: { id: string; lease_token: string } }).job;
    expect(replayedJob.id).toBe(jobA.id);
    expect(replayedJob.lease_token).toBe(jobA.lease_token);
    const b = await send({ action: "claim", workerId: "parallel-b" });
    const jobB = ((await b.json()) as { job: { id: string } }).job;
    expect(jobA.id).not.toBe(jobB.id);
    await expect(db.execute(sql`UPDATE automation_job_events SET event = 'forged' WHERE tenant_id = ${tenantId}::uuid`)).rejects.toThrow();
  });
  it("replays an idle claim receipt after new work arrives without consuming it", async () => {
    await db.execute(sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`);
    const command = { action: "claim", workerId: "idle-worker" };
    const timestamp = String(Date.now());
    const idle = await send(command, timestamp);
    expect((await idle.json() as { job: unknown }).job).toBeNull();
    await send({ action: "enqueue", idempotencyKey: crypto.randomUUID(), kind: "weekly_planning", payload: { weekStarting: "2026-11-09" } });
    const replay = await send(command, timestamp);
    expect((await replay.json() as { job: unknown }).job).toBeNull();
    const nextClaim = await send({ action: "claim", workerId: "new-request" });
    expect((await nextClaim.json() as { job: unknown }).job).toMatchObject({ kind: "weekly_planning" });
  });
});
