#!/usr/bin/env node
// Helpers for .github/workflows/deploy-staging.yml. They only read local files and
// the staging site's public URLs; Cloudflare is contacted by wrangler, never here.
//
//   manifest --dir <.open-next> --out <dir>      hash the build output
//   current-version --file <deployments.json>    print the one live version id
//   view-version --file <versions-view.json>     print the id of a viewed version
//   version-sha --file <versions-view.json>      print the commit a version was deployed from
//   deployed-version --file <wrangler-output>    print the version id just deployed
//   smoke --base-url <url> --out <file> [--web <apps/web>] [--timeout <s>]
//   receipt --dir <dir> --out <file>             compose release-receipt.json
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function options(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined)
      throw new Error(`Bad arguments near ${argv[i]}`);
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

function need(opts, ...names) {
  for (const name of names)
    if (!opts[name]) throw new Error(`Missing --${name}`);
}

/** Per-file hashes of the build output; symlinks must stay inside it. */
function manifest(opts) {
  need(opts, "dir", "out");
  const root = realpathSync(opts.dir);
  const files = [];
  const walk = (directory, prefix = "") => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const local = join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        if (!realpathSync(local).startsWith(root + sep))
          throw new Error(`Build symlink escapes the artifact: ${path}`);
        const target = readlinkSync(local);
        files.push({ path, type: "symlink", target, sha256: sha256(target) });
      } else if (entry.isDirectory()) walk(local, path);
      else {
        const bytes = readFileSync(local);
        files.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
      }
    }
  };
  walk(root);
  const worker = join(root, "worker.js");
  if (!existsSync(worker))
    throw new Error("worker.js is missing from the build");
  const text = `${JSON.stringify(files, null, 2)}\n`;
  writeFileSync(join(opts.out, "worker-files.json"), text);
  const hashes = {
    workerSha256: sha256(readFileSync(worker)),
    workerFilesManifestSha256: sha256(text),
    workerFiles: files.length,
  };
  writeFileSync(join(opts.out, "hashes.json"), `${JSON.stringify(hashes)}\n`);
  console.log(JSON.stringify(hashes));
}

/** Pulls a JSON value out of CLI output that may carry stray lines around it. */
function parseLoose(text, open, close) {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start === -1 || end < start) throw new Error("No JSON found in output");
    return JSON.parse(text.slice(start, end + 1));
  }
}

/**
 * `wrangler deployments list --json` prints an array of deployments sorted oldest
 * first, each with `versions: [{ version_id, percentage }]`. The live deployment is
 * the last one, and it must serve exactly one version at 100%.
 */
function currentVersion(opts) {
  need(opts, "file");
  const deployments = parseLoose(readFileSync(opts.file, "utf8"), "[", "]");
  if (!Array.isArray(deployments) || deployments.length === 0)
    throw new Error("The Worker has no deployments");
  const latest = deployments[deployments.length - 1];
  const versions = latest?.versions;
  if (
    !Array.isArray(versions) ||
    versions.length !== 1 ||
    versions[0].percentage !== 100 ||
    !UUID.test(versions[0].version_id ?? "")
  )
    throw new Error(
      "The live deployment is not a single version at 100%; resolve it manually first",
    );
  console.log(versions[0].version_id);
}

/** `wrangler versions view --json` prints one version object with an `id`. */
function viewVersion(opts) {
  need(opts, "file");
  const version = parseLoose(readFileSync(opts.file, "utf8"), "{", "}");
  if (!UUID.test(version?.id ?? "")) throw new Error("No version id in output");
  console.log(version.id);
}

/**
 * Deploys write `apex <sha> run <id>` as the version message, which `versions view`
 * reports as annotations["workers/message"]. The annotation belongs to the version, so
 * unlike a deployment message it never names a commit that was rolled back from.
 */
function versionSha(opts) {
  need(opts, "file");
  const version = parseLoose(readFileSync(opts.file, "utf8"), "{", "}");
  const message = version?.annotations?.["workers/message"];
  const match = /^apex ([0-9a-f]{40}) run \d+$/.exec(
    typeof message === "string" ? message : "",
  );
  if (!match)
    throw new Error(
      "The live version's message is not an automatic or manual deploy (apex <sha> run <id>)",
    );
  console.log(match[1]);
}

/** WRANGLER_OUTPUT_FILE_PATH is newline-delimited JSON; the deploy entry has version_id. */
function deployedVersion(opts) {
  need(opts, "file");
  const entries = readFileSync(opts.file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.type === "deploy");
  const id = entries.at(-1)?.version_id;
  if (!UUID.test(id ?? "")) throw new Error("Deploy output has no version id");
  console.log(id);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function fetchStatus(url) {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "user-agent": "apex-staging-smoke",
        "cache-control": "no-cache",
      },
    });
    await response.body?.cancel();
    return response.status;
  } catch (error) {
    return `error:${error.name}`;
  }
}

/**
 * Retries for up to --timeout seconds because the previous version can keep
 * answering for a short time after a deploy or rollback. Passing needs one full
 * round with every check as expected and no 5xx anywhere.
 */
async function smoke(opts) {
  need(opts, "base-url", "out");
  const base = new URL(opts["base-url"]);
  if (base.protocol !== "https:") throw new Error("Smoke needs an https URL");
  const deadline = Date.now() + Number(opts.timeout ?? 90) * 1000;
  const checks = [
    { name: "home", path: "/", expect: 200 },
    { name: "designer-pools", path: "/designer-pools", expect: 200 },
    { name: "contact", path: "/contact", expect: 200 },
    { name: "company", path: "/company", expect: 200 },
    { name: "unknown-route", path: "/apex-smoke-no-such-page", expect: 404 },
    {
      name: "operations-api-unauthenticated",
      path: "/api/operations",
      expect: 401,
    },
    {
      name: "opportunities-api-unauthenticated",
      path: "/api/opportunities",
      expect: 401,
    },
  ];
  // Identity of the new build: Next serves /_next/static/<BUILD_ID>/_buildManifest.js,
  // and the previous version's assets lack that path. Only used when the build has it.
  let probe = "skipped (not requested)";
  if (opts.web) {
    const idFile = join(opts.web, ".next", "BUILD_ID");
    const id = existsSync(idFile) ? readFileSync(idFile, "utf8").trim() : "";
    const path = `/_next/static/${id}/_buildManifest.js`;
    const built = join(opts.web, ".open-next", "assets", path.slice(1));
    if (/^[A-Za-z0-9_-]+$/.test(id) && existsSync(built)) {
      checks.push({ name: "new-build-asset", path, expect: 200 });
      probe = `checked ${path}`;
    } else probe = "skipped (build id asset not found in .open-next)";
  }
  let results;
  let rounds = 0;
  let passed = false;
  while (true) {
    rounds++;
    results = [];
    for (const check of checks) {
      const observed = await fetchStatus(new URL(check.path, base));
      const fiveXx = typeof observed === "number" && observed >= 500;
      results.push({
        ...check,
        observed,
        ok: observed === check.expect && !fiveXx,
      });
    }
    if (results.every((r) => r.ok)) {
      passed = true;
      break;
    }
    if (Date.now() >= deadline) break;
    await sleep(5000);
  }
  const report = {
    baseUrl: base.origin,
    passed,
    rounds,
    buildIdentityProbe: probe,
    results,
    finishedAt: new Date().toISOString(),
  };
  writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`);
  for (const r of results)
    console.log(
      `${r.ok ? "ok  " : "FAIL"} ${r.path} expected ${r.expect} got ${r.observed}`,
    );
  console.log(`build identity: ${probe}; rounds: ${rounds}`);
  if (!passed) process.exit(1);
}

function readJson(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

function receipt(opts) {
  need(opts, "dir", "out");
  const env = process.env;
  const read = (name) =>
    existsSync(join(opts.dir, name))
      ? readFileSync(join(opts.dir, name), "utf8").trim()
      : null;
  const smokeResult = readJson(join(opts.dir, "smoke.json"));
  const rollbackSmoke = readJson(join(opts.dir, "smoke-after-rollback.json"));
  const rolledBack = read("auto-rollback.txt") === "done";
  const status = env.JOB_STATUS ?? "unknown";
  const body = {
    schema: 1,
    target: "staging",
    operation: env.RECEIPT_OPERATION,
    outcome:
      status === "success"
        ? "succeeded"
        : rolledBack
          ? "failed-and-rolled-back"
          : "failed",
    sha: env.RECEIPT_SHA,
    event: env.RECEIPT_EVENT_NAME || null,
    ciRunId: env.RECEIPT_CI_RUN_ID || null,
    ciReceiptExistedForSha: env.RECEIPT_CI_RECEIPT === "true",
    repository: env.RECEIPT_REPOSITORY,
    run: {
      id: env.RECEIPT_RUN_ID,
      attempt: env.RECEIPT_RUN_ATTEMPT,
      url: env.RECEIPT_RUN_URL,
    },
    actor: env.RECEIPT_ACTOR,
    triggeringActor: env.RECEIPT_TRIGGERING_ACTOR,
    worker: env.RECEIPT_WORKER,
    baseUrl: env.RECEIPT_BASE_URL,
    previousVersion: read("previous-version.txt"),
    newVersion: read("new-version.txt"),
    requestedRollbackVersion: env.RECEIPT_ROLLBACK_VERSION || null,
    artifacts: readJson(join(opts.dir, "hashes.json")),
    smoke: smokeResult,
    autoRollback: rolledBack
      ? { toVersion: read("previous-version.txt"), smoke: rollbackSmoke }
      : null,
    startedAt: read("started-at.txt"),
    finishedAt: new Date().toISOString(),
  };
  writeFileSync(opts.out, `${JSON.stringify(body, null, 2)}\n`);
  console.log(`Wrote ${opts.out}`);
}

const commands = {
  manifest,
  "current-version": currentVersion,
  "view-version": viewVersion,
  "version-sha": versionSha,
  "deployed-version": deployedVersion,
  smoke,
  receipt,
};
const [command, ...rest] = process.argv.slice(2);
try {
  if (!commands[command]) throw new Error(`Unknown command: ${command ?? ""}`);
  await commands[command](options(rest));
} catch (error) {
  console.error(`staging-release ${command ?? ""}: ${error.message}`);
  process.exit(1);
}
