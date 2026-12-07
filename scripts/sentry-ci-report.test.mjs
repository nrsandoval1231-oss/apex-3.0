// Run with: node --test scripts/sentry-ci-report.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  buildCheckin,
  buildFailure,
  checkinStatusFor,
  parseArgs,
  parseDsn,
  pickStage,
  planFinish,
  run,
  shouldReportFailure,
} from "./sentry-ci-report.mjs";

const DSN = "https://abc123publickey@o1.ingest.sentry.io/4242";
const ID = "11111111-2222-4333-8444-555555555555";
const lines = (text) =>
  text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
const capture = () => {
  const out = [];
  return { out, log: (m) => out.push(m), warn: (m) => out.push(m) };
};
const checkinArgs = [
  "checkin",
  "--monitor",
  "apex-ci",
  "--id",
  ID,
  "--status",
  "ok",
  "--duration",
  "12.5",
  "--environment",
  "main",
  "--max-runtime",
  "45",
];
const failureArgs = [
  "failure",
  "--title",
  "CI",
  "--run-url",
  "https://github.com/o/r/actions/runs/1",
  "--sha",
  "0123456789abcdef",
  "--stage",
  "lint",
  "--tag",
  "branch=main",
  "--tag",
  "pr=7",
  "--environment",
  "main",
];
const finishArgs = (jobStatus, extra = []) => [
  "finish",
  "--job-status",
  jobStatus,
  "--title",
  "CI",
  "--run-url",
  "https://github.com/o/r/actions/runs/1",
  "--sha",
  "0123456789abcdef",
  "--environment",
  "main",
  ...extra,
];
const cliEnv = (dsn) => ({ PATH: process.env.PATH, SENTRY_CI_DSN: dsn });
const cli = (args, dsn) =>
  spawnSync(process.execPath, ["scripts/sentry-ci-report.mjs", ...args], {
    env: cliEnv(dsn),
    encoding: "utf8",
  });

test("parses a DSN", () => {
  assert.deepEqual(parseDsn(DSN), {
    publicKey: "abc123publickey",
    host: "o1.ingest.sentry.io",
    projectId: "4242",
    endpoint: "https://o1.ingest.sentry.io/api/4242/envelope/",
  });
  for (const bad of [
    "",
    "nope",
    "http://k@h/1",
    "https://h/1",
    "https://k@h/x",
    "https://k@h/prefix/1",
  ])
    assert.throws(() => parseDsn(bad));
});

test("parseArgs errors and lists", () => {
  assert.throws(() => parseArgs(["positional"]), /Unexpected argument/);
  assert.throws(() => parseArgs(["--monitor"]), /Missing value/);
  const opts = parseArgs([
    "--tag",
    "a=1",
    "--tag",
    "b=2",
    "--outcome",
    "x=y",
    "--dry-run",
  ]);
  assert.deepEqual(opts.tags, ["a=1", "b=2"]);
  assert.deepEqual(opts.outcomes, ["x=y"]);
  assert.equal(opts.dryRun, true);
});

test("check-in envelope shape", () => {
  const [header, item, payload] = lines(
    buildCheckin(parseArgs(checkinArgs.slice(1))),
  );
  assert.ok(header.sent_at);
  assert.deepEqual(item, { type: "check_in" });
  assert.equal(payload.check_in_id, "11111111222243338444555555555555");
  assert.equal(payload.monitor_slug, "apex-ci");
  assert.equal(payload.status, "ok");
  assert.equal(payload.duration, 12.5);
  assert.equal(payload.environment, "main");
  assert.deepEqual(payload.monitor_config, {
    schedule: { type: "interval", value: 1, unit: "month" },
    checkin_margin: 40320,
    max_runtime: 45,
    failure_issue_threshold: 1,
    recovery_threshold: 1,
    timezone: "UTC",
  });
  const bad = (extra) =>
    buildCheckin(parseArgs(["--monitor", "m", "--status", "ok", ...extra]));
  assert.throws(() => bad(["--id", "not-a-uuid"]), /UUID/);
  assert.throws(() => bad(["--id", "zzzzzzzz-2222-4333-8444-555555555555"]));
  assert.throws(() =>
    buildCheckin(parseArgs(["--monitor", "m", "--id", ID, "--status", "bad"])),
  );
});

test("failure envelope shape", () => {
  const [header, item, payload] = lines(
    buildFailure(parseArgs(failureArgs.slice(1))),
  );
  assert.deepEqual(item, { type: "event" });
  assert.equal(header.event_id, payload.event_id);
  assert.match(payload.event_id, /^[0-9a-f]{32}$/);
  assert.ok(payload.timestamp);
  assert.equal(payload.level, "error");
  assert.equal(payload.message, "CI failed at lint on 0123456");
  assert.deepEqual(payload.fingerprint, ["apex-ci", "CI", "lint", "main"]);
  assert.equal("release" in payload, false);
  assert.equal(payload.environment, "main");
  assert.deepEqual(payload.tags, {
    branch: "main",
    pr: "7",
    stage: "lint",
    commit: "0123456789abcdef",
  });
  assert.deepEqual(payload.extra, {
    run_url: "https://github.com/o/r/actions/runs/1",
  });
});

test("status mapping", () => {
  assert.equal(checkinStatusFor("success"), "ok");
  assert.equal(checkinStatusFor("cancelled"), "error");
  assert.equal(checkinStatusFor("failure"), "error");
  // Failed jobs always report; cancelled ones only for main pushes and deploys.
  assert.equal(shouldReportFailure("failure"), true);
  assert.equal(shouldReportFailure("failure", true), true);
  assert.equal(shouldReportFailure("cancelled", false), false);
  assert.equal(shouldReportFailure("cancelled", true), true);
  assert.equal(shouldReportFailure("cancelled"), false);
  assert.equal(shouldReportFailure("success", true), false);
});

test("stage selection", () => {
  const outcomes = [
    { step: "install", outcome: "success" },
    { step: "ci_sh", outcome: "failure" },
    { step: "receipt", outcome: "skipped" },
  ];
  const base = { outcomes, stageFileStep: "ci_sh", jobStatus: "failure" };
  assert.equal(pickStage({ ...base, stageFileText: "lint\n" }), "lint");
  assert.equal(pickStage({ ...base, stageFileText: "" }), "ci_sh");
  assert.equal(pickStage({ ...base, stageFileText: undefined }), "ci_sh");
  // The stage file is ignored unless the ci.sh step itself failed.
  const early = [
    { step: "install", outcome: "failure" },
    { step: "ci_sh", outcome: "skipped" },
  ];
  assert.equal(
    pickStage({ ...base, outcomes: early, stageFileText: "lint" }),
    "install",
  );
  // A cancelled step counts like a failed one, first in step order.
  const cancelledStep = [
    { step: "install", outcome: "success" },
    { step: "ci_sh", outcome: "cancelled" },
    { step: "upload", outcome: "failure" },
  ];
  assert.equal(
    pickStage({
      ...base,
      outcomes: cancelledStep,
      stageFileText: "worker build",
      jobStatus: "cancelled",
    }),
    "worker build",
  );
  assert.equal(
    pickStage({
      outcomes: [{ step: "smoke", outcome: "cancelled" }],
      jobStatus: "cancelled",
    }),
    "smoke",
  );
  // No step failed or was cancelled.
  assert.equal(
    pickStage({ ...base, outcomes: [], jobStatus: "cancelled" }),
    "cancelled",
  );
  assert.equal(
    pickStage({ ...base, outcomes: [], jobStatus: "failure" }),
    "unknown",
  );
});

test("finish plans the closing reports", () => {
  const plan = (status, extra) =>
    planFinish(parseArgs(finishArgs(status, extra).slice(1)));
  const ci = ["--checkin", "true", "--monitor", "apex-ci", "--id", ID];
  assert.equal(plan("failure", []).length, 1); // PR or manual: event only
  assert.equal(plan("cancelled", []).length, 0); // PR or manual: quiet
  assert.equal(plan("success", []).length, 0);
  assert.equal(plan("success", ci).length, 1);
  assert.equal(plan("cancelled", ci).length, 2); // check-in plus event
  assert.equal(plan("failure", ci).length, 2);
  const [, , closing] = lines(plan("cancelled", ci)[0]());
  assert.equal(closing.status, "error");
  const [, , cancelled] = lines(plan("cancelled", ci)[1]());
  assert.equal(cancelled.tags.stage, "cancelled");
  assert.equal(cancelled.tags.job_status, "cancelled");
  const [, , failed] = lines(
    plan("failure", [
      ...ci,
      "--auto-rollback",
      "failure",
      "--outcome",
      "smoke=failure",
    ])[1](),
  );
  assert.equal(
    failed.message,
    "CI (rollback failed) failed at smoke on 0123456",
  );
  assert.equal(failed.tags.auto_rollback, "failure");
  assert.equal(failed.tags.job_status, "failure");
});

test("sends with the documented URL and headers", async () => {
  const calls = [];
  const io = capture();
  const code = await run(
    checkinArgs,
    { SENTRY_CI_DSN: DSN },
    {
      ...io,
      fetchImpl: async (url, init) => {
        calls.push([url, init]);
        return { ok: true, status: 200 };
      },
    },
  );
  assert.equal(code, 0);
  const [url, init] = calls[0];
  assert.equal(url, "https://o1.ingest.sentry.io/api/4242/envelope/");
  assert.equal(init.headers["Content-Type"], "application/x-sentry-envelope");
  assert.equal(
    init.headers["X-Sentry-Auth"],
    "Sentry sentry_version=7, sentry_key=abc123publickey, sentry_client=apex-ci-report/1.0",
  );
  assert.ok(init.signal);
  assert.ok(!io.out.join("\n").includes("abc123publickey"));
});

test("finish sends the check-in and the event", async () => {
  const bodies = [];
  const code = await run(
    finishArgs("failure", [
      "--checkin",
      "true",
      "--monitor",
      "apex-ci",
      "--id",
      ID,
    ]),
    { SENTRY_CI_DSN: DSN },
    {
      ...capture(),
      fetchImpl: async (_u, init) => (
        bodies.push(init.body),
        { ok: true, status: 200 }
      ),
    },
  );
  assert.equal(code, 0);
  assert.deepEqual(
    bodies.map((b) => lines(b)[1].type),
    ["check_in", "event"],
  );
});

test("a missing DSN skips with exit 0", async () => {
  const io = capture();
  const code = await run(
    checkinArgs,
    {},
    { ...io, fetchImpl: async () => assert.fail("must not send") },
  );
  assert.equal(code, 0);
  assert.deepEqual(io.out, ["Sentry CI reporting skipped: no SENTRY_CI_DSN"]);
  const result = cli(checkinArgs, "");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /skipped: no SENTRY_CI_DSN/);
});

test("network error, timeout, 4xx and 5xx all exit 0 without leaking the DSN", async () => {
  for (const fetchImpl of [
    async () => {
      throw new Error(`connect failed to ${DSN}`);
    },
    async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    },
    async () => ({ ok: false, status: 429 }),
    async () => ({ ok: false, status: 500 }),
  ]) {
    const io = capture();
    assert.equal(
      await run(failureArgs, { SENTRY_CI_DSN: DSN }, { ...io, fetchImpl }),
      0,
    );
    assert.match(io.out.join("\n"), /warning \(ignored\)/);
    assert.ok(!io.out.join("\n").includes("abc123publickey"));
    assert.ok(!io.out.join("\n").includes("o1.ingest.sentry.io"));
  }
  const timeout = capture();
  await run(
    failureArgs,
    { SENTRY_CI_DSN: DSN },
    {
      ...timeout,
      fetchImpl: async () => {
        throw new DOMException("x", "TimeoutError");
      },
    },
  );
  assert.match(timeout.out.join("\n"), /timed out/);
});

test("the CLI exits 0 with a garbage DSN, an unknown command or bad arguments, printing no DSN", () => {
  for (const [args, dsn] of [
    [checkinArgs, "garbage-secret-dsn"],
    [["bogus"], DSN],
    [["checkin", "--monitor"], DSN],
    [["checkin", "--monitor", "m", "--id", "nope", "--status", "ok"], DSN],
  ]) {
    const result = cli(args, dsn);
    assert.equal(result.status, 0);
    const text = result.stdout + result.stderr;
    assert.match(text, /warning \(ignored\)/);
    assert.ok(!text.includes(dsn));
    assert.ok(!text.includes("abc123publickey"));
  }
});

test("dry run needs no DSN and redacts the key and host", async () => {
  for (const env of [{ SENTRY_CI_DSN: DSN }, {}]) {
    const io = capture();
    assert.equal(
      await run([...failureArgs, "--dry-run"], env, {
        ...io,
        fetchImpl: async () => assert.fail("must not send"),
      }),
      0,
    );
    const text = io.out.join("\n");
    assert.ok(!text.includes("abc123publickey"));
    assert.ok(!text.includes("o1.ingest.sentry.io"));
    assert.match(text, /sentry_key=<redacted>/);
    assert.match(text, /"type":"event"/);
  }
});
