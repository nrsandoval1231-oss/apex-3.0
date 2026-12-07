#!/usr/bin/env node
// Reports CI and staging-deploy runs to Sentry (project apex-ci). Plain Node, no
// dependencies. Used by .github/workflows/ci.yml and deploy-staging.yml.
//
//   checkin --monitor <slug> --id <uuid> --status in_progress|ok|error
//           [--duration <seconds>] [--environment <env>] [--max-runtime <minutes>]
//   failure --title <text> --run-url <url> --sha <sha> --stage <name>
//           [--tag key=value ...] [--environment <env>]
//   finish  --job-status <success|failure|cancelled|...> --title <text> --run-url <url>
//           --sha <sha> [--checkin true|false --monitor <slug> --id <uuid>
//           --start-epoch <s> --max-runtime <minutes>] [--environment <env>]
//           [--stage-file <path> --stage-file-step <name>]
//           [--outcome <step>=<outcome> ... in workflow order] [--auto-rollback <outcome>]
//           [--tag key=value ...]
//     The closing report of a run: a closing check-in (when --checkin is true) and, when
//     the job failed, one error event whose stage is picked from the step outcomes.
//   Every command accepts --dry-run: print the envelope (placeholder endpoint, key
//   redacted) instead of sending it. A dry run needs no DSN.
//
// The DSN comes from env SENTRY_CI_DSN. Without it the script prints one line and
// exits 0. Reporting must never fail a CI run or a deploy, so every failure (bad DSN,
// network, non-2xx, timeout, bad arguments) prints a warning and still exits 0. The DSN
// is never printed. Only the sha, PR number, branch, event, run URL/id, stage and job
// status are sent: no commit messages, PR titles, log contents or environment dumps.
//
// Formats: https://develop.sentry.dev/sdk/telemetry/check-ins/ and
// https://develop.sentry.dev/sdk/foundations/transport/envelopes/
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const STATUSES = ["in_progress", "ok", "error"];
const DEFAULT_MAX_RUNTIME = 60;
const LIST_OPTIONS = { tag: "tags", outcome: "outcomes" };

/**
 * Split a DSN into the pieces needed to post an envelope. Throws a message without the
 * DSN. DSNs with a path prefix before the project id (self-hosted under a sub-path) are
 * not supported: the path must be exactly the numeric project id.
 */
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
  const out = { tags: [], outcomes: [] };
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
    if (LIST_OPTIONS[name]) out[LIST_OPTIONS[name]].push(value);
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

/** A `check_in` item that also upserts the monitor (monthly interval; alert on one failure). */
export function buildCheckin(opts, now = new Date()) {
  need(opts, "monitor", "id", "status");
  if (!STATUSES.includes(opts.status))
    throw new Error(`--status must be one of ${STATUSES.join(", ")}`);
  const id = opts.id.replaceAll("-", "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(id))
    throw new Error("--id must be a UUID (32 hex digits)");
  const maxRuntime = opts["max-runtime"]
    ? Number(opts["max-runtime"])
    : DEFAULT_MAX_RUNTIME;
  if (!Number.isFinite(maxRuntime) || maxRuntime <= 0)
    throw new Error("--max-runtime must be a positive number of minutes");
  const payload = {
    check_in_id: id,
    monitor_slug: opts.monitor,
    status: opts.status,
    monitor_config: {
      schedule: { type: "interval", value: 1, unit: "month" },
      checkin_margin: 40320, // Sentry's cap: 28 days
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

/**
 * An `event` item for a failed run. The fingerprint groups repeats of the same stage per
 * environment. No `release` is sent (it would create a Sentry release per commit); the
 * commit is a tag.
 */
export function buildFailure(opts, now = new Date()) {
  need(opts, "title", "run-url", "sha", "stage");
  const tags = {};
  for (const pair of opts.tags ?? []) {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`--tag must be key=value, got ${pair}`);
    tags[pair.slice(0, at)] = pair.slice(at + 1);
  }
  tags.stage = opts.stage;
  tags.commit = opts.sha;
  const eventId = randomUUID().replaceAll("-", "");
  const payload = {
    event_id: eventId,
    timestamp: now.toISOString(),
    platform: "other",
    level: "error",
    logger: "apex-ci",
    message: `${opts.title} failed at ${opts.stage} on ${opts.sha.slice(0, 7)}`,
    fingerprint: ["apex-ci", opts.title, opts.stage, opts.environment ?? ""],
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

/**
 * Closing check-in status. A failed or cancelled job is an error. Check-ins are only sent
 * for pushes to main and for deploys, and neither is auto-cancelled (cancel-in-progress is
 * false), so a cancelled run means a person stopped it or it hit timeout-minutes: closing
 * it as ok would hide a hung deploy.
 */
export function checkinStatusFor(jobStatus) {
  return jobStatus === "failure" || jobStatus === "cancelled" ? "error" : "ok";
}

/**
 * Whether to send the error event. A failed job always reports. A cancelled job reports
 * only when `checkin` is true (a main push or a deploy, where nothing cancels
 * automatically). A cancelled pull request or manual run is usually superseded, so it
 * stays quiet.
 */
export function shouldReportFailure(jobStatus, checkin = false) {
  return jobStatus === "failure" || (jobStatus === "cancelled" && checkin);
}

/**
 * The stage a failed or cancelled run was in. `outcomes` is [{step, outcome}] in
 * workflow order. The first step that failed or was cancelled wins; when it is the step
 * that runs ci.sh (`stageFileStep`), the stage ci.sh last recorded in the stage file is
 * used instead. If no step failed or was cancelled but the job was cancelled, the stage
 * is "cancelled". Otherwise "unknown".
 */
export function pickStage({
  outcomes,
  stageFileText,
  stageFileStep,
  jobStatus,
}) {
  const failed = outcomes.find(
    (o) => o.outcome === "failure" || o.outcome === "cancelled",
  );
  if (!failed) return jobStatus === "cancelled" ? "cancelled" : "unknown";
  if (failed.step === stageFileStep) {
    const line = (stageFileText ?? "").split("\n")[0].trim();
    if (line) return line.slice(0, 100);
  }
  return failed.step;
}

function readOptional(path) {
  if (!path) return "";
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** The closing report: returns thunks that each build one envelope. */
export function planFinish(opts, now = new Date()) {
  need(opts, "job-status");
  const jobs = [];
  if (opts.checkin === "true") {
    const checkin = {
      monitor: opts.monitor,
      id: opts.id,
      status: checkinStatusFor(opts["job-status"]),
      environment: opts.environment,
      "max-runtime": opts["max-runtime"],
    };
    if (opts["start-epoch"]) {
      const seconds =
        Math.round(now.getTime() / 1000) - Number(opts["start-epoch"]);
      if (Number.isFinite(seconds) && seconds >= 0)
        checkin.duration = String(seconds);
    }
    jobs.push(() => buildCheckin(checkin, now));
  }
  if (shouldReportFailure(opts["job-status"], opts.checkin === "true")) {
    jobs.push(() => {
      const outcomes = opts.outcomes.map((pair) => {
        const at = pair.indexOf("=");
        return { step: pair.slice(0, at), outcome: pair.slice(at + 1) };
      });
      const stage = pickStage({
        outcomes,
        stageFileText: readOptional(opts["stage-file"]),
        stageFileStep: opts["stage-file-step"],
        jobStatus: opts["job-status"],
      });
      const tags = [...opts.tags, `job_status=${opts["job-status"]}`];
      let title = opts.title;
      const rollback = opts["auto-rollback"];
      if (rollback) tags.push(`auto_rollback=${rollback}`);
      if (rollback === "failure") title += " (rollback failed)";
      return buildFailure(
        {
          title,
          "run-url": opts["run-url"],
          sha: opts.sha,
          stage,
          tags,
          environment: opts.environment,
        },
        now,
      );
    });
  }
  return jobs;
}

const planners = {
  checkin: (opts) => [() => buildCheckin(opts)],
  failure: (opts) => [() => buildFailure(opts)],
  finish: (opts) => planFinish(opts),
};

/** Never throws and always resolves to 0: reporting must not fail a run. */
export async function run(
  argv,
  env = process.env,
  { fetchImpl = fetch, log = console.log, warn = console.warn } = {},
) {
  const detailOf = (error) =>
    // Messages are built without the DSN; any URL inside a lower-level error is masked.
    error?.name === "TimeoutError"
      ? "timed out"
      : String(error?.message ?? error).replace(/https?:\/\/\S+/g, "<url>");
  try {
    const [command, ...rest] = argv;
    if (!planners[command])
      throw new Error(`Unknown command: ${command ?? ""}`);
    const opts = parseArgs(rest);
    const dsnText = env.SENTRY_CI_DSN;
    if (!dsnText && !opts.dryRun) {
      log("Sentry CI reporting skipped: no SENTRY_CI_DSN");
      return 0;
    }
    const dsn = opts.dryRun ? null : parseDsn(dsnText);
    for (const build of planners[command](opts)) {
      try {
        const body = build();
        if (opts.dryRun) {
          log("POST https://<host>/api/<project-id>/envelope/");
          log(
            "X-Sentry-Auth: Sentry sentry_version=7, sentry_key=<redacted>, sentry_client=apex-ci-report/1.0",
          );
          log(body.trimEnd());
          continue;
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
        warn(`Sentry CI reporting warning (ignored): ${detailOf(error)}`);
      }
    }
  } catch (error) {
    warn(`Sentry CI reporting warning (ignored): ${detailOf(error)}`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exit(await run(process.argv.slice(2)));
