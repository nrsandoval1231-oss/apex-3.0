import type { Pool } from "pg";
import {
  artifactStorageKey,
  putArtifact,
  sha256Hex,
  type ArtifactStorage,
} from "./artifact-storage";

export type BackfillProblem = { id: string; reason: string };
export type BackfillResult = {
  apply: boolean;
  /** Legacy rows (content_base64 present) seen by this run. */
  inspected: number;
  /** Rows whose decoded bytes verified against content_hash (candidates to offload). */
  eligible: number;
  /** Rows actually moved to object storage by this run (always 0 without apply). */
  offloaded: number;
  /** Rows that cannot be offloaded because their bytes do not match the immutable hash. */
  mismatched: BackfillProblem[];
  failed: BackfillProblem[];
  aborted: boolean;
  /** Legacy rows still holding base64 after the run. */
  remaining: number;
};

type LegacyRow = {
  id: string;
  tenant_id: string;
  content_hash: string;
  content_base64: string;
  mime_type: string;
};

const MAX_BYTES = 6291456;
const MAX_FAILURES = 25;
/** Rows hold up to ~8 MiB of base64 each; never load more than this many at once. */
const MAX_BATCH = 10;
export const OFFLOAD_ROLE = "apex_artifact_offloader";
export const OFFLOAD_ROLE_MESSAGE = `The database principal running the backfill must be a member of the ${OFFLOAD_ROLE} role (GRANT ${OFFLOAD_ROLE} TO <backfill principal>); never grant it to the application/Hyperdrive role. No row was changed.`;

/**
 * Moves legacy base64 artifacts to object storage. Idempotent and resumable: only rows that
 * still hold base64 are visited, a row is changed only after (1) its decoded bytes hash to the
 * immutable content_hash, (2) the object was written AND read back with the same hash, and
 * (3) the database's own offload guard re-verified the bytes inside the UPDATE. Nothing is
 * deleted from either side; a failed or interrupted run leaves rows readable from base64.
 * Without `apply` nothing is written anywhere.
 */
export async function backfillProposalArtifacts(options: {
  pool: Pool;
  storage: ArtifactStorage | null;
  apply: boolean;
  batchSize?: number;
  /** Restrict the run to one tenant (staged rollout, tests). */
  tenantId?: string;
  log?: (message: string) => void;
}): Promise<BackfillResult> {
  const { pool, storage, apply } = options;
  const log = options.log ?? (() => undefined);
  const tenantId = options.tenantId ?? null;
  const batchSize = Math.max(1, Math.min(options.batchSize ?? MAX_BATCH, MAX_BATCH));
  if (apply && !storage) throw new Error("A storage backend is required with --apply");
  if (apply) {
    // Fail before writing anything when the database guard would refuse every offload.
    const gate = await pool
      .query<{ ok: boolean }>("select pg_has_role(current_user, $1, 'MEMBER') as ok", [OFFLOAD_ROLE])
      .catch(() => ({ rows: [{ ok: false }] }));
    if (!gate.rows[0].ok) throw new Error(OFFLOAD_ROLE_MESSAGE);
  }
  const result: BackfillResult = {
    apply,
    inspected: 0,
    eligible: 0,
    offloaded: 0,
    mismatched: [],
    failed: [],
    aborted: false,
    remaining: 0,
  };
  let cursor = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const { rows } = await pool.query<LegacyRow>(
      `select id, tenant_id, content_hash, content_base64, mime_type from proposal_artifacts
       where content_base64 is not null and id > $1 and ($3::uuid is null or tenant_id = $3::uuid)
       order by id limit $2`,
      [cursor, batchSize, tenantId],
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      cursor = row.id;
      result.inspected += 1;
      const bytes = new Uint8Array(Buffer.from(row.content_base64, "base64"));
      if (
        bytes.byteLength < 1 ||
        bytes.byteLength > MAX_BYTES ||
        (await sha256Hex(bytes)) !== row.content_hash
      ) {
        result.mismatched.push({ id: row.id, reason: "stored bytes do not match content_hash or size bound" });
        log(`MISMATCH ${row.id}: left untouched in PostgreSQL`);
        continue;
      }
      result.eligible += 1;
      if (!apply) continue;
      try {
        const key = artifactStorageKey(row.tenant_id, row.content_hash);
        await putArtifact(storage!, row.tenant_id, bytes, row.mime_type, row.content_hash);
        const readBack = await storage!.get(key);
        if (!readBack || readBack.byteLength !== bytes.byteLength || (await sha256Hex(readBack)) !== row.content_hash)
          throw new Error("stored object failed read-back verification");
        const client = await pool.connect();
        try {
          await client.query("begin");
          const update = await client.query(
            `update proposal_artifacts set content_base64 = null, storage_key = $2, byte_size = $3
             where id = $1 and content_base64 is not null`,
            [row.id, key, bytes.byteLength],
          );
          await client.query("commit");
          if (update.rowCount === 1) result.offloaded += 1;
        } catch (error) {
          await client.query("rollback").catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
        log(`offloaded ${row.id}`);
      } catch (error) {
        const gated = error instanceof Error && error.message.includes(OFFLOAD_ROLE);
        const reason = gated ? OFFLOAD_ROLE_MESSAGE : error instanceof Error ? error.message : "unknown failure";
        result.failed.push({ id: row.id, reason });
        log(`FAILED ${row.id}: ${reason}`);
        if (gated || result.failed.length >= MAX_FAILURES) {
          result.aborted = true;
          break;
        }
      }
    }
    if (result.aborted) break;
  }
  const remaining = await pool.query<{ count: string }>(
    "select count(*) from proposal_artifacts where content_base64 is not null and ($1::uuid is null or tenant_id = $1::uuid)",
    [tenantId],
  );
  result.remaining = Number(remaining.rows[0].count);
  return result;
}
