/**
 * Private, content-addressed object storage for proposal artifacts (PDF/HTML bytes).
 *
 * Keys are `proposal-artifacts/{tenantId}/{sha256}`. The tenant is part of the key and the
 * key is derived from the hash of the bytes, so
 *  - an object is never legitimately "changed": different bytes always have a different key,
 *    and writing is idempotent: `putArtifact` skips the write when a verified object is
 *    already present (so bucket lock/retention rules that forbid overwrite keep working) and
 *    only rewrites an object that is missing or fails verification;
 *  - a transaction that rolls back after the object was written only leaves an orphan
 *    object that no database row references. It is unreachable and harmless (it is private,
 *    tenant-scoped, and identical to what a retry would write);
 *  - a database row can only point at its own tenant's key (also enforced by a CHECK).
 *
 * This module is free of Next.js, OpenNext and database imports so that the Worker fixture and
 * the backfill script can use it. Backend selection lives in `artifact-storage-runtime.ts`.
 */

export type ArtifactPutOptions = { contentType: string; sha256: string };

export interface ArtifactStorage {
  /** Stores `bytes` under `key`. Rejects when sha256(bytes) differs from `options.sha256`. */
  put(key: string, bytes: Uint8Array, options: ArtifactPutOptions): Promise<void>;
  /** Returns the object bytes, or null when the object does not exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Returns the object size, or null when the object does not exist. */
  head(key: string): Promise<{ size: number } | null>;
}

/** Largest artifact accepted (matches the database byte_size bound). */
export const MAX_ARTIFACT_BYTES = 6291456;

export type ArtifactStorageFailure =
  | "not-configured"
  | "unavailable"
  | "missing"
  | "corrupt"
  | "too-large";

export class ArtifactStorageError extends Error {
  constructor(
    public readonly code: ArtifactStorageFailure,
    message: string,
    /** Error class of the underlying provider failure (never its message). */
    public readonly causeName?: string,
  ) {
    super(message);
    this.name = "ArtifactStorageError";
  }
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_PATTERN = new RegExp(`^proposal-artifacts/(${UUID})/([0-9a-f]{64})$`);
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const UUID_PATTERN = new RegExp(`^${UUID}$`);

/** The only storage key a row may use: derived from validated tenant and content hash. */
export function artifactStorageKey(tenantId: string, sha256: string) {
  if (!UUID_PATTERN.test(tenantId) || !HASH_PATTERN.test(sha256))
    throw new ArtifactStorageError("corrupt", "Invalid artifact identity");
  return `proposal-artifacts/${tenantId}/${sha256}`;
}

/** Strictly validates a key and returns its parts. Never joins or interprets other input. */
export function parseArtifactKey(key: string) {
  const match = typeof key === "string" ? KEY_PATTERN.exec(key) : null;
  if (!match) throw new ArtifactStorageError("corrupt", "Invalid artifact key");
  return { tenantId: match[1], sha256: match[2] };
}

export async function sha256Hex(bytes: Uint8Array) {
  const view = new Uint8Array(bytes.byteLength);
  view.set(bytes);
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", view)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}

async function assertPutDigest(
  key: string,
  bytes: Uint8Array,
  options: ArtifactPutOptions,
) {
  const { sha256 } = parseArtifactKey(key);
  if (options.sha256 !== sha256 || (await sha256Hex(bytes)) !== sha256)
    throw new ArtifactStorageError("corrupt", "Artifact bytes do not match their key");
}

/** In-memory backend for tests. `objects` is exposed so tests can tamper with or inspect bytes. */
export function memoryArtifactStorage() {
  const objects = new Map<string, Uint8Array>();
  const storage: ArtifactStorage & { objects: Map<string, Uint8Array> } = {
    objects,
    async put(key, bytes, options) {
      await assertPutDigest(key, bytes, options);
      objects.set(key, new Uint8Array(bytes));
    },
    async get(key) {
      parseArtifactKey(key);
      const bytes = objects.get(key);
      return bytes ? new Uint8Array(bytes) : null;
    },
    async head(key) {
      parseArtifactKey(key);
      const bytes = objects.get(key);
      return bytes ? { size: bytes.byteLength } : null;
    },
  };
  return storage;
}

/**
 * Local-filesystem backend for development, Playwright and `next start` with DATABASE_URL.
 * Node-only: `node:fs` is imported lazily so this path is never evaluated in the Worker.
 * Paths are built only from the validated tenant UUID and hash, never from raw input.
 */
export function fileArtifactStorage(directory: string): ArtifactStorage {
  if (!directory || directory.includes("\0"))
    throw new ArtifactStorageError("not-configured", "Artifact storage is not configured");
  async function locate(key: string) {
    const { tenantId, sha256 } = parseArtifactKey(key);
    const [fs, path] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const root = path.resolve(directory);
    const folder = path.join(root, tenantId);
    return { fs, path, folder, file: path.join(folder, sha256) };
  }
  return {
    async put(key, bytes, options) {
      await assertPutDigest(key, bytes, options);
      const { fs, folder, file } = await locate(key);
      await fs.mkdir(folder, { recursive: true });
      // Write-then-rename so a reader never observes a partial object.
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, bytes, { flag: "wx" });
        await fs.rename(temporary, file);
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    },
    async get(key) {
      const { fs, file } = await locate(key);
      try {
        return new Uint8Array(await fs.readFile(file));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async head(key) {
      const { fs, file } = await locate(key);
      try {
        return { size: (await fs.stat(file)).size };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
  };
}

/** The subset of Cloudflare's `R2Bucket` this module relies on (no workers-types dependency). */
export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView,
    options?: { httpMetadata?: { contentType?: string }; sha256?: string },
  ): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  head(key: string): Promise<{ size: number } | null>;
}

/** Cloudflare R2 backend. R2 verifies the supplied SHA-256 before it accepts the object. */
export function r2ArtifactStorage(bucket: R2BucketLike): ArtifactStorage {
  return {
    async put(key, bytes, options) {
      const { sha256 } = parseArtifactKey(key);
      if (options.sha256 !== sha256)
        throw new ArtifactStorageError("corrupt", "Artifact bytes do not match their key");
      await bucket.put(key, bytes, {
        httpMetadata: { contentType: options.contentType },
        sha256: options.sha256,
      });
    },
    async get(key) {
      parseArtifactKey(key);
      const object = await bucket.get(key);
      return object ? new Uint8Array(await object.arrayBuffer()) : null;
    },
    async head(key) {
      parseArtifactKey(key);
      const object = await bucket.head(key);
      return object ? { size: object.size } : null;
    },
  };
}

/** Normalizes any backend failure so callers never see provider messages or keys. */
async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ArtifactStorageError) throw error;
    throw new ArtifactStorageError(
      "unavailable",
      "Artifact storage is unavailable",
      error instanceof Error ? error.name : typeof error,
    );
  }
}

/**
 * Writes an artifact under its content-addressed key. Throws ArtifactStorageError only.
 *
 * Idempotent: when an object already exists with the expected size AND the expected SHA-256
 * (it is read back and hashed), nothing is written. A retry therefore never rewrites identical
 * bytes and still works when a bucket lock/retention rule forbids overwriting. An object that
 * exists but is the wrong size or hash is rewritten (self-heal); if the backend refuses, the
 * write fails with "unavailable" and the caller commits nothing, so no row can ever reference
 * an object that has not been verified.
 */
export async function putArtifact(
  storage: ArtifactStorage,
  tenantId: string,
  bytes: Uint8Array,
  contentType: string,
  sha256: string,
) {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_ARTIFACT_BYTES)
    throw new ArtifactStorageError("too-large", "Artifact exceeds the size limit");
  const key = artifactStorageKey(tenantId, sha256);
  const existing = await guarded(() => storage.head(key));
  if (existing && existing.size === bytes.byteLength) {
    const stored = await guarded(() => storage.get(key));
    if (stored && stored.byteLength === bytes.byteLength && (await sha256Hex(stored)) === sha256)
      return { key, byteSize: bytes.byteLength };
  }
  await guarded(() => storage.put(key, bytes, { contentType, sha256 }));
  return { key, byteSize: bytes.byteLength };
}

export type StoredArtifactRow = {
  tenantId: string;
  contentHash: string;
  contentBase64: string | null;
  storageKey: string | null;
  byteSize: number | null;
};

/**
 * Loads artifact bytes (object storage, or legacy base64 until a row is offloaded) and
 * verifies them against the immutable hash and size before returning anything.
 * `storage` is only resolved for rows that live in object storage.
 */
export async function readArtifactBytes(
  row: StoredArtifactRow,
  storage: () => Promise<ArtifactStorage>,
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (row.storageKey !== null) {
    // The key must be exactly this row's own tenant and hash, never another tenant's object.
    if (row.storageKey !== artifactStorageKey(row.tenantId, row.contentHash))
      throw new ArtifactStorageError("corrupt", "Artifact key does not match its evidence");
    const backend = await guarded(storage);
    const found = await guarded(() => backend.get(row.storageKey!));
    if (!found) throw new ArtifactStorageError("missing", "Artifact object is missing");
    bytes = found;
  } else if (row.contentBase64 !== null) {
    bytes = new Uint8Array(Buffer.from(row.contentBase64, "base64"));
  } else {
    throw new ArtifactStorageError("missing", "Artifact has no stored content");
  }
  if (
    (row.byteSize !== null && bytes.byteLength !== row.byteSize) ||
    (await sha256Hex(bytes)) !== row.contentHash
  )
    throw new ArtifactStorageError("corrupt", "Artifact bytes failed verification");
  return bytes;
}
