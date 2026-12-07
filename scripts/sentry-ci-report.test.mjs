// Run with: node --test scripts/sentry-ci-report.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  buildCheckin,
  buildFailure,
  parseArgs,
  parseDsn,
  run,
} from "./sentry-ci-report.mjs";

const DSN = "https://abc123publickey@o1.ingest.sentry.io/4242";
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
  "11111111-2222-4333-8444-555555555555",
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
  ])
    assert.throws(() => parseDsn(bad));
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
    schedule: { type: "interval", value: 1, unit: "week" },
    checkin_margin: 10080,
    max_runtime: 45,
    failure_issue_threshold: 1,
    recovery_threshold: 1,
    timezone: "UTC",
  });
  assert.throws(() =>
    buildCheckin(parseArgs(["--monitor", "m", "--id", "i", "--status", "bad"])),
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
  assert.deepEqual(payload.fingerprint, ["apex-ci", "CI", "lint"]);
  assert.equal(payload.release, "0123456789abcdef");
  assert.equal(payload.environment, "main");
  assert.deepEqual(payload.tags, { branch: "main", pr: "7", stage: "lint" });
  assert.deepEqual(payload.extra, {
    run_url: "https://github.com/o/r/actions/runs/1",
  });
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

test("a missing DSN skips with exit 0", async () => {
  const io = capture();
  const code = await run(
    checkinArgs,
    {},
    { ...io, fetchImpl: async () => assert.fail("must not send") },
  );
  assert.equal(code, 0);
  assert.deepEqual(io.out, ["Sentry CI reporting skipped: no SENTRY_CI_DSN"]);
  const result = spawnSync(
    process.execPath,
    ["scripts/sentry-ci-report.mjs", ...checkinArgs],
    {
      env: { PATH: process.env.PATH, SENTRY_CI_DSN: "" },
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /skipped: no SENTRY_CI_DSN/);
});

test("network failure, bad status and bad DSN all exit 0 without leaking the DSN", async () => {
  for (const fetchImpl of [
    async () => {
      throw new Error(`connect failed to ${DSN}`);
    },
    async () => ({ ok: false, status: 500 }),
  ]) {
    const io = capture();
    assert.equal(
      await run(failureArgs, { SENTRY_CI_DSN: DSN }, { ...io, fetchImpl }),
      0,
    );
    assert.match(io.out.join("\n"), /warning \(ignored\)/);
    assert.ok(!io.out.join("\n").includes("abc123publickey"));
  }
  const io = capture();
  assert.equal(
    await run(checkinArgs, { SENTRY_CI_DSN: "garbage-secret" }, io),
    0,
  );
  assert.ok(!io.out.join("\n").includes("garbage-secret"));
  assert.equal(await run(["bogus"], { SENTRY_CI_DSN: DSN }, capture()), 0);
});

test("dry run prints the envelope with the key and host redacted", async () => {
  const io = capture();
  assert.equal(
    await run(
      [...failureArgs, "--dry-run"],
      { SENTRY_CI_DSN: DSN },
      { ...io, fetchImpl: async () => assert.fail("must not send") },
    ),
    0,
  );
  const text = io.out.join("\n");
  assert.ok(!text.includes("abc123publickey"));
  assert.ok(!text.includes("o1.ingest.sentry.io"));
  assert.match(text, /sentry_key=<redacted>/);
  assert.match(text, /"type":"event"/);
});
