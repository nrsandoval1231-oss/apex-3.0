import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";

async function main() {
  assert.equal(
    process.env.APEX_ALLOW_DEV_FIXTURES,
    "1",
    "Opt into a disposable local renderer fixture",
  );
  const port = 3104;
  const origin = `http://127.0.0.1:${port}`;
  const worker = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
      ),
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--config",
      fileURLToPath(new URL("./wrangler.proposal-test.jsonc", import.meta.url)),
      "--persist-to",
      "/tmp/apex-proposal-renderer-workerd",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  let logs = "";
  worker.stdout.on("data", (chunk) => {
    logs += String(chunk);
  });
  worker.stderr.on("data", (chunk) => {
    logs += String(chunk);
  });
  try {
    const deadline = Date.now() + 60_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (worker.exitCode !== null)
        throw new Error(`Local Worker exited ${worker.exitCode}: ${logs}`);
      try {
        ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok;
      } catch {
        /* Worker startup */
      }
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert(ready, `Local Worker did not start: ${logs}`);
    const response = await fetch(`${origin}/proposal.pdf`);
    if (!response.ok)
      throw new Error(
        `Worker PDF render failed ${response.status}: ${await response.text()}`,
      );
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), "%PDF-");
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(response.headers.get("x-proposal-content-sha256"), digest);
    assert.equal(
      response.headers.get("x-proposal-renderer"),
      "apex-proposal-vector-v4-table-spacing",
    );
    assert.equal(
      response.headers.get("x-proposal-storage"),
      "r2",
      "Bytes were stored in and verified from the local R2 bucket",
    );
    const repeated = new Uint8Array(
      await (await fetch(`${origin}/proposal.pdf`)).arrayBuffer(),
    );
    assert.deepEqual(
      repeated,
      bytes,
      "Pinned snapshot renders identical bytes in actual workerd",
    );
    const tampered = await fetch(`${origin}/tampered.pdf`);
    assert.equal(
      tampered.status,
      500,
      "A tampered R2 object must not be served",
    );
    assert.equal(tampered.headers.get("x-proposal-storage-failure"), "corrupt");
    assert.notEqual(tampered.headers.get("content-type"), "application/pdf");
    const missing = await fetch(`${origin}/missing.pdf`);
    assert.equal(missing.status, 503, "A missing R2 object must fail closed");
    assert.equal(missing.headers.get("x-proposal-storage-failure"), "missing");
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 7);
    assert.equal(pdf.getTitle(), "Fictional measured pool");
    const evidenceDir = process.env.APEX_PROPOSAL_EVIDENCE_DIR;
    if (evidenceDir) {
      await mkdir(evidenceDir, { recursive: true });
      await writeFile(join(evidenceDir, "apex-proposal-worker.pdf"), bytes);
      await writeFile(
        join(evidenceDir, "apex-proposal-worker-runtime.log"),
        logs,
      );
    }
    console.log(
      `PASS: actual local Cloudflare workerd rendered 7-page PDF; SHA-256 ${digest}; ${bytes.length} bytes; deterministic repeat; stored in and verified from a local R2 bucket; tampered and missing objects fail closed.`,
    );
  } finally {
    worker.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      if (worker.exitCode !== null) resolve();
      else worker.once("exit", () => resolve());
    });
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
