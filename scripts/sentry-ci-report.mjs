#!/usr/bin/env node
// Reports CI and staging-deploy runs to Sentry (project apex-ci). Plain Node, no
// dependencies. Used by .github/workflows/ci.yml and deploy-staging.yml.
//
//   checkin --monitor <slug> --id <uuid> --status in_progress|ok|error
//           [--duration <seconds>] [--environment <env>] [--max-runtime <minutes>]
//           [--dry-run]
//   failure --title <text> --run-url <url> --sha <sha> --stage <name>
//           [--tag key=value ...] [--environment <env>] [--dry-run]
//
// The DSN comes from env SENTRY_CI_DSN. Without it the script prints one line and
// exits 0. Reporting must never fail a CI run or a deploy, so every failure (bad DSN,
// network, non-2xx) prints a warning and still exits 0. The DSN is never printed.
// Only the sha, PR number, branch, event, run URL/id, stage and job status are sent:
// no commit messages, PR titles, log contents or environment dumps.
//
// Formats: https://develop.sentry.dev/sdk/telemetry/check-ins/ and
// https://develop.sentry.dev/sdk/foundations/transport/envelopes/
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const STATUSES = ["in_progress", "ok", "error"];
const DEFAULT_MAX_RUNTIME = 60;

/** Split a DSN into the pieces needed to post an envelope. Throws a message without the DSN. */
export function parseDsn(dsn) {
  let url;
  try {
    url = new URL(dsn);
  } catch {
    throw new Error("SENTRY_CI_DSN is not a valid URL");
  }
  const projectId = url.pathname.replace(/^\/+|\/+$/g, "");
  if (
    url.protocol !== "https:" ||
    !url.username ||
    !url.host ||
    !/^\d+$/.test(projectId)
  )
    throw new Error(
      "SENTRY_CI_DSN must look like https://<key>@<host>/<project id>",
    );
  return {
    publicKey: decodeURIComponent(url.username),
    host: url.host,
    projectId,
    endpoint: `https://${url.host}/api/${projectId}/envelope/`,
  };
}

export function parseArgs(argv) {
  const out = { tags: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument ${arg}`);
    const name = arg.slice(2);
    if (name === "dry-run") {
      out.dryRun = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`Missing value for ${arg}`);
    if (name === "tag") out.tags.push(value);
    else out[name] = value;
  }
  return out;
}

function need(opts, ...names) {
  for (const name of names)
    if (!opts[name]) throw new Error(`Missing --${name}`);
}

const envelope = (header, itemType, payload) =>
  [
    JSON.stringify(header),
    JSON.stringify({ type: itemType }),
    JSON.stringify(payload),
  ].join("\n") + "\n";

/** A `check_in` item that also upserts the monitor (weekly interval; alert on one failure). */
export function buildCheckin(opts, now = new Date()) {
  need(opts, "monitor", "id", "status");
  if (!STATUSES.includes(opts.status))
    throw new Error(`--status must be one of ${STATUSES.join(", ")}`);
  const maxRuntime = opts["max-runtime"]
    ? Number(opts["max-runtime"])
    : DEFAULT_MAX_RUNTIME;
  if (!Number.isFinite(maxRuntime) || maxRuntime <= 0)
    throw new Error("--max-runtime must be a positive number of minutes");
  const payload = {
    check_in_id: opts.id.replaceAll("-", ""),
    monitor_slug: opts.monitor,
    status: opts.status,
    monitor_config: {
      schedule: { type: "interval", value: 1, unit: "week" },
      checkin_margin: 10080,
      max_runtime: maxRuntime,
      failure_issue_threshold: 1,
      recovery_threshold: 1,
      timezone: "UTC",
    },
  };
  if (opts.duration !== undefined) {
    const duration = Number(opts.duration);
    if (!Number.isFinite(duration) || duration < 0)
      throw new Error("--duration must be a number of seconds");
    payload.duration = duration;
  }
  if (opts.environment) payload.environment = opts.environment;
  return envelope({ sent_at: now.toISOString() }, "check_in", payload);
}

/** An `event` item for a failed run. Fingerprint groups repeats of the same stage. */
export function buildFailure(opts, now = new Date()) {
  need(opts, "title", "run-url", "sha", "stage");
  const tags = {};
  for (const pair of opts.tags) {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`--tag must be key=value, got ${pair}`);
    tags[pair.slice(0, at)] = pair.slice(at + 1);
  }
  tags.stage = opts.stage;
  const eventId = randomUUID().replaceAll("-", "");
  const payload = {
    event_id: eventId,
    timestamp: now.toISOString(),
    platform: "other",
    level: "error",
    logger: "apex-ci",
    message: `${opts.title} failed at ${opts.stage} on ${opts.sha.slice(0, 7)}`,
    fingerprint: ["apex-ci", opts.title, opts.stage],
    release: opts.sha,
    tags,
    extra: { run_url: opts["run-url"] },
  };
  if (opts.environment) payload.environment = opts.environment;
  return envelope(
    { event_id: eventId, sent_at: now.toISOString() },
    "event",
    payload,
  );
}

const builders = { checkin: buildCheckin, failure: buildFailure };

/** Never throws and always resolves to 0: reporting must not fail a run. */
export async function run(
  argv,
  env = process.env,
  { fetchImpl = fetch, log = console.log, warn = console.warn } = {},
) {
  try {
    const [command, ...rest] = argv;
    if (!builders[command])
      throw new Error(`Unknown command: ${command ?? ""}`);
    const opts = parseArgs(rest);
    const dsnText = env.SENTRY_CI_DSN;
    if (!dsnText) {
      log("Sentry CI reporting skipped: no SENTRY_CI_DSN");
      return 0;
    }
    const body = builders[command](opts);
    const dsn = parseDsn(dsnText);
    if (opts.dryRun) {
      log(`POST ${dsn.endpoint.replace(dsn.host, "<host>")}`);
      log(
        "X-Sentry-Auth: Sentry sentry_version=7, sentry_key=<redacted>, sentry_client=apex-ci-report/1.0",
      );
      log(body.trimEnd());
      return 0;
    }
    const response = await fetchImpl(dsn.endpoint, {
      method: "POST",
      headers: {
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=apex-ci-report/1.0`,
        "Content-Type": "application/x-sentry-envelope",
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
      throw new Error(`Sentry answered HTTP ${response.status}`);
    log(`Sentry CI reporting: sent ${command}`);
  } catch (error) {
    // Messages are built without the DSN; any URL inside a lower-level error is masked.
    const detail =
      error?.name === "TimeoutError"
        ? "timed out"
        : String(error?.message ?? error).replace(/https?:\/\/\S+/g, "<url>");
    warn(`Sentry CI reporting warning (ignored): ${detail}`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exit(await run(process.argv.slice(2)));
