/** Disposable local-only Worker fixture. No application bindings or customer records beyond a local R2 bucket. */
import { renderProposalPdf } from "../lib/proposal-pdf";
import { documentFixture } from "../lib/proposal-test-fixture";
import {
  ArtifactStorageError,
  artifactStorageKey,
  putArtifact,
  r2ArtifactStorage,
  readArtifactBytes,
  type R2BucketLike,
} from "../lib/server/artifact-storage";

const tenantId = "11111111-1111-4111-8111-111111111111";

export default {
  async fetch(request: Request, env: { ARTIFACTS: R2BucketLike }): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (!["/proposal.pdf", "/tampered.pdf", "/missing.pdf"].includes(path)) return new Response("Local proposal renderer fixture", { status: 200 });
    const artifact = await renderProposalPdf(documentFixture());
    // The same storage path the application uses: put to the (local, simulated) private R2
    // bucket, then read back and verify against the immutable hash before responding.
    const storage = r2ArtifactStorage(env.ARTIFACTS);
    const stored = await putArtifact(storage, tenantId, artifact.bytes, "application/pdf", artifact.sha256);
    const row = { tenantId, contentHash: artifact.sha256, contentBase64: null, storageKey: stored.key, byteSize: stored.byteSize };
    if (path === "/tampered.pdf") await env.ARTIFACTS.put(stored.key, new Uint8Array([...artifact.bytes.subarray(0, artifact.bytes.length - 1), 0x21]));
    if (path === "/missing.pdf") await (env.ARTIFACTS as unknown as { delete(key: string): Promise<void> }).delete(artifactStorageKey(tenantId, artifact.sha256));
    try {
      const bytes = await readArtifactBytes(row, async () => storage);
      return new Response(new Uint8Array(bytes).buffer, {
        headers: {
          "content-type": "application/pdf",
          "cache-control": "private, no-store",
          "x-proposal-content-sha256": artifact.sha256,
          "x-proposal-renderer": artifact.rendererVersion,
          "x-proposal-storage": "r2",
        },
      });
    } catch (error) {
      const code = error instanceof ArtifactStorageError ? error.code : "unknown";
      return new Response(code, { status: code === "missing" ? 503 : 500, headers: { "x-proposal-storage-failure": code } });
    }
  },
};
