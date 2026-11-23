#!/usr/bin/env node
// Local artifact preparation only. This script never contacts Cloudflare.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--reviewed-commit" || !/^[a-f0-9]{40}$/.test(args[1])) {
  console.error("Usage: node scripts/prepare-staging.mjs --reviewed-commit <exact independently reviewed 40-character SHA>");
  process.exit(1);
}
const commit = git("rev-parse", "HEAD");
if (commit !== args[1]) throw new Error("HEAD does not match the reviewed release commit");
if (git("status", "--porcelain")) throw new Error("Release checkout must be clean");
// Package scripts invoke pnpm recursively. Pin those child calls too, even if
// the operator's global pnpm differs from packageManager in package.json.
const bin = mkdtempSync(join(tmpdir(), "apex-corepack-"));
try {
  execFileSync("corepack", ["enable", "--install-directory", bin]);
  execFileSync("corepack", ["pnpm", "--filter", "@apex/web", "build:worker"], {
    cwd: root, stdio: "inherit", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
} finally { rmSync(bin, { recursive: true, force: true }); }
if (git("rev-parse", "HEAD") !== commit || git("status", "--porcelain"))
  throw new Error("HEAD or tracked source changed during the build; review and rebuild");
const worker = join(root, "apps/web/.open-next/worker.js");
if (!existsSync(worker)) throw new Error("Build the OpenNext Worker before preparing the package");
const migrations = JSON.parse(readFileSync(join(root, "packages/database/migrations/meta/_journal.json"), "utf8")).entries;
const workflowFiles = git("ls-files", "automation/n8n/*.json").split("\n").filter(Boolean);
if (workflowFiles.length !== 7) throw new Error("Expected all seven inactive workflow exports");
for (const file of workflowFiles) {
  const workflow = JSON.parse(readFileSync(join(root, file), "utf8"));
  if (workflow.active !== false) throw new Error(`Workflow must remain disabled: ${file}`);
}
const output = resolve(process.env.APEX_RELEASE_OUTPUT ?? join(root, "../apex-staging-package"));
if (output === root || output.startsWith(`${root}/`)) throw new Error("Keep release packages outside the source checkout");
mkdirSync(output, { recursive: true });
const archive = join(output, `apex-${commit}.tar.gz`);
execFileSync("git", ["archive", "--format=tar.gz", `--output=${archive}`, commit], { cwd: root });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const buildFiles = [];
const buildRoot = realpathSync(join(root, "apps/web/.open-next"));
function walkBuild(directory, prefix = "") {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    const local = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const resolved = realpathSync(local);
      if (!resolved.startsWith(`${buildRoot}/`)) throw new Error(`Build symlink escapes the artifact: ${path}`);
      const target = readlinkSync(local);
      buildFiles.push({ path, type: "symlink", target, sha256: sha256(target) });
    } else if (entry.isDirectory()) walkBuild(local, path);
    else {
      const bytes = readFileSync(local);
      buildFiles.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
}
walkBuild(buildRoot);
const buildManifest = `${JSON.stringify(buildFiles, null, 2)}\n`;
writeFileSync(join(output, "worker-files.json"), buildManifest);
const manifest = {
  commit, preparedAt: new Date().toISOString(), deployed: false,
  packageType: "reviewed-source-handoff-requiring-git-checkout-and-rebuild",
  sourceArchiveSha256: sha256(readFileSync(archive)),
  workerSha256: sha256(readFileSync(worker)),
  workerFilesManifestSha256: sha256(buildManifest),
  workerFiles: buildFiles.length,
  migrationBase: "5bb1998f758391716ad939917810eb643cbbbd38",
  migrations: migrations.map(({ tag }) => tag), workflows: workflowFiles,
  instructions: "README.md: Controlled staging deployment and rollback",
  requiredConfiguration: ["staging Worker name", "Hyperdrive ID with SQL caching disabled and verified TLS PostgreSQL origin", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET (secret)", "PROPOSAL_SHARE_SECRET (secret, separate from BETTER_AUTH_SECRET)", "private R2 bucket bound as ARTIFACTS for proposal artifacts (then run db:backfill-artifacts if legacy rows exist)", "APEX_INQUIRY_TENANT_ID", "TURNSTILE_SECRET_KEY (secret) and build-time NEXT_PUBLIC_TURNSTILE_SITE_KEY", "administrator-provisioned workspace/users"],
  optionalDisabled: ["R2 media uploads", "Meta publishing", "external creative provider", "n8n execution"],
  blockers: ["Live Cloudflare/Hyperdrive and HTTPS session smoke require tomorrow's separately authorized staging deployment", "No external provider connectivity is established by local contract tests"],
};
writeFileSync(join(output, "release.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Prepared source archive, worker-files.json and release.json for ${commit}; no deployment performed.`);
