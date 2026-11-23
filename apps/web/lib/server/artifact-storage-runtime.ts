import {
  ArtifactStorageError,
  fileArtifactStorage,
  r2ArtifactStorage,
  type ArtifactStorage,
  type R2BucketLike,
} from "./artifact-storage";

let override: ArtifactStorage | undefined;

/** Test-only injection. Refuses to run outside Vitest so it cannot bypass production storage. */
export function setArtifactStorageForTests(storage: ArtifactStorage | undefined) {
  if (process.env.VITEST !== "true" || process.env.NODE_ENV === "production")
    throw new Error("Artifact storage can only be replaced under Vitest");
  override = storage;
}

const inWorkerRuntime = () =>
  (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ===
  "Cloudflare-Workers";

async function r2Binding(): Promise<R2BucketLike | undefined> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    // Synchronous lookup only reads the context the Worker (or `next dev`) already set; the
    // async form would start a wrangler proxy under plain `next start`.
    const { env } = getCloudflareContext();
    const bucket = (env as unknown as { ARTIFACTS?: R2BucketLike }).ARTIFACTS;
    return bucket && typeof bucket.put === "function" ? bucket : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Precedence (deterministic):
 *  1. Inside workerd: only the R2 `ARTIFACTS` binding. The filesystem is never used there (its
 *     virtual disk is ephemeral and would lose evidence) and APEX_ARTIFACT_STORAGE_DIR is ignored.
 *  2. Elsewhere (`next dev`, `next start`, tests): APEX_ARTIFACT_STORAGE_DIR when set.
 *  3. Otherwise the R2 binding when present (`next dev` with the local OpenNext context).
 *  4. Otherwise fail closed (503).
 */
export async function getArtifactStorage(): Promise<ArtifactStorage> {
  if (override) return override;
  if (inWorkerRuntime()) {
    const bucket = await r2Binding();
    if (bucket) return r2ArtifactStorage(bucket);
    throw new ArtifactStorageError("not-configured", "Artifact storage is not configured");
  }
  const directory = process.env.APEX_ARTIFACT_STORAGE_DIR?.trim();
  if (directory) return fileArtifactStorage(directory);
  const bucket = await r2Binding();
  if (bucket) return r2ArtifactStorage(bucket);
  throw new ArtifactStorageError("not-configured", "Artifact storage is not configured");
}
