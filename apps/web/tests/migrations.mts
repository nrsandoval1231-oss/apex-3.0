import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

// Destructive operations are limited to two new, randomly named local databases.
const connection = new URL(process.env.DATABASE_URL ?? "postgres://invalid");
assert(
  process.env.APEX_ALLOW_DEV_FIXTURES === "1",
  "Opt into disposable local databases",
);
assert(
  ["postgres:", "postgresql:"].includes(connection.protocol) &&
    !connection.search,
  "Use a PostgreSQL URL without driver query overrides",
);
assert(
  ["127.0.0.1", "localhost", "[::1]"].includes(connection.hostname),
  "Migration checks are local only",
);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const base =
  process.env.APEX_MIGRATION_BASE ?? "5bb1cd3d996ed219f8c4c782bf75e03454de3a14";
const temp = mkdtempSync(join(tmpdir(), "apex-migrations-"));
const admin = new Pool({ connectionString: connection.toString() });
const names = ["fresh", "upgrade"].map(
  (kind) => `apex_check_${kind}_${crypto.randomUUID().replaceAll("-", "")}`,
);
const pools: Pool[] = [];
async function catalog(pool: Pool) {
  return (
    await pool.query(`
    SELECT 'column' AS kind, table_name AS name,
      column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS definition
    FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL
    SELECT 'constraint', c.relname, pg_get_constraintdef(p.oid)
    FROM pg_constraint p JOIN pg_class c ON c.oid=p.conrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
    UNION ALL
    SELECT 'trigger', c.relname, pg_get_triggerdef(t.oid)
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal
    UNION ALL
    SELECT 'index', tablename, indexdef FROM pg_indexes WHERE schemaname='public'
    UNION ALL
    SELECT 'function', p.proname, pg_get_functiondef(p.oid)
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind='f'
    ORDER BY 1,2,3
  `)
  ).rows;
}
try {
  const files = execFileSync(
    "git",
    ["ls-tree", "-r", "--name-only", base, "packages/database/migrations"],
    { cwd: root, encoding: "utf8" },
  )
    .trim()
    .split("\n");
  for (const file of files) {
    const target = join(
      temp,
      file.replace("packages/database/migrations/", ""),
    );
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      execFileSync("git", ["show", `${base}:${file}`], { cwd: root }),
    );
  }
  for (const [index, name] of names.entries()) {
    await admin.query(`CREATE DATABASE "${name}"`);
    const url = new URL(connection);
    url.pathname = `/${name}`;
    const pool = new Pool({ connectionString: url.toString() });
    pools.push(pool);
    if (index === 1) await migrate(drizzle(pool), { migrationsFolder: temp });
    const migrationsFolder = join(root, "packages/database/migrations");
    await migrate(drizzle(pool), { migrationsFolder });
    const before = await catalog(pool);
    await migrate(drizzle(pool), { migrationsFolder });
    assert.deepEqual(
      await catalog(pool),
      before,
      "Rerun changed database structure",
    );
    const applied = await pool.query(
      "SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations",
    );
    assert.equal(
      applied.rows[0].count,
      JSON.parse(
        readFileSync(join(migrationsFolder, "meta/_journal.json"), "utf8"),
      ).entries.length,
    );
    console.log(
      `${index === 0 ? "Fresh" : "Upgrade"} installation and idempotent rerun: PASS`,
    );
  }
  assert.deepEqual(
    await catalog(pools[0]),
    await catalog(pools[1]),
    "Fresh and upgraded schemas differ",
  );
  const triggers = (await catalog(pools[0])).filter(
    (row) => row.kind === "trigger",
  );
  const tables = [
    "inquiries",
    "lead_activities",
    "marketing_assets",
    "marketing_revisions",
    "marketing_events",
    "marketing_approvals",
    "design_revisions",
    "designer_estimates",
    "automation_job_events",
    "automation_claim_receipts",
    "marketing_commands",
  ];
  for (const table of tables) {
    // A baseline-only run verifies CRM; integrated runs verify every new evidence table.
    if (
      !(await catalog(pools[0])).some(
        (row) => row.kind === "column" && row.name === table,
      )
    )
      continue;
    assert(
      triggers.some((row) => row.name === table),
      `Immutable ${table} trigger missing`,
    );
    await assert.rejects(
      pools[0].query(`UPDATE ${table} SET tenant_id = tenant_id`),
      /immutable/i,
    );
    if (table === "automation_claim_receipts") {
      // DELETE is a gated retention purge: it is refused unless the principal belongs to
      // apex_automation_receipt_purger (superusers always pass, so test as a plain role).
      const role = `apex_check_receipts_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
      await pools[0].query(`CREATE ROLE "${role}" NOLOGIN`);
      const client = await pools[0].connect();
      try {
        await pools[0].query(`GRANT SELECT, DELETE ON ${table} TO "${role}"`);
        await client.query("BEGIN");
        await client.query(`SET LOCAL ROLE "${role}"`);
        await assert.rejects(
          client.query(`DELETE FROM ${table}`),
          /immutable/i,
        );
      } finally {
        await client.query("ROLLBACK").catch(() => undefined);
        client.release();
        await pools[0].query(`DROP OWNED BY "${role}"`);
        await pools[0].query(`DROP ROLE "${role}"`);
      }
    } else
      await assert.rejects(
        pools[0].query(`DELETE FROM ${table}`),
        /immutable/i,
      );
    await assert.rejects(
      pools[0].query(`TRUNCATE ${table} CASCADE`),
      /immutable/i,
    );
  }
  console.log(
    "Fresh/upgrade schema parity and immutable evidence protections: PASS",
  );
} finally {
  await Promise.all(pools.map((pool) => pool.end()));
  for (const name of names)
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
  await admin.end();
  rmSync(temp, { recursive: true, force: true });
}
