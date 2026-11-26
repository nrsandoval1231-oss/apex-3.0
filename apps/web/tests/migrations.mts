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

// Destructive operations are limited to new, randomly named local databases.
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
// The commit whose database an integrated branch must upgrade in place: the
// migration ledger as main shipped it (through 0012). Drizzle skips any journal
// entry whose timestamp is older than the newest applied one, so this leg proves
// the later migrations are really applied (not just that a fresh install works).
const mainBase =
  process.env.APEX_MIGRATION_MAIN_BASE ??
  "9f947034018fac917975b7286ab1a89e18fde86f";
const temp = mkdtempSync(join(tmpdir(), "apex-migrations-"));
const admin = new Pool({ connectionString: connection.toString() });
const kinds = ["fresh", "upgrade", "upgrade_main"] as const;
const names = kinds.map(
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
  const migrationsFolder = join(root, "packages/database/migrations");
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, "meta/_journal.json"), "utf8"),
  ) as { entries: { idx: number; tag: string; when: number }[] };
  // Timestamps must strictly increase in journal order, or a database that
  // already applied a later migration silently skips the earlier-stamped one.
  for (const [i, entry] of journal.entries.entries()) {
    assert.equal(entry.idx, i, `Journal idx gap at ${entry.tag}`);
    if (i > 0)
      assert(
        entry.when > journal.entries[i - 1].when,
        `Journal timestamp for ${entry.tag} must be newer than ${journal.entries[i - 1].tag}`,
      );
  }
  // Check out the migration folder of a base commit into its own directory.
  function extract(commit: string, directory: string) {
    const files = execFileSync(
      "git",
      ["ls-tree", "-r", "--name-only", commit, "packages/database/migrations"],
      { cwd: root, encoding: "utf8" },
    )
      .trim()
      .split("\n");
    for (const file of files) {
      const target = join(
        directory,
        file.replace("packages/database/migrations/", ""),
      );
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(
        target,
        execFileSync("git", ["show", `${commit}:${file}`], { cwd: root }),
      );
    }
  }
  const baseFolders = [
    undefined,
    join(temp, "base"),
    join(temp, "main"),
  ] as const;
  extract(base, baseFolders[1]);
  extract(mainBase, baseFolders[2]);
  for (const [index, name] of names.entries()) {
    await admin.query(`CREATE DATABASE "${name}"`);
    const url = new URL(connection);
    url.pathname = `/${name}`;
    const pool = new Pool({ connectionString: url.toString() });
    pools.push(pool);
    const baseFolder = baseFolders[index];
    if (baseFolder) {
      await migrate(drizzle(pool), { migrationsFolder: baseFolder });
      if (index === 2) {
        // Exactly main's database: nothing of the designer migrations exists yet.
        const baseJournal = JSON.parse(
          readFileSync(join(baseFolder, "meta/_journal.json"), "utf8"),
        ) as { entries: { tag: string }[] };
        assert.equal(
          baseJournal.entries.at(-1)?.tag,
          "0012_lead_source_index",
          "The main base must end at migration 0012",
        );
        const preUpgrade = await pool.query(
          `SELECT
             (SELECT count(*)::int FROM information_schema.columns
               WHERE table_schema='public' AND table_name='design_revisions'
                 AND column_name='geometry_envelope') AS envelope,
             to_regclass('public.designer_estimates') AS estimates`,
        );
        assert.equal(preUpgrade.rows[0].envelope, 0);
        assert.equal(preUpgrade.rows[0].estimates, null);
      }
    }
    await migrate(drizzle(pool), { migrationsFolder });
    const designerObjects = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM information_schema.columns
           WHERE table_schema='public' AND table_name='design_revisions'
             AND column_name='geometry_envelope') AS envelope,
         to_regclass('public.designer_estimates') AS estimates`,
    );
    assert.equal(
      designerObjects.rows[0].envelope,
      1,
      `${kinds[index]}: design_revisions.geometry_envelope is missing`,
    );
    assert.equal(
      designerObjects.rows[0].estimates,
      "designer_estimates",
      `${kinds[index]}: designer_estimates is missing`,
    );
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
    assert.equal(applied.rows[0].count, journal.entries.length);
    console.log(
      `${["Fresh", "Upgrade", "Upgrade from main 0012"][index]} installation and idempotent rerun: PASS`,
    );
  }
  assert.deepEqual(
    await catalog(pools[0]),
    await catalog(pools[1]),
    "Fresh and upgraded schemas differ",
  );
  assert.deepEqual(
    await catalog(pools[0]),
    await catalog(pools[2]),
    "Fresh and main-upgraded schemas differ",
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
    "activity",
    "construction_plans",
    "construction_phases",
    "milestone_gates",
    "milestone_evidence",
    "milestone_transitions",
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
