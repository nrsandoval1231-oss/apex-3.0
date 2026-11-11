#!/usr/bin/env node
// Local artifact preparation only. This script never contacts Cloudflare.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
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
const worker = join(root, "apps/web/.open-next/worker.js");
if (!existsSync(worker)) throw new Error("Build the OpenNext Worker before preparing the package");
const migrations = JSON.parse(readFileSync(join(root, "packages/database/migrations/meta/_journal.json"), "utf8")).entries;
const workflowFiles = git("ls-files", "automation/n8n/*.json").split("\n").filter(Boolean);
for (const file of workflowFiles) {
  const workflow = JSON.parse(readFileSync(join(root, file), "utf8"));
  if (workflow.active !== false) throw new Error(`Workflow must remain disabled: ${file}`);
}
const output = resolve(process.env.APEX_RELEASE_OUTPUT ?? join(root, "../apex-staging-package"));
if (output === root || output.startsWith(`${root}/`)) throw new Error("Keep release packages outside the source checkout");
mkdirSync(output, { recursive: true });
execFileSync("git", ["archive", "--format=tar.gz", `--output=${join(output, `apex-${commit}.tar.gz`)}`, commit], { cwd: root });
const manifest = {
  commit, preparedAt: new Date().toISOString(), deployed: false,
  workerSha256: createHash("sha256").update(readFileSync(worker)).digest("hex"),
  migrationBase: "5bb1998f758391716ad939917810eb643cbbbd38",
  migrations: migrations.map(({ tag }) => tag), workflows: workflowFiles,
  instructions: "README.md: Controlled staging deployment and rollback",
  requiredConfiguration: ["staging Worker name", "Hyperdrive ID and TLS PostgreSQL origin", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET (secret)", "APEX_INQUIRY_TENANT_ID", "administrator-provisioned workspace/users"],
  optionalDisabled: ["R2 media uploads", "Meta publishing", "external creative provider", "n8n execution"],
  blockers: ["Live Cloudflare/Hyperdrive and HTTPS session smoke require tomorrow's separately authorized staging deployment", "No external provider connectivity is established by local contract tests"],
};
writeFileSync(join(output, "release.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Prepared source archive and release.json for ${commit}; no deployment performed.`);
