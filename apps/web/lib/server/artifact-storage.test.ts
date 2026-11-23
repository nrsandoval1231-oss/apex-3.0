import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ArtifactStorageError,
  MAX_ARTIFACT_BYTES,
  artifactStorageKey,
  fileArtifactStorage,
  memoryArtifactStorage,
  parseArtifactKey,
  putArtifact,
  r2ArtifactStorage,
  readArtifactBytes,
  sha256Hex,
  type ArtifactStorage,
  type R2BucketLike,
} from "./artifact-storage";
import {
  getArtifactStorage,
  setArtifactStorageForTests,
} from "./artifact-storage-runtime";

const tenantId = "6f1f2a90-4c0e-4d6b-9c0e-0123456789ab";
const otherTenant = "7a2e3b01-5d1f-4e7c-8d1f-123456789abc";
const bytes = new TextEncoder().encode("%PDF-1.7 fictional artifact bytes");

async function fixture() {
  const sha256 = await sha256Hex(bytes);
  return { sha256, key: artifactStorageKey(tenantId, sha256) };
}

describe("artifact keys", () => {
  it("are derived only from a validated tenant UUID and SHA-256", async () => {
    const { sha256, key } = await fixture();
    expect(key).toBe(`proposal-artifacts/${tenantId}/${sha256}`);
    expect(parseArtifactKey(key)).toEqual({ tenantId, sha256 });
    for (const bad of [
      `proposal-artifacts/${tenantId}/${sha256.toUpperCase()}`,
      `proposal-artifacts/${tenantId.toUpperCase()}/${sha256}`,
      `proposal-artifacts/../${sha256}`,
      `proposal-artifacts/${tenantId}/../${otherTenant}/${sha256}`,
      `proposal-artifacts/${tenantId}/${sha256}/extra`,
      `proposal-artifacts/${tenantId}/${sha256}\n`,
      `/proposal-artifacts/${tenantId}/${sha256}`,
      `other/${tenantId}/${sha256}`,
      "",
    ])
      expect(() => parseArtifactKey(bad), bad).toThrow(ArtifactStorageError);
    expect(() => artifactStorageKey("../etc", sha256)).toThrow(
      ArtifactStorageError,
    );
    expect(() => artifactStorageKey(tenantId, "abc")).toThrow(
      ArtifactStorageError,
    );
  });
});

function contract(
  name: string,
  create: () => Promise<{
    storage: ArtifactStorage;
    cleanup?: () => Promise<void>;
  }>,
) {
  describe(`${name} backend`, () => {
    let current: Awaited<ReturnType<typeof create>>;
    beforeEach(async () => {
      current = await create();
    });
    afterEach(async () => {
      await current.cleanup?.();
    });
    it("round-trips bytes, is idempotent, and reports size", async () => {
      const { sha256, key } = await fixture();
      const { storage } = current;
      expect(await storage.get(key)).toBeNull();
      expect(await storage.head(key)).toBeNull();
      await storage.put(key, bytes, { contentType: "application/pdf", sha256 });
      await storage.put(key, bytes, { contentType: "application/pdf", sha256 });
      expect(
        Buffer.from((await storage.get(key))!).equals(Buffer.from(bytes)),
      ).toBe(true);
      expect(await storage.head(key)).toEqual({ size: bytes.byteLength });
    });
    it("rejects bytes that do not hash to the key and malformed keys", async () => {
      const { sha256, key } = await fixture();
      const { storage } = current;
      await expect(
        storage.put(key, new TextEncoder().encode("different"), {
          contentType: "application/pdf",
          sha256,
        }),
      ).rejects.toBeInstanceOf(ArtifactStorageError);
      await expect(
        storage.put(key, bytes, {
          contentType: "application/pdf",
          sha256: "0".repeat(64),
        }),
      ).rejects.toBeInstanceOf(ArtifactStorageError);
      expect(await storage.get(key)).toBeNull();
      await expect(
        storage.get("proposal-artifacts/../../secret"),
      ).rejects.toBeInstanceOf(ArtifactStorageError);
      await expect(
        storage.put("../escape", bytes, {
          contentType: "application/pdf",
          sha256,
        }),
      ).rejects.toBeInstanceOf(ArtifactStorageError);
    });
    it("isolates tenants by key", async () => {
      const { sha256, key } = await fixture();
      await current.storage.put(key, bytes, {
        contentType: "application/pdf",
        sha256,
      });
      expect(
        await current.storage.get(artifactStorageKey(otherTenant, sha256)),
      ).toBeNull();
    });
  });
}

contract("in-memory", async () => ({ storage: memoryArtifactStorage() }));

let directory = "";
contract("filesystem", async () => {
  directory = await mkdtemp(join(tmpdir(), "apex-artifacts-test-"));
  return {
    storage: fileArtifactStorage(directory),
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
});

describe("filesystem backend specifics", () => {
  it("writes only below its root, leaves no temporary files and never follows raw keys", async () => {
    const root = await mkdtemp(join(tmpdir(), "apex-artifacts-test-"));
    try {
      const { sha256, key } = await fixture();
      const storage = fileArtifactStorage(root);
      await storage.put(key, bytes, { contentType: "application/pdf", sha256 });
      expect(await readdir(join(root, tenantId))).toEqual([sha256]);
      expect((await stat(join(root, tenantId, sha256))).size).toBe(
        bytes.byteLength,
      );
      await expect(
        storage.get(
          `proposal-artifacts/${tenantId}/..%2f..%2f${sha256.slice(6)}`,
        ),
      ).rejects.toBeInstanceOf(ArtifactStorageError);
      expect(() => fileArtifactStorage("")).toThrow(ArtifactStorageError);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function fakeBucket() {
  const store = new Map<string, Uint8Array>();
  const puts: Array<{ key: string; options: unknown }> = [];
  const bucket: R2BucketLike = {
    async put(key, value, options) {
      puts.push({ key, options });
      store.set(key, new Uint8Array(value as ArrayBufferView as Uint8Array));
      return {};
    },
    async get(key) {
      const value = store.get(key);
      return value
        ? {
            arrayBuffer: async () =>
              value.buffer.slice(
                value.byteOffset,
                value.byteOffset + value.byteLength,
              ) as ArrayBuffer,
          }
        : null;
    },
    async head(key) {
      const value = store.get(key);
      return value ? { size: value.byteLength } : null;
    },
  };
  return { bucket, store, puts };
}

describe("R2 backend wrapper", () => {
  it("passes the SHA-256 to R2 for integrity, sets the content type, and reads back", async () => {
    const { sha256, key } = await fixture();
    const { bucket, puts } = fakeBucket();
    const storage = r2ArtifactStorage(bucket);
    await storage.put(key, bytes, { contentType: "application/pdf", sha256 });
    expect(puts).toEqual([
      {
        key,
        options: { httpMetadata: { contentType: "application/pdf" }, sha256 },
      },
    ]);
    expect(
      Buffer.from((await storage.get(key))!).equals(Buffer.from(bytes)),
    ).toBe(true);
    expect(await storage.head(key)).toEqual({ size: bytes.byteLength });
    expect(
      await storage.get(artifactStorageKey(otherTenant, sha256)),
    ).toBeNull();
  });
  it("refuses a hash that is not the key's hash and malformed keys before calling R2", async () => {
    const { key } = await fixture();
    const { bucket, puts } = fakeBucket();
    const storage = r2ArtifactStorage(bucket);
    await expect(
      storage.put(key, bytes, {
        contentType: "application/pdf",
        sha256: "1".repeat(64),
      }),
    ).rejects.toBeInstanceOf(ArtifactStorageError);
    await expect(storage.get("proposal-artifacts/x")).rejects.toBeInstanceOf(
      ArtifactStorageError,
    );
    expect(puts).toHaveLength(0);
  });
});

describe("verified reads and writes", () => {
  async function stored(storage = memoryArtifactStorage()) {
    const sha256 = await sha256Hex(bytes);
    const result = await putArtifact(
      storage,
      tenantId,
      bytes,
      "application/pdf",
      sha256,
    );
    return {
      storage,
      sha256,
      row: {
        tenantId,
        contentHash: sha256,
        contentBase64: null,
        storageKey: result.key,
        byteSize: result.byteSize,
      },
    };
  }
  it("returns verified bytes from storage and from legacy base64", async () => {
    const { storage, sha256, row } = await stored();
    expect(
      Buffer.from(await readArtifactBytes(row, async () => storage)).equals(
        Buffer.from(bytes),
      ),
    ).toBe(true);
    const legacy = {
      tenantId,
      contentHash: sha256,
      contentBase64: Buffer.from(bytes).toString("base64"),
      storageKey: null,
      byteSize: null,
    };
    // Legacy rows never need storage to be configured.
    expect(
      Buffer.from(
        await readArtifactBytes(legacy, async () => {
          throw new Error("must not be called");
        }),
      ).equals(Buffer.from(bytes)),
    ).toBe(true);
    await expect(
      readArtifactBytes(
        {
          ...legacy,
          contentBase64: Buffer.from("tampered").toString("base64"),
        },
        async () => storage,
      ),
    ).rejects.toMatchObject({ code: "corrupt" });
  });
  it("fails closed with no bytes when the stored object was tampered with", async () => {
    const { storage, row } = await stored();
    storage.objects.set(
      row.storageKey,
      new TextEncoder().encode("%PDF-1.7 evil replacement"),
    );
    await expect(
      readArtifactBytes(row, async () => storage),
    ).rejects.toMatchObject({ code: "corrupt" });
    storage.objects.set(
      row.storageKey,
      new Uint8Array([...bytes.slice(0, -1), 0x21]),
    );
    await expect(
      readArtifactBytes(row, async () => storage),
    ).rejects.toMatchObject({ code: "corrupt" });
  });
  it("detects a size mismatch and a key that belongs to another tenant", async () => {
    const { storage, row, sha256 } = await stored();
    await expect(
      readArtifactBytes(
        { ...row, byteSize: row.byteSize + 1 },
        async () => storage,
      ),
    ).rejects.toMatchObject({ code: "corrupt" });
    const foreign = artifactStorageKey(otherTenant, sha256);
    storage.objects.set(foreign, new Uint8Array(bytes));
    await expect(
      readArtifactBytes({ ...row, storageKey: foreign }, async () => storage),
    ).rejects.toMatchObject({ code: "corrupt" });
  });
  it("reports a missing object and backend outages without provider detail", async () => {
    const { storage, row } = await stored();
    storage.objects.clear();
    await expect(
      readArtifactBytes(row, async () => storage),
    ).rejects.toMatchObject({ code: "missing" });
    const broken: ArtifactStorage = {
      put: async () => {
        throw new Error("secret-bucket.example failure");
      },
      get: async () => {
        throw new Error("secret-bucket.example failure");
      },
      head: async () => null,
    };
    await expect(
      readArtifactBytes(row, async () => broken),
    ).rejects.toMatchObject({
      code: "unavailable",
      message: "Artifact storage is unavailable",
    });
    await expect(
      putArtifact(broken, tenantId, bytes, "application/pdf", row.contentHash),
    ).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("backend selection", () => {
  const saved = process.env.APEX_ARTIFACT_STORAGE_DIR;
  afterEach(() => {
    setArtifactStorageForTests(undefined);
    if (saved === undefined) delete process.env.APEX_ARTIFACT_STORAGE_DIR;
    else process.env.APEX_ARTIFACT_STORAGE_DIR = saved;
  });
  it("fails closed when neither an R2 binding nor a local directory is configured", async () => {
    delete process.env.APEX_ARTIFACT_STORAGE_DIR;
    await expect(getArtifactStorage()).rejects.toMatchObject({
      code: "not-configured",
      message: "Artifact storage is not configured",
    });
  });
  it("uses the explicit local directory outside the Worker runtime", async () => {
    const root = await mkdtemp(join(tmpdir(), "apex-artifacts-test-"));
    process.env.APEX_ARTIFACT_STORAGE_DIR = root;
    try {
      const { sha256, key } = await fixture();
      await (
        await getArtifactStorage()
      ).put(key, bytes, { contentType: "application/pdf", sha256 });
      expect(
        (await readFile(join(root, tenantId, sha256))).equals(
          Buffer.from(bytes),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("only allows replacement under Vitest", () => {
    const original = process.env.VITEST;
    process.env.VITEST = "false";
    try {
      expect(() =>
        setArtifactStorageForTests(memoryArtifactStorage()),
      ).toThrow();
    } finally {
      process.env.VITEST = original;
    }
  });
});

describe("idempotent putArtifact", () => {
  function counting() {
    const inner = memoryArtifactStorage();
    const calls = { put: 0, get: 0, head: 0 };
    const storage = {
      objects: inner.objects,
      async put(...args: Parameters<ArtifactStorage["put"]>) {
        calls.put += 1;
        return inner.put(...args);
      },
      async get(key: string) {
        calls.get += 1;
        return inner.get(key);
      },
      async head(key: string) {
        calls.head += 1;
        return inner.head(key);
      },
    };
    return { storage, calls };
  }
  it("skips the write when a verified object of the expected size already exists", async () => {
    const { storage, calls } = counting();
    const sha256 = await sha256Hex(bytes);
    await putArtifact(storage, tenantId, bytes, "application/pdf", sha256);
    await putArtifact(storage, tenantId, bytes, "application/pdf", sha256);
    expect(calls.put).toBe(1);
  });
  it("still works when the backend forbids overwriting an existing object", async () => {
    const { storage } = counting();
    const sha256 = await sha256Hex(bytes);
    await putArtifact(storage, tenantId, bytes, "application/pdf", sha256);
    const locked: ArtifactStorage = {
      ...storage,
      put: async () => {
        throw new Error("object lock: overwrite denied");
      },
    };
    await expect(
      putArtifact(locked, tenantId, bytes, "application/pdf", sha256),
    ).resolves.toMatchObject({ byteSize: bytes.byteLength });
  });
  it("rewrites an object of the wrong size or hash, and fails closed if the backend refuses", async () => {
    const { storage, calls } = counting();
    const sha256 = await sha256Hex(bytes);
    const key = artifactStorageKey(tenantId, sha256);
    storage.objects.set(key, bytes.subarray(0, 5));
    await putArtifact(storage, tenantId, bytes, "application/pdf", sha256);
    expect(calls.put).toBe(1);
    expect(
      Buffer.from(storage.objects.get(key)!).equals(Buffer.from(bytes)),
    ).toBe(true);
    // Same size, different content: not trusted on size alone.
    storage.objects.set(key, new Uint8Array(bytes.length).fill(7));
    await putArtifact(storage, tenantId, bytes, "application/pdf", sha256);
    expect(calls.put).toBe(2);
    expect(
      Buffer.from(storage.objects.get(key)!).equals(Buffer.from(bytes)),
    ).toBe(true);
    storage.objects.set(key, bytes.subarray(0, 5));
    const locked: ArtifactStorage = {
      ...storage,
      put: async () => {
        throw new Error("object lock: overwrite denied");
      },
    };
    await expect(
      putArtifact(locked, tenantId, bytes, "application/pdf", sha256),
    ).rejects.toMatchObject({ code: "unavailable", causeName: "Error" });
  });
  it("rejects empty and oversized artifacts before touching storage", async () => {
    const { storage, calls } = counting();
    const huge = new Uint8Array(MAX_ARTIFACT_BYTES + 1);
    await expect(
      putArtifact(
        storage,
        tenantId,
        huge,
        "application/pdf",
        await sha256Hex(huge),
      ),
    ).rejects.toMatchObject({ code: "too-large" });
    await expect(
      putArtifact(
        storage,
        tenantId,
        new Uint8Array(0),
        "application/pdf",
        await sha256Hex(new Uint8Array(0)),
      ),
    ).rejects.toMatchObject({ code: "too-large" });
    expect(calls).toEqual({ put: 0, get: 0, head: 0 });
  });
});

describe("storage selection precedence", () => {
  const contextSymbol = Symbol.for("__cloudflare-context__");
  const saved = process.env.APEX_ARTIFACT_STORAGE_DIR;
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "apex-artifacts-test-"));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    delete (globalThis as Record<symbol, unknown>)[contextSymbol];
    if (saved === undefined) delete process.env.APEX_ARTIFACT_STORAGE_DIR;
    else process.env.APEX_ARTIFACT_STORAGE_DIR = saved;
    await rm(root, { recursive: true, force: true });
  });
  const bindR2 = () => {
    const fake = fakeBucket();
    (globalThis as Record<symbol, unknown>)[contextSymbol] = {
      env: { ARTIFACTS: fake.bucket },
      ctx: {},
      cf: {},
    };
    return fake;
  };
  it("prefers the local directory over an R2 binding outside workerd", async () => {
    const fake = bindR2();
    process.env.APEX_ARTIFACT_STORAGE_DIR = root;
    const { sha256, key } = await fixture();
    await (
      await getArtifactStorage()
    ).put(key, bytes, { contentType: "application/pdf", sha256 });
    expect(
      (await readFile(join(root, tenantId, sha256))).equals(Buffer.from(bytes)),
    ).toBe(true);
    expect(fake.puts).toHaveLength(0);
  });
  it("uses the R2 binding outside workerd when no directory is configured", async () => {
    const fake = bindR2();
    delete process.env.APEX_ARTIFACT_STORAGE_DIR;
    const { sha256, key } = await fixture();
    await (
      await getArtifactStorage()
    ).put(key, bytes, { contentType: "application/pdf", sha256 });
    expect(fake.puts).toHaveLength(1);
  });
  it("uses only the R2 binding inside workerd, ignoring the directory, and fails closed without it", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    process.env.APEX_ARTIFACT_STORAGE_DIR = root;
    const { sha256, key } = await fixture();
    await expect(getArtifactStorage()).rejects.toMatchObject({
      code: "not-configured",
    });
    const fake = bindR2();
    await (
      await getArtifactStorage()
    ).put(key, bytes, { contentType: "application/pdf", sha256 });
    expect(fake.puts).toHaveLength(1);
    await expect(readFile(join(root, tenantId, sha256))).rejects.toThrow();
  });
  it("refuses test replacement under NODE_ENV=production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => setArtifactStorageForTests(memoryArtifactStorage())).toThrow();
  });
});
