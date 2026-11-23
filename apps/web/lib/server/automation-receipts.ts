import { sql, type SQL } from "drizzle-orm";
import { AUTOMATION_SIGNATURE_TOLERANCE_MS } from "../automation";

// Retention for `automation_claim_receipts` (the replay cache for signed claim requests).
//
// Why deletion is safe once a receipt is old enough: the receipt is keyed by
// sha256(`${timestamp}.${rawBody}`) and is consulted only for a request whose signature
// verifies, and verification rejects any request whose timestamp is more than
// AUTOMATION_SIGNATURE_TOLERANCE_MS away from "now". The request that created the receipt
// was accepted at created_at with a timestamp within one tolerance of it, so no replay of
// that exact request can be accepted after created_at + 2 * tolerance. A margin covers clock
// skew between the application and database hosts. The floor below is the larger of that
// bound and one day; the database enforces the same one-day floor in a trigger.
export const RECEIPT_CLOCK_SKEW_MARGIN_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
export const MIN_RECEIPT_RETENTION_DAYS = Math.ceil(
  Math.max(
    DAY_MS,
    2 * AUTOMATION_SIGNATURE_TOLERANCE_MS + RECEIPT_CLOCK_SKEW_MARGIN_MS,
  ) / DAY_MS,
);
export const MAX_RECEIPT_RETENTION_DAYS = 3650;
export const MAX_PURGE_BATCH = 5000;
export const DEFAULT_PURGE_BATCH = 500;

export class ReceiptRetentionError extends Error {}
/**
 * A concurrent claim made a receipt's job lease current after this batch selected it, and
 * the database guard refused the delete. The whole batch was rolled back (earlier batches
 * stay deleted); running the purge again is safe.
 */
export class ReceiptPurgeRetryError extends ReceiptRetentionError {}

type Executor = {
  execute(query: SQL): Promise<{ rows: unknown[]; rowCount: number | null }>;
};

export type PurgeResult = {
  apply: boolean;
  olderThanDays: number;
  batchSize: number;
  /** Receipts that satisfy the age rule and are not tied to a current lease (before this run). */
  eligible: number;
  /** Receipts deleted by this run (always 0 without apply). */
  deleted: number;
  batches: number;
  /** Oldest remaining eligible receipt, ISO timestamp, or null. */
  oldestEligible: string | null;
};

export function assertSafeRetention(olderThanDays: unknown): number {
  if (
    typeof olderThanDays !== "number" ||
    !Number.isInteger(olderThanDays) ||
    olderThanDays < MIN_RECEIPT_RETENTION_DAYS ||
    olderThanDays > MAX_RECEIPT_RETENTION_DAYS
  )
    throw new ReceiptRetentionError(
      `olderThanDays must be a whole number between ${MIN_RECEIPT_RETENTION_DAYS} and ${MAX_RECEIPT_RETENTION_DAYS}: a signed claim request can be replayed for ${AUTOMATION_SIGNATURE_TOLERANCE_MS / 60_000} minutes either side of its timestamp, so younger receipts must be kept`,
    );
  return olderThanDays;
}

function assertBatch(batchSize: unknown): number {
  if (
    typeof batchSize !== "number" ||
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > MAX_PURGE_BATCH
  )
    throw new ReceiptRetentionError(
      `batchSize must be a whole number between 1 and ${MAX_PURGE_BATCH}`,
    );
  return batchSize;
}

// Receipts whose job still holds a current lease are never eligible: a worker may be
// about to replay that claim. (The database guard repeats this rule.)
const eligibleRows = (days: number, tenantId: string | undefined) => sql`
  r.created_at < now() - make_interval(days => ${days})
  AND (${tenantId ?? null}::uuid IS NULL OR r.tenant_id = ${tenantId ?? null}::uuid)
  AND NOT EXISTS (
    SELECT 1 FROM automation_jobs j
    WHERE j.tenant_id = r.tenant_id AND j.id = r.job_id
      AND j.status = 'running' AND j.lease_expires_at > now()
  )`;

/**
 * Deletes claim receipts older than `olderThanDays` in bounded batches. Dry run unless
 * `apply` is true. Each batch is one statement: rows are chosen oldest first with
 * FOR UPDATE SKIP LOCKED, so a receipt that a concurrent claim holds or is replaying is
 * skipped rather than waited on or deleted. Re-running is idempotent. Deleting requires a
 * database principal that is a member of apex_automation_receipt_purger.
 */
export async function purgeAutomationClaimReceipts(
  db: Executor,
  options: {
    olderThanDays: number;
    batchSize?: number;
    apply?: boolean;
    tenantId?: string;
  },
): Promise<PurgeResult> {
  const olderThanDays = assertSafeRetention(options.olderThanDays);
  const batchSize = assertBatch(options.batchSize ?? DEFAULT_PURGE_BATCH);
  const apply = options.apply === true;
  const tenantId = options.tenantId;

  const summary = await db.execute(sql`
    SELECT count(*)::int AS eligible, min(r.created_at) AS oldest
    FROM automation_claim_receipts r WHERE ${eligibleRows(olderThanDays, tenantId)}`);
  const row = summary.rows[0] as { eligible: number; oldest: Date | null };
  const result: PurgeResult = {
    apply,
    olderThanDays,
    batchSize,
    eligible: row.eligible,
    deleted: 0,
    batches: 0,
    oldestEligible: row.oldest ? new Date(row.oldest).toISOString() : null,
  };
  if (!apply) return result;

  for (;;) {
    const batch = await db
      .execute(sql`
      WITH doomed AS (
        SELECT r.tenant_id, r.request_hash
        FROM automation_claim_receipts r
        WHERE ${eligibleRows(olderThanDays, tenantId)}
        ORDER BY r.created_at, r.tenant_id, r.request_hash
        LIMIT ${batchSize}
        FOR UPDATE OF r SKIP LOCKED
      )
      DELETE FROM automation_claim_receipts d USING doomed
      WHERE d.tenant_id = doomed.tenant_id AND d.request_hash = doomed.request_hash
      RETURNING d.request_hash`)
      .catch((error: unknown) => {
        // Surface the database guard's explanation (role, age or lease rule), not the SQL text.
        const cause = (error as { cause?: { message?: string } }).cause?.message;
        if (cause && /job lease is current/.test(cause))
          throw new ReceiptPurgeRetryError(
            "A claim started on a receipt while it was being purged; this batch was rolled back. Nothing is wrong: run the purge again.",
          );
        throw cause ? new ReceiptRetentionError(cause) : error;
      });
    const count = batch.rows.length;
    if (count > 0) result.batches++;
    result.deleted += count;
    // SKIP LOCKED fills the limit from unlocked rows, so a short batch means none are left.
    if (count < batchSize) return result;
  }
}
