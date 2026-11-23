/**
 * Offloads legacy PostgreSQL base64 proposal artifacts to private object storage.
 *
 *   pnpm --filter @apex/web db:backfill-artifacts -- --dir <path>                  (dry run)
 *   pnpm --filter @apex/web db:backfill-artifacts -- --dir <path> --apply
 *   pnpm --filter @apex/web db:backfill-artifacts -- --bucket <name> --target remote --apply
 *
 * Optional: --tenant <uuid> limits the run to one tenant; --batch <n> sets the batch size (max 10).
 * --apply must run as a PostgreSQL principal that is a member of apex_artifact_offloader
 * (the database refuses offloads from any other role, including the runtime role).
 *
 * Requires an explicit DATABASE_URL (private migration connection). Dry run is the default and
 * writes nothing. See lib/server/artifact-backfill.ts for the verification guarantees.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Pool } from "pg";
import { backfillProposalArtifacts } from "../lib/server/artifact-backfill";
import {
  fileArtifactStorage,
  parseArtifactKey,
  type ArtifactStorage,
} from "../lib/server/artifact-storage";

const run = promisify(execFile);

/** Uses the wrangler CLI (no shell, no string interpolation) so no S3 credentials are needed. */
function wranglerR2Storage(options: {
  bucket: string;
  target: "local" | "remote";
  config?: string;
  persistTo?: string;
}): ArtifactStorage {
  const require = createRequire(join(process.cwd(), "package.json"));
  const wrangler = join(require.resolve("wrangler/package.json"), "..", "bin", "wrangler.js");
  const invoke = (args: string[]) =>
    run(process.execPath, [wrangler, ...args], {
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
      maxBuffer: 16 * 1024 * 1024,
    });
  const flags = [
    options.target === "remote" ? "--remote" : "--local",
    ...(options.config ? ["--config", options.config] : []),
    ...(options.target === "local" && options.persistTo ? ["--persist-to", options.persistTo] : []),
  ];
  const objectPath = (key: string) => {
    parseArtifactKey(key);
    return `${options.bucket}/${key}`;
  };
  async function withTemporary<T>(use: (file: string) => Promise<T>) {
    const directory = await mkdtemp(join(tmpdir(), "apex-r2-backfill-"));
    try {
      return await use(join(directory, "object"));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  const read = (key: string) =>
    withTemporary(async (file) => {
      try {
        await invoke(["r2", "object", "get", objectPath(key), "--file", file, ...flags]);
      } catch (error) {
        const text = `${(error as { stderr?: string }).stderr ?? ""}${(error as Error).message}`;
        if (/does not exist|10007|NoSuchKey/i.test(text)) return null;
        throw error;
      }
      return new Uint8Array(await readFile(file));
    });
  return {
    put: (key, bytes, { contentType }) =>
      withTemporary(async (file) => {
        await writeFile(file, bytes);
        await invoke(["r2", "object", "put", objectPath(key), "--file", file, "--content-type", contentType, ...flags]);
      }),
    get: read,
    head: async (key) => {
      const bytes = await read(key);
      return bytes ? { size: bytes.byteLength } : null;
    },
  };
}

function option(args: string[], name: string) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL explicitly before running the artifact backfill");
  const apply = args.includes("--apply");
  const dir = option(args, "--dir");
  const bucket = option(args, "--bucket");
  const target = option(args, "--target");
  if (Boolean(dir) === Boolean(bucket))
    throw new Error("Choose exactly one backend: --dir <path> or --bucket <name> --target local|remote");
  if (bucket && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
    throw new Error("--bucket must be a valid R2 bucket name (3-63 lowercase letters, digits or hyphens)");
  if (bucket && target !== "local" && target !== "remote")
    throw new Error("--bucket requires --target local or --target remote");
  const tenant = option(args, "--tenant");
  if (tenant !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenant))
    throw new Error("--tenant must be a lowercase UUID");
  const batch = Number(option(args, "--batch") ?? 10);
  if (!Number.isInteger(batch) || batch < 1) throw new Error("--batch must be a positive integer (at most 10 rows are loaded per batch)");
  const storage = dir
    ? fileArtifactStorage(dir)
    : wranglerR2Storage({
        bucket: bucket!,
        target: target as "local" | "remote",
        config: option(args, "--config"),
        persistTo: option(args, "--persist-to"),
      });
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    console.log(apply ? "APPLY mode: verified rows will be offloaded." : "Dry run: nothing will be written. Re-run with --apply to offload.");
    const result = await backfillProposalArtifacts({
      pool,
      storage: apply ? storage : null,
      apply,
      batchSize: batch,
      tenantId: tenant,
      log: console.log,
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.mismatched.length || result.failed.length || result.aborted) {
      console.error("Backfill finished with problems; affected rows remain readable from PostgreSQL.");
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
