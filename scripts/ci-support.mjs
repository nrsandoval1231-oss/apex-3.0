#!/usr/bin/env node
// Helpers for scripts/ci.sh: prerequisite checks that fail with a specific
// message and remediation, disposable scratch databases for the browser
// suites, and a one-shot HTTP probe for the local Worker. Nothing here
// downloads anything, and no secret value is ever printed. Secrets and the
// database URL are read from the environment, never from arguments.
//
//   node scripts/ci-support.mjs check <name[=arg]>...
//   node scripts/ci-support.mjs scratch-create <kind>   (URL on stdout, name on stderr)
//   node scripts/ci-support.mjs scratch-drop <database-name>
//   node scripts/ci-support.mjs http-probe <url> <status> <body-substring>
//
// Checks: database, env, env-files, acceptance-env, ports=3100,3102,
// symlink[=dir], browsers=chromium,firefox,webkit, worker-runtime,
// database-server.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webRequire = createRequire(join(root, "apps/web/package.json"));

// Same contract as the seed and migration test guards: a PostgreSQL URL
// without driver query overrides on a loopback host.
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];
const FIXTURE_TENANT = "11111111-1111-4111-8111-111111111111";
const ACCEPTANCE_ORIGIN = "http://127.0.0.1:3100";
const SKIP_HINT_E2E = "APEX_CI_SKIP_E2E=1";
const SKIP_HINT_WORKER = "APEX_CI_SKIP_WORKER=1";

function parseDatabaseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { error: "DATABASE_URL is not a valid URL" };
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search) {
    return {
      error:
        "DATABASE_URL must be a PostgreSQL URL without driver query overrides (no ?host=, ?hostaddr= or other parameters)",
    };
  }
  if (!LOOPBACK_HOSTS.includes(url.hostname)) {
    return {
      error: `DATABASE_URL host '${url.hostname}' is not a loopback host; ci.sh only runs against a disposable local PostgreSQL database`,
    };
  }
  return { url };
}

const checks = {
  database() {
    const raw = process.env.DATABASE_URL;
    if (!raw) {
      return [
        {
          message:
            "CI: DATABASE_URL must point to a disposable local PostgreSQL database for integration checks (it is not set)",
          fix: "export DATABASE_URL=postgresql://<user>:<password>@127.0.0.1:<port>/<database> for a throwaway local database (see the root README). ci.sh migrates it, runs the integration tests against it and derives temporary apex_ci_* databases from it for the browser suites.",
        },
      ];
    }
    const { error } = parseDatabaseUrl(raw);
    return error
      ? [
          {
            message: error,
            fix: "Point DATABASE_URL at a disposable PostgreSQL server on 127.0.0.1 or localhost. Never use a shared, staging or production database.",
          },
        ]
      : [];
  },

  env() {
    const problems = [];
    for (const name of ["BETTER_AUTH_SECRET", "PROPOSAL_SHARE_SECRET"]) {
      const value = process.env[name] ?? "";
      if (value.length < 32) {
        problems.push({
          message: `${name} must be at least 32 characters (got ${value.length})`,
          fix: `Unset ${name} so ci.sh generates a disposable value for this run, or export a random value of 32 or more characters.`,
        });
      }
    }
    if (
      process.env.BETTER_AUTH_SECRET &&
      process.env.BETTER_AUTH_SECRET === process.env.PROPOSAL_SHARE_SECRET
    ) {
      problems.push({
        message: "PROPOSAL_SHARE_SECRET must differ from BETTER_AUTH_SECRET",
        fix: "Unset PROPOSAL_SHARE_SECRET so ci.sh generates a distinct disposable value.",
      });
    }
    if (process.env.BETTER_AUTH_URL !== ACCEPTANCE_ORIGIN) {
      problems.push({
        message: `BETTER_AUTH_URL must be ${ACCEPTANCE_ORIGIN} for ci.sh (it is '${process.env.BETTER_AUTH_URL ?? ""}'); the Playwright suites serve the app there`,
        fix: "Unset BETTER_AUTH_URL; ci.sh supplies the loopback origin.",
      });
    }
    if (process.env.APEX_INQUIRY_TENANT_ID !== FIXTURE_TENANT) {
      problems.push({
        message: `APEX_INQUIRY_TENANT_ID must be the seeded fixture workspace ${FIXTURE_TENANT} for ci.sh (it is '${process.env.APEX_INQUIRY_TENANT_ID ?? ""}')`,
        fix: "Unset APEX_INQUIRY_TENANT_ID; ci.sh supplies the fixture workspace that its scratch databases seed.",
      });
    }
    return problems;
  },

  // Next.js and wrangler both load these files and a value in one can override
  // what ci.sh passes to the suites, so a run would not be reproducible.
  "env-files"() {
    const found = [];
    for (const dir of [root, join(root, "apps/web")]) {
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        if (
          (name === ".env" ||
            name.startsWith(".env.") ||
            name.startsWith(".dev.vars")) &&
          name !== ".env.example"
        ) {
          found.push(dir === root ? name : `apps/web/${name}`);
        }
      }
    }
    return found.length === 0
      ? []
      : [
          {
            message: `local environment files exist and would override the values ci.sh gives the suites: ${found.join(", ")}`,
            fix: "Move or rename them for the run (for example mv apps/web/.env.local apps/web/.env.local.off), then restore them afterwards. ci.sh never reads, writes or deletes them.",
          },
        ];
  },

  "acceptance-env"() {
    const problems = [];
    if (process.env.PLAYWRIGHT_REUSE_SERVER === "1") {
      problems.push({
        message:
          "PLAYWRIGHT_REUSE_SERVER=1 is set; the suites would run against an unknown server and database instead of the scratch database ci.sh seeds",
        fix: `Unset PLAYWRIGHT_REUSE_SERVER, or skip the browser suites explicitly with ${SKIP_HINT_E2E}.`,
      });
    }
    const executable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    if (executable && !existsSync(executable)) {
      problems.push({
        message: `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH points to a missing file: ${executable}`,
        fix: "Fix the path, or unset it to use the Playwright-managed Chromium.",
      });
    }
    return problems;
  },

  async ports(arg) {
    const problems = [];
    for (const port of (arg ?? "").split(",").filter(Boolean).map(Number)) {
      // A successful connect proves something is serving; a failed bind
      // catches a listener that does not accept connections yet.
      const connected = await new Promise((done) => {
        const socket = createConnection({ port, host: "127.0.0.1" });
        socket.setTimeout(1000, () => socket.destroy());
        socket.once("connect", () => {
          socket.destroy();
          done(true);
        });
        socket.once("error", () => done(false));
        socket.once("close", () => done(false));
      });
      const code = connected
        ? "ECONNECT: something accepts connections there"
        : await new Promise((done) => {
            const server = createServer();
            server.once("error", (error) => done(error.code ?? "ERROR"));
            server.listen(port, "127.0.0.1", () =>
              server.close(() => done(null)),
            );
          });
      if (code) {
        problems.push({
          message: `127.0.0.1:${port} is not available (${code}); the acceptance suites start their own server there`,
          fix: `Stop whatever is listening on port ${port} and run again.`,
        });
      }
    }
    return problems;
  },

  symlink(arg) {
    // opennextjs-cloudflare build creates symbolic links; prove the host can.
    let dir;
    try {
      const base = arg ?? tmpdir();
      mkdirSync(base, { recursive: true });
      dir = mkdtempSync(join(base, "ci-symlink-"));
      writeFileSync(join(dir, "target.txt"), "x");
      mkdirSync(join(dir, "target-dir"));
      symlinkSync(join(dir, "target.txt"), join(dir, "file-link"));
      symlinkSync(join(dir, "target-dir"), join(dir, "dir-link"), "dir");
      readlinkSync(join(dir, "file-link"));
      readlinkSync(join(dir, "dir-link"));
      return [];
    } catch (error) {
      return [
        {
          message: `this host cannot create symbolic links (${error.code ?? error.message}); the OpenNext Cloudflare build behind the Worker smoke requires them`,
          fix: `Run ci.sh on Linux, macOS or WSL (Ubuntu), or on Windows enable Developer Mode (Settings > System > For developers) or use an elevated shell. To skip the Worker smoke explicitly set ${SKIP_HINT_WORKER}; the run is then reported as 'CI PASSED WITH EXPLICIT SKIPS' and is not a full pass.`,
        },
      ];
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  },

  async browsers(arg) {
    const names = (arg ?? "chromium").split(",").filter(Boolean);
    const problems = [];
    let playwright;
    try {
      playwright = webRequire("@playwright/test");
    } catch {
      return [
        {
          message: "@playwright/test is not installed",
          fix: "Run 'corepack pnpm install --frozen-lockfile' first.",
        },
      ];
    }
    const installHint = `corepack pnpm --filter @apex/web exec playwright install ${names.join(" ")}${process.platform === "linux" ? " (add --with-deps on a fresh Linux host)" : ""}`;
    for (const name of names) {
      const options = { timeout: 30_000 };
      if (
        name === "chromium" &&
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ) {
        options.executablePath =
          process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
      }
      try {
        const browser = await playwright[name].launch(options);
        await browser.close();
      } catch (error) {
        problems.push({
          message: `Playwright ${name} cannot start: ${String(error.message).split("\n")[0]}`,
          fix: `Install it (CI never downloads): ${installHint}. A system Chromium can be used with PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH. To skip the browser suites explicitly set ${SKIP_HINT_E2E}.`,
        });
      }
    }
    return problems;
  },

  "worker-runtime"() {
    const wrangler = join(
      root,
      "apps/web/node_modules/wrangler/bin/wrangler.js",
    );
    if (!existsSync(wrangler)) {
      return [
        {
          message: "wrangler is not installed in apps/web",
          fix: "Run 'corepack pnpm install --frozen-lockfile' first.",
        },
      ];
    }
    try {
      const wranglerRequire = createRequire(
        realpathSync(join(root, "apps/web/node_modules/wrangler/package.json")),
      );
      // workerd is a dependency of miniflare, which wrangler depends on.
      const miniflareRequire = createRequire(
        wranglerRequire.resolve("miniflare/package.json"),
      );
      const workerd = miniflareRequire("workerd").default;
      execFileSync(workerd, ["--version"], { stdio: "pipe", timeout: 30_000 });
      return [];
    } catch (error) {
      return [
        {
          message: `the local workerd runtime cannot run: ${String(error.message).split("\n")[0]}`,
          fix: `Reinstall dependencies on a supported platform (workerd ships per-platform binaries; pnpm must be allowed to run its install script). To skip the Worker smoke explicitly set ${SKIP_HINT_WORKER}.`,
        },
      ];
    }
  },

  async "database-server"() {
    const parsed = parseDatabaseUrl(process.env.DATABASE_URL ?? "");
    if (parsed.error)
      return [{ message: parsed.error, fix: "See the database check." }];
    let client;
    try {
      const { Client } = webRequire("pg");
      client = new Client({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 5000,
      });
      await client.connect();
      const { rows } = await client.query(
        "select current_user as name, (rolcreatedb or rolsuper) as can_create, current_setting('server_version_num')::int as version from pg_roles where rolname = current_user",
      );
      const problems = [];
      if (!rows[0]?.can_create) {
        problems.push({
          message: `database role '${rows[0]?.name}' cannot create databases; the browser suites each run against a fresh scratch database`,
          fix: `Grant it on the disposable server: ALTER ROLE ${rows[0]?.name} CREATEDB; or set ${SKIP_HINT_E2E} ${SKIP_HINT_WORKER} to skip them explicitly.`,
        });
      }
      if (rows[0] && rows[0].version < 130000) {
        problems.push({
          message: `PostgreSQL ${rows[0].version} is too old; scratch databases are dropped with DROP DATABASE ... WITH (FORCE) (PostgreSQL 13+)`,
          fix: "Use PostgreSQL 13 or newer for the disposable database.",
        });
      }
      return problems;
    } catch (error) {
      return [
        {
          message: `cannot connect to the database in DATABASE_URL: ${String(error.message).split("\n")[0]}`,
          fix: "Start the disposable local PostgreSQL server (and create the database named in DATABASE_URL) before running ci.sh.",
        },
      ];
    } finally {
      await client?.end().catch(() => undefined);
    }
  },
};

async function runChecks(specs) {
  const failures = [];
  for (const spec of specs) {
    const [name, ...rest] = spec.split("=");
    if (!(name in checks)) {
      console.error(`ci-support: unknown check '${name}'`);
      process.exit(2);
    }
    const problems = await checks[name](rest.join("=") || undefined);
    if (problems.length === 0) console.log(`ok: ${name}`);
    for (const problem of problems) failures.push({ name, ...problem });
  }
  if (failures.length > 0) {
    console.error(`CI preflight FAILED (${failures.length} problem(s)):`);
    for (const { name, message, fix } of failures) {
      console.error(`  - [${name}] ${message}`);
      console.error(`      fix: ${fix}`);
    }
    process.exit(1);
  }
}

function adminClient() {
  const parsed = parseDatabaseUrl(process.env.DATABASE_URL ?? "");
  if (parsed.error) {
    console.error(`CI: ${parsed.error}`);
    process.exit(1);
  }
  const { Client } = webRequire("pg");
  return {
    base: parsed.url,
    client: new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
    }),
  };
}

const SCRATCH_NAME = /^apex_ci_[a-z0-9]+_[0-9a-f]{8}$/;

async function scratchCreate(kind) {
  if (!/^[a-z0-9]+$/.test(kind ?? "")) {
    console.error(
      "ci-support: scratch-create needs a lowercase alphanumeric kind",
    );
    process.exit(2);
  }
  const { base, client } = adminClient();
  const name = `apex_ci_${kind}_${randomBytes(4).toString("hex")}`;
  try {
    await client.connect();
    await client.query(`create database "${name}"`);
  } catch (error) {
    console.error(
      `CI: could not create scratch database ${name}: ${String(error.message).split("\n")[0]}. The role in DATABASE_URL needs CREATEDB on the disposable server (ALTER ROLE <user> CREATEDB).`,
    );
    process.exit(1);
  } finally {
    await client.end().catch(() => undefined);
  }
  console.error(`CI: created scratch database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  process.stdout.write(url.toString());
}

async function scratchDrop(name) {
  if (!name || !SCRATCH_NAME.test(name)) {
    console.error(
      "ci-support: refusing to drop a database that ci.sh did not create",
    );
    process.exit(2);
  }
  const { client } = adminClient();
  try {
    await client.connect();
    await client.query(`drop database if exists "${name}" with (force)`);
  } catch (error) {
    console.error(
      `CI: could not drop scratch database ${name}: ${String(error.message).split("\n")[0]}. Drop it by hand: psql "$DATABASE_URL" -c 'drop database "${name}" with (force)'`,
    );
    process.exit(1);
  } finally {
    await client.end().catch(() => undefined);
  }
}

// One attempt; the caller loops and watches its own child process. The body
// must contain the expected text so a different server on the port is not
// mistaken for ours.
async function httpProbe(url, status, expected) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    const body = await response.text();
    if (response.status === Number(status) && body.includes(expected)) return;
  } catch {
    // Not serving yet.
  }
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (command === "check") await runChecks(args);
else if (command === "scratch-create") await scratchCreate(args[0]);
else if (command === "scratch-drop") await scratchDrop(args[0]);
else if (command === "http-probe") await httpProbe(...args);
else {
  console.error(
    "usage: ci-support.mjs check <name>... | scratch-create <kind> | scratch-drop <database-name> | http-probe <url> <status> <body-substring>",
  );
  process.exit(2);
}
