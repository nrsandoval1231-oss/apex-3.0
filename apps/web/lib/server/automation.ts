import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  AUTOMATION_CLAIM_REPLAY_SECONDS,
  AUTOMATION_LEASE_SECONDS,
  AUTOMATION_MAX_ATTEMPTS,
  AUTOMATION_MAX_LEASE_SECONDS,
  canonicalJson,
  parseAutomationRequest,
  verifyAutomationSignature,
} from "../automation";
import { getDatabase } from "./db";
import { readTextBody } from "./http";
import { reportServerError } from "./observability";

export class AutomationError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function configuration() {
  const secret = process.env.APEX_AUTOMATION_HMAC_SECRET;
  const tenantId = process.env.APEX_AUTOMATION_TENANT_ID;
  if (!secret || secret.length < 32 || !tenantId)
    throw new AutomationError(503, "Automation integration is not configured");
  return { secret, tenantId };
}

export async function handleAutomation(request: Request): Promise<Response> {
  try {
    if (request.method !== "POST")
      throw new AutomationError(405, "POST required");
    const { secret, tenantId } = configuration();
    const rawBody = await readTextBody(request, {
      limit: 16_384,
      fail: (failure) =>
        failure === "missing"
          ? new AutomationError(400, "Request body is required")
          : new AutomationError(413, "Request body is too large"),
    });
    const timestamp = request.headers.get("x-apex-timestamp");
    if (
      !(await verifyAutomationSignature({
        secret,
        rawBody,
        timestamp,
        signature: request.headers.get("x-apex-signature"),
      }))
    )
      throw new AutomationError(401, "Invalid or expired automation signature");
    let command;
    try {
      command = parseAutomationRequest(rawBody);
    } catch (error) {
      throw new AutomationError(
        400,
        error instanceof Error ? error.message : "Invalid automation request",
      );
    }
    const claimRequestHash =
      command.action === "claim"
        ? createHash("sha256").update(`${timestamp}.${rawBody}`).digest("hex")
        : undefined;
    const db = await getDatabase();
    const response = await db.transaction(async (tx) => {
      if (command.action === "enqueue") {
        const digest = createHash("sha256")
          .update(canonicalJson(command.payload))
          .digest("hex");
        const inserted = await tx.execute(sql`
          INSERT INTO automation_jobs (id, tenant_id, idempotency_key, kind, status, payload, payload_digest)
          VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${command.idempotencyKey}::uuid, ${command.kind}, 'queued', ${JSON.stringify(command.payload)}::jsonb, ${digest})
          ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id, kind, status, created_at
        `);
        let row = inserted.rows[0] as Record<string, unknown> | undefined;
        const created = Boolean(row);
        if (!row) {
          const existing = await tx.execute(
            sql`SELECT id, kind, status, created_at, payload_digest FROM automation_jobs WHERE tenant_id = ${tenantId}::uuid AND idempotency_key = ${command.idempotencyKey}::uuid FOR UPDATE`,
          );
          row = existing.rows[0] as Record<string, unknown> | undefined;
          if (!row)
            throw new AutomationError(
              409,
              "Idempotency conflict; retry the request",
            );
          if (row.payload_digest !== digest || row.kind !== command.kind)
            throw new AutomationError(
              409,
              "Idempotency key was already used for a different job",
            );
        }
        if (created)
          await tx.execute(
            sql`INSERT INTO automation_job_events (id, tenant_id, job_id, event, details) VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${row.id}::uuid, 'queued', '{}'::jsonb)`,
          );
        return {
          job: {
            id: row.id,
            kind: row.kind,
            status: row.status,
            createdAt: row.created_at,
          },
          duplicate: !created,
        };
      }
      if (command.action === "claim") {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:${claimRequestHash}`}, 0))`,
        );
        const priorReceipt = await tx.execute(sql`
          SELECT job_id, response, created_at > now() - make_interval(secs => ${AUTOMATION_CLAIM_REPLAY_SECONDS}) AS replayable
          FROM automation_claim_receipts
          WHERE tenant_id = ${tenantId}::uuid AND request_hash = ${claimRequestHash} FOR UPDATE
        `);
        const prior = priorReceipt.rows[0] as
          | {
              job_id: string | null;
              response: { job: Record<string, unknown> | null };
              replayable: boolean;
            }
          | undefined;
        if (prior) {
          if (prior.job_id) {
            // Lost-response recovery is immediate; after the replay window a byte-identical
            // signed request no longer discloses the lease token or job payload.
            if (!prior.replayable)
              throw new AutomationError(
                409,
                "Claim replay window has elapsed; send a new claim",
              );
            const leaseToken = prior.response.job?.lease_token;
            const stillCurrent = await tx.execute(sql`
              SELECT id FROM automation_jobs WHERE tenant_id = ${tenantId}::uuid AND id = ${prior.job_id}::uuid
                AND status = 'running' AND lease_token = ${leaseToken}::uuid AND lease_expires_at > now()
            `);
            if (!stillCurrent.rows[0])
              throw new AutomationError(
                409,
                "Claim replay lease is expired or has been replaced",
              );
          }
          return prior.response;
        }
        // Jobs whose lease expired AUTOMATION_MAX_ATTEMPTS times are failed terminally (with an
        // event) instead of being reclaimed forever. Rows another claim holds are left for it.
        const exhaustedError = `Lease expired after ${AUTOMATION_MAX_ATTEMPTS} attempts without a completion receipt`;
        await tx.execute(sql`
          WITH exhausted AS (
            SELECT id FROM automation_jobs
            WHERE tenant_id = ${tenantId}::uuid AND status = 'running' AND lease_expires_at < now()
              AND attempts >= ${AUTOMATION_MAX_ATTEMPTS}
            FOR UPDATE SKIP LOCKED
          ), failed AS (
            UPDATE automation_jobs j SET status = 'failed', error = ${exhaustedError}, lease_expires_at = NULL, updated_at = now()
            FROM exhausted WHERE j.id = exhausted.id RETURNING j.id, j.attempts
          )
          INSERT INTO automation_job_events (id, tenant_id, job_id, event, details)
          SELECT gen_random_uuid(), ${tenantId}::uuid, failed.id, 'failed',
            jsonb_build_object('error', ${exhaustedError}::text, 'reason', 'max_attempts', 'attempts', failed.attempts)
          FROM failed
        `);
        const token = randomUUID();
        const claimed = await tx.execute(sql`
          WITH candidate AS (
            SELECT id FROM automation_jobs
            WHERE tenant_id = ${tenantId}::uuid AND (status = 'queued' OR (status = 'running' AND lease_expires_at < now()
              AND attempts < ${AUTOMATION_MAX_ATTEMPTS}))
              AND kind <> 'meta_publish'
            ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
          )
          UPDATE automation_jobs j SET status = 'running', worker_id = ${command.workerId}, lease_token = ${token}::uuid,
            claimed_at = now(), lease_expires_at = now() + make_interval(secs => ${AUTOMATION_LEASE_SECONDS}), attempts = attempts + 1, updated_at = now()
          FROM candidate WHERE j.id = candidate.id RETURNING j.id, j.kind, j.payload, j.lease_token, j.lease_expires_at, j.attempts
        `);
        const row = claimed.rows[0] as Record<string, unknown> | undefined;
        if (!row) {
          const idle = { job: null };
          await tx.execute(
            sql`INSERT INTO automation_claim_receipts (tenant_id, request_hash, job_id, response) VALUES (${tenantId}::uuid, ${claimRequestHash}, NULL, ${JSON.stringify(idle)}::jsonb)`,
          );
          return idle;
        }
        await tx.execute(
          sql`INSERT INTO automation_job_events (id, tenant_id, job_id, event, details) VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${row.id}::uuid, 'claimed', ${JSON.stringify({ workerId: command.workerId })}::jsonb)`,
        );
        const receipt = { job: row };
        await tx.execute(
          sql`INSERT INTO automation_claim_receipts (tenant_id, request_hash, job_id, response) VALUES (${tenantId}::uuid, ${claimRequestHash}, ${row.id}::uuid, ${JSON.stringify(receipt)}::jsonb)`,
        );
        return receipt;
      }
      if (command.action === "heartbeat") {
        // Renews only the caller's own current lease, capped at AUTOMATION_MAX_LEASE_SECONDS after
        // the claim. Idempotent; no event is journaled for routine renewals.
        const renewed = await tx.execute(sql`
          UPDATE automation_jobs SET lease_expires_at = GREATEST(lease_expires_at, LEAST(
              now() + make_interval(secs => ${AUTOMATION_LEASE_SECONDS}),
              claimed_at + make_interval(secs => ${AUTOMATION_MAX_LEASE_SECONDS}))), updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${command.jobId}::uuid AND status = 'running'
            AND lease_token = ${command.leaseToken}::uuid AND lease_expires_at > now()
          RETURNING id, lease_expires_at
        `);
        const row = renewed.rows[0] as Record<string, unknown> | undefined;
        if (!row)
          throw new AutomationError(409, "Job lease is invalid or expired");
        return { job: row };
      }
      const previous = await tx.execute(sql`
        SELECT status, lease_token, result, error FROM automation_jobs
        WHERE tenant_id = ${tenantId}::uuid AND id = ${command.jobId}::uuid FOR UPDATE
      `);
      const completedBefore = previous.rows[0] as
        Record<string, unknown> | undefined;
      if (
        completedBefore &&
        ["succeeded", "failed"].includes(String(completedBefore.status))
      ) {
        const same =
          completedBefore.status === command.outcome &&
          completedBefore.lease_token === command.leaseToken &&
          canonicalJson(completedBefore.result ?? null) ===
            canonicalJson(command.result ?? null) &&
          (completedBefore.error ?? null) === (command.error ?? null);
        if (!same)
          throw new AutomationError(
            409,
            "Job has already been completed with a different receipt",
          );
        return {
          job: { id: command.jobId, status: completedBefore.status },
          duplicate: true,
        };
      }
      const updated = await tx.execute(sql`
        UPDATE automation_jobs SET status = ${command.outcome}, result = ${command.result ? JSON.stringify(command.result) : null}::jsonb,
          error = ${command.error ?? null}, lease_expires_at = NULL, updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${command.jobId}::uuid AND status = 'running' AND lease_token = ${command.leaseToken}::uuid AND lease_expires_at > now()
        RETURNING id, status
      `);
      const row = updated.rows[0] as Record<string, unknown> | undefined;
      if (!row)
        throw new AutomationError(409, "Job lease is invalid or expired");
      await tx.execute(
        sql`INSERT INTO automation_job_events (id, tenant_id, job_id, event, details) VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${row.id}::uuid, ${command.outcome}, ${JSON.stringify({ error: command.error ?? null })}::jsonb)`,
      );
      return { job: row, duplicate: false };
    });
    return Response.json(response, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    const status = error instanceof AutomationError ? error.status : 500;
    if (status === 500)
      reportServerError(error, { route: "automation", status });
    return Response.json(
      {
        error:
          status === 500
            ? "Automation request failed"
            : error instanceof Error
              ? error.message
              : "Automation request failed",
      },
      { status, headers: { "cache-control": "no-store" } },
    );
  }
}
