import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { getDatabase, closeDatabase, type Database } from "./db";
import { handleAutomation } from "./automation";
import {
  AUTOMATION_CLAIM_REPLAY_SECONDS,
  AUTOMATION_MAX_ATTEMPTS,
  signAutomationBody,
} from "../automation";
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
    await db
      .insert(s.tenants)
      .values({ id: tenantId, name: "Automation test" });
  });
  afterAll(async () => {
    delete process.env.APEX_AUTOMATION_TENANT_ID;
    delete process.env.APEX_AUTOMATION_HMAC_SECRET;
    await closeDatabase();
  });
  async function send(
    command: Record<string, unknown>,
    timestamp = String(Date.now()),
  ) {
    const body = JSON.stringify(command);
    return handleAutomation(
      new Request("http://localhost/api/automation/jobs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-apex-timestamp": timestamp,
          "x-apex-signature": await signAutomationBody(secret, timestamp, body),
        },
        body,
      }),
    );
  }
  it("returns the same job on idempotent retry and rejects key reuse with a changed payload", async () => {
    const command = {
      action: "enqueue",
      idempotencyKey: crypto.randomUUID(),
      kind: "production",
      payload: {
        division: "pools",
        asset: { id: "asset-1", label: "approved" },
      },
    };
    const first = await send(command);
    const second = await send({
      ...command,
      payload: {
        asset: { label: "approved", id: "asset-1" },
        division: "pools",
      },
    });
    const firstBody = (await first.json()) as {
      job: { id: string };
      duplicate: boolean;
    };
    const secondBody = (await second.json()) as {
      job: { id: string };
      duplicate: boolean;
    };
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(secondBody.job.id).toBe(firstBody.job.id);
    expect(secondBody.duplicate).toBe(true);
    const collision = await send({
      ...command,
      payload: { division: "renovation" },
    });
    expect(collision.status).toBe(409);
  });
  it("enforces the server-mapped tenant, publishing block, and lease token on completion", async () => {
    await db.execute(
      sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`,
    );
    const forgedTenant = await send({
      action: "claim",
      workerId: "worker",
      tenantId: crypto.randomUUID(),
    });
    expect(forgedTenant.status).toBe(400);
    const publish = await send({
      action: "enqueue",
      idempotencyKey: crypto.randomUUID(),
      kind: "meta_publish",
      payload: {},
    });
    expect(publish.status).toBe(400);
    const queued = await send({
      action: "enqueue",
      idempotencyKey: crypto.randomUUID(),
      kind: "quality_review",
      payload: {},
    });
    const jobId = ((await queued.json()) as { job: { id: string } }).job.id;
    const claimed = await send({ action: "claim", workerId: "worker-1" });
    const lease = (
      (await claimed.json()) as { job: { id: string; lease_token: string } }
    ).job;
    expect(lease.id).toBe(jobId);
    const wrongLease = await send({
      action: "complete",
      jobId,
      leaseToken: crypto.randomUUID(),
      outcome: "succeeded",
    });
    expect(wrongLease.status).toBe(409);
    const completed = await send({
      action: "complete",
      jobId,
      leaseToken: lease.lease_token,
      outcome: "succeeded",
      result: { approved: false },
    });
    expect(completed.status).toBe(200);
    const replay = await send({
      action: "complete",
      jobId,
      leaseToken: lease.lease_token,
      outcome: "succeeded",
      result: { approved: false },
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { duplicate: boolean }).duplicate).toBe(
      true,
    );
    const conflictingReplay = await send({
      action: "complete",
      jobId,
      leaseToken: lease.lease_token,
      outcome: "succeeded",
      result: { approved: true },
    });
    expect(conflictingReplay.status).toBe(409);
  });
  it("rejects expired leases and stops oversized request bodies while streaming", async () => {
    const queued = await send({
      action: "enqueue",
      idempotencyKey: crypto.randomUUID(),
      kind: "production",
      payload: {},
    });
    const jobId = ((await queued.json()) as { job: { id: string } }).job.id;
    const claimCommand = { action: "claim", workerId: "worker-expiry" };
    const claimTimestamp = String(Date.now());
    const claimed = await send(claimCommand, claimTimestamp);
    const lease = (
      (await claimed.json()) as { job: { id: string; lease_token: string } }
    ).job;
    await db.execute(
      sql`UPDATE automation_jobs SET lease_expires_at = now() - interval '1 second' WHERE tenant_id = ${tenantId}::uuid AND id = ${jobId}::uuid`,
    );
    const expired = await send({
      action: "complete",
      jobId,
      leaseToken: lease.lease_token,
      outcome: "succeeded",
    });
    expect(expired.status).toBe(409);
    const replayedExpiredClaim = await send(claimCommand, claimTimestamp);
    expect(replayedExpiredClaim.status).toBe(409);
    const hugeBody = JSON.stringify({
      action: "claim",
      workerId: "x".repeat(17_000),
    });
    const timestamp = String(Date.now());
    const oversized = await handleAutomation(
      new Request("http://localhost/api/automation/jobs", {
        method: "POST",
        headers: {
          "x-apex-timestamp": timestamp,
          "x-apex-signature": await signAutomationBody(
            secret,
            timestamp,
            hugeBody,
          ),
        },
        body: hugeBody,
      }),
    );
    expect(oversized.status).toBe(413);
  });
  it("claims distinct jobs concurrently and keeps the event journal append-only", async () => {
    await db.execute(
      sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`,
    );
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const idempotencyKey of ids)
      await send({
        action: "enqueue",
        idempotencyKey,
        kind: "weekly_planning",
        payload: {},
      });
    const sameClaim = { action: "claim", workerId: "parallel-a" };
    const sameTimestamp = String(Date.now());
    const [a, replay] = await Promise.all([
      send(sameClaim, sameTimestamp),
      send(sameClaim, sameTimestamp),
    ]);
    const jobA = (
      (await a.json()) as { job: { id: string; lease_token: string } }
    ).job;
    const replayedJob = (
      (await replay.json()) as { job: { id: string; lease_token: string } }
    ).job;
    expect(replayedJob.id).toBe(jobA.id);
    expect(replayedJob.lease_token).toBe(jobA.lease_token);
    const b = await send({ action: "claim", workerId: "parallel-b" });
    const jobB = ((await b.json()) as { job: { id: string } }).job;
    expect(jobA.id).not.toBe(jobB.id);
    await expect(
      db.execute(
        sql`UPDATE automation_job_events SET event = 'forged' WHERE tenant_id = ${tenantId}::uuid`,
      ),
    ).rejects.toThrow();
  });
  it("replays an idle claim receipt after new work arrives without consuming it", async () => {
    await db.execute(
      sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`,
    );
    const command = { action: "claim", workerId: "idle-worker" };
    const timestamp = String(Date.now());
    const idle = await send(command, timestamp);
    expect(((await idle.json()) as { job: unknown }).job).toBeNull();
    await send({
      action: "enqueue",
      idempotencyKey: crypto.randomUUID(),
      kind: "weekly_planning",
      payload: { weekStarting: "2026-11-09" },
    });
    const replay = await send(command, timestamp);
    expect(((await replay.json()) as { job: unknown }).job).toBeNull();
    const nextClaim = await send({ action: "claim", workerId: "new-request" });
    expect(((await nextClaim.json()) as { job: unknown }).job).toMatchObject({
      kind: "weekly_planning",
    });
  });

  type Lease = { id: string; lease_token: string; lease_expires_at: string };
  async function claimFresh(kind = "weekly_planning") {
    await db.execute(
      sql`UPDATE automation_jobs SET status = 'succeeded' WHERE tenant_id = ${tenantId}::uuid`,
    );
    await send({
      action: "enqueue",
      idempotencyKey: crypto.randomUUID(),
      kind,
      payload: {},
    });
    const timestamp = String(Date.now());
    const command = {
      action: "claim",
      workerId: `worker-${crypto.randomUUID()}`,
    };
    const lease = (
      (await (await send(command, timestamp)).json()) as { job: Lease }
    ).job;
    return { lease, command, timestamp };
  }
  const expiresIn = async (jobId: string) =>
    Number(
      (
        (
          await db.execute(
            sql`SELECT extract(epoch FROM lease_expires_at - now())::float8 AS s FROM automation_jobs WHERE id = ${jobId}::uuid`,
          )
        ).rows[0] as { s: number }
      ).s,
    );

  it("renews only the caller's current lease, capped after the claim", async () => {
    const { lease } = await claimFresh();
    await db.execute(
      sql`UPDATE automation_jobs SET lease_expires_at = now() + interval '10 seconds' WHERE id = ${lease.id}::uuid`,
    );
    const renewed = await send({
      action: "heartbeat",
      jobId: lease.id,
      leaseToken: lease.lease_token,
    });
    expect(renewed.status).toBe(200);
    expect(((await renewed.json()) as { job: { id: string } }).job.id).toBe(
      lease.id,
    );
    expect(await expiresIn(lease.id)).toBeGreaterThan(290);
    expect(
      (
        await send({
          action: "heartbeat",
          jobId: lease.id,
          leaseToken: crypto.randomUUID(),
        })
      ).status,
    ).toBe(409);
    // Never extended past an hour after the claim, and never shortened.
    await db.execute(
      sql`UPDATE automation_jobs SET claimed_at = now() - interval '58 minutes', lease_expires_at = now() + interval '30 seconds' WHERE id = ${lease.id}::uuid`,
    );
    expect(
      (
        await send({
          action: "heartbeat",
          jobId: lease.id,
          leaseToken: lease.lease_token,
        })
      ).status,
    ).toBe(200);
    const capped = await expiresIn(lease.id);
    expect(capped).toBeGreaterThan(100);
    expect(capped).toBeLessThanOrEqual(120);
    await db.execute(
      sql`UPDATE automation_jobs SET claimed_at = now() - interval '2 hours' WHERE id = ${lease.id}::uuid`,
    );
    expect(
      (
        await send({
          action: "heartbeat",
          jobId: lease.id,
          leaseToken: lease.lease_token,
        })
      ).status,
    ).toBe(200);
    expect(await expiresIn(lease.id)).toBeGreaterThan(100);
    // The renewed lease still completes; an expired one cannot be renewed.
    expect(
      (
        await send({
          action: "complete",
          jobId: lease.id,
          leaseToken: lease.lease_token,
          outcome: "succeeded",
          result: {},
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await send({
          action: "heartbeat",
          jobId: lease.id,
          leaseToken: lease.lease_token,
        })
      ).status,
    ).toBe(409);
    const second = (await claimFresh()).lease;
    await db.execute(
      sql`UPDATE automation_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = ${second.id}::uuid`,
    );
    expect(
      (
        await send({
          action: "heartbeat",
          jobId: second.id,
          leaseToken: second.lease_token,
        })
      ).status,
    ).toBe(409);
  });

  it("fails a job terminally, with an event, once its lease has expired the maximum number of times", async () => {
    const { lease } = await claimFresh("production");
    await db.execute(
      sql`UPDATE automation_jobs SET attempts = ${AUTOMATION_MAX_ATTEMPTS - 1}, lease_expires_at = now() - interval '1 second' WHERE id = ${lease.id}::uuid`,
    );
    // One attempt remains: it is reclaimed.
    const reclaimed = (
      (await (await send({ action: "claim", workerId: "retry" })).json()) as {
        job: Lease & { attempts: number };
      }
    ).job;
    expect(reclaimed).toMatchObject({
      id: lease.id,
      attempts: AUTOMATION_MAX_ATTEMPTS,
    });
    await db.execute(
      sql`UPDATE automation_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = ${lease.id}::uuid`,
    );
    const next = await send({ action: "claim", workerId: "after-exhaustion" });
    expect(((await next.json()) as { job: unknown }).job).toBeNull();
    const [job] = (
      await db.execute(
        sql`SELECT status, error, lease_expires_at FROM automation_jobs WHERE id = ${lease.id}::uuid`,
      )
    ).rows as {
      status: string;
      error: string;
      lease_expires_at: Date | null;
    }[];
    expect(job).toMatchObject({ status: "failed", lease_expires_at: null });
    expect(job.error).toMatch(/attempts/);
    const events = (
      await db.execute(
        sql`SELECT event, details FROM automation_job_events WHERE job_id = ${lease.id}::uuid ORDER BY created_at`,
      )
    ).rows as { event: string; details: Record<string, unknown> }[];
    expect(events.at(-1)).toMatchObject({
      event: "failed",
      details: { reason: "max_attempts", attempts: AUTOMATION_MAX_ATTEMPTS },
    });
    // A late receipt from the last lease holder cannot resurrect it.
    expect(
      (
        await send({
          action: "complete",
          jobId: lease.id,
          leaseToken: reclaimed.lease_token,
          outcome: "succeeded",
          result: {},
        })
      ).status,
    ).toBe(409);
  });

  it("replays a lease-bearing claim receipt only within the short replay window", async () => {
    const { lease, command, timestamp } = await claimFresh();
    const replay = await send(command, timestamp);
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { job: Lease }).job.lease_token).toBe(
      lease.lease_token,
    );
    // Test-only: backdate the (append-only) receipt past the window.
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(
        sql`UPDATE automation_claim_receipts SET created_at = now() - make_interval(secs => ${AUTOMATION_CLAIM_REPLAY_SECONDS + 1}) WHERE tenant_id = ${tenantId}::uuid AND job_id = ${lease.id}::uuid`,
      );
    });
    const late = await send(command, timestamp);
    expect(late.status).toBe(409);
    const body = (await late.json()) as Record<string, unknown>;
    expect(JSON.stringify(body)).not.toContain(lease.lease_token);
    // The lease itself is unaffected and still completes.
    expect(
      (
        await send({
          action: "complete",
          jobId: lease.id,
          leaseToken: lease.lease_token,
          outcome: "succeeded",
          result: {},
        })
      ).status,
    ).toBe(200);
  });
});
