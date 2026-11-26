import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const databases = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/database",
);
const ledger = "__drizzle_proposal_migrations";

/**
 * Drizzle silently skips a migration whose journal `when` is not newer than the newest one already
 * applied, so every commercial entry must be strictly later than the one before it. A database at
 * commercial migration 0002 must take 0003 (contracts, jobs, change orders and their guards),
 * keep its proposals, and end up identical to a fresh installation.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "Commercial ledger upgrade from proposal migration 0002",
  () => {
    const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const names = {
      upgrade: `apex_cup_${suffix}`,
      fresh: `apex_cfr_${suffix}`,
    };
    const admin = new Pool({ connectionString: process.env.DATABASE_URL });
    const pools = {} as Record<"upgrade" | "fresh", Pool>;
    const scratch: string[] = [];
    const urlFor = (name: string) => {
      const url = new URL(process.env.DATABASE_URL!);
      url.pathname = `/${name}`;
      return url.toString();
    };
    const run = (pool: Pool, folder: string, table?: string) =>
      migrate(drizzle(pool), {
        migrationsFolder: folder,
        ...(table ? { migrationsTable: table } : {}),
      });
    const catalog = async (pool: Pool) =>
      (
        await pool.query(`
      SELECT 'column' AS kind, table_name AS name,
        column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS definition
      FROM information_schema.columns WHERE table_schema = 'public'
      UNION ALL SELECT 'constraint', c.relname, pg_get_constraintdef(p.oid)
        FROM pg_constraint p JOIN pg_class c ON c.oid = p.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      UNION ALL SELECT 'trigger', c.relname, pg_get_triggerdef(t.oid)
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal
      UNION ALL SELECT 'index', tablename, indexdef FROM pg_indexes WHERE schemaname = 'public'
      UNION ALL SELECT 'function', p.proname, pg_get_functiondef(p.oid)
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prokind = 'f'
      ORDER BY 1, 2, 3`)
      ).rows;
    const ids = {
      tenant: "bbbbbbbb-0000-4000-8000-000000000001",
      customer: "bbbbbbbb-0000-4000-8000-0000000000c1",
      lead: "bbbbbbbb-0000-4000-8000-0000000000d1",
      proposal: "bbbbbbbb-0000-4000-8000-0000000000e1",
      version: "bbbbbbbb-0000-4000-8000-0000000000f1",
    };

    beforeAll(async () => {
      const temp = await mkdtemp(join(tmpdir(), "apex-commercial-upgrade-"));
      scratch.push(temp);
      const stream = join(temp, "commercial-0002");
      await mkdir(join(stream, "meta"), { recursive: true });
      const source = join(databases, "proposal-migrations");
      const journal = JSON.parse(
        await readFile(join(source, "meta/_journal.json"), "utf8"),
      );
      journal.entries = journal.entries.slice(0, 3);
      for (const entry of journal.entries) {
        await cp(
          join(source, `${entry.tag}.sql`),
          join(stream, `${entry.tag}.sql`),
        );
        await cp(
          join(
            source,
            `meta/${String(entry.idx).padStart(4, "0")}_snapshot.json`,
          ),
          join(
            stream,
            `meta/${String(entry.idx).padStart(4, "0")}_snapshot.json`,
          ),
        );
      }
      await writeFile(
        join(stream, "meta/_journal.json"),
        JSON.stringify(journal),
      );
      for (const name of Object.values(names))
        await admin.query(`CREATE DATABASE "${name}"`);
      pools.upgrade = new Pool({ connectionString: urlFor(names.upgrade) });
      pools.fresh = new Pool({ connectionString: urlFor(names.fresh) });
      const core = join(databases, "migrations");
      await run(pools.fresh, core);
      await run(pools.fresh, source, ledger);
      await run(pools.upgrade, core);
      await run(pools.upgrade, stream, ledger);
      const q = (text: string, values: unknown[] = []) =>
        pools.upgrade.query(text, values);
      await q(`insert into tenants(id,name) values ($1,'Commercial upgrade')`, [
        ids.tenant,
      ]);
      await q(
        `insert into "user"(id,name,email) values ('u-cup','Upgrade manager','cup@example.test')`,
      );
      await q(
        `insert into memberships(tenant_id,user_id,role) values ($1,'u-cup','manager')`,
        [ids.tenant],
      );
      await q(
        `insert into customers(id,tenant_id,name) values ($1,$2,'Upgrade customer')`,
        [ids.customer, ids.tenant],
      );
      await q(
        `insert into leads(id,tenant_id,customer_id,name,email,division,details,source) values ($1,$2,$3,'Upgrade lead','cup-lead@example.test','designer-pools','x','test')`,
        [ids.lead, ids.tenant, ids.customer],
      );
      await q(
        `insert into proposals(id,tenant_id,opportunity_id,customer_id,created_by) values ($1,$2,$3,$4,'u-cup')`,
        [ids.proposal, ids.tenant, ids.lead, ids.customer],
      );
      await q(
        `insert into proposal_versions(id,tenant_id,proposal_id,version,snapshot,customer_document,content_hash,readiness,created_by) values ($1,$2,$3,1,'{}','{}',$4,'preliminary','u-cup')`,
        [ids.version, ids.tenant, ids.proposal, "c".repeat(64)],
      );
      await q(
        `update proposals set current_version = 1, lock_version = 2 where id = $1`,
        [ids.proposal],
      );
      await q(
        `update proposals set status = 'internal-review', lock_version = 3 where id = $1`,
        [ids.proposal],
      );
      await q(
        `update proposals set status = 'approved', lock_version = 4 where id = $1`,
        [ids.proposal],
      );
    });
    afterAll(async () => {
      await Promise.all(Object.values(pools).map((pool) => pool.end()));
      for (const name of Object.values(names))
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
      for (const dir of scratch)
        await rm(dir, { recursive: true, force: true });
    });

    it("keeps the commercial journal strictly increasing in `when`", async () => {
      const journal = JSON.parse(
        await readFile(
          join(databases, "proposal-migrations/meta/_journal.json"),
          "utf8",
        ),
      );
      const whens: number[] = journal.entries.map(
        (e: { when: number }) => e.when,
      );
      expect(whens.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < whens.length; i++)
        expect(
          whens[i],
          `entry ${i} must be later than entry ${i - 1}`,
        ).toBeGreaterThan(whens[i - 1]);
      expect(journal.entries.map((e: { idx: number }) => e.idx)).toEqual(
        journal.entries.map((_: unknown, i: number) => i),
      );
    });

    it("applies 0003 on top of a 0002 database, keeping its proposals, and equals a fresh install", async () => {
      const before = (
        await pools.upgrade.query("select * from proposals where id = $1", [
          ids.proposal,
        ])
      ).rows[0];
      expect(before.status).toBe("approved");
      expect(
        (
          await pools.upgrade.query(
            "select to_regclass('public.contracts') as t",
          )
        ).rows[0].t,
      ).toBeNull();
      await run(pools.upgrade, join(databases, "proposal-migrations"), ledger);
      const journal = JSON.parse(
        await readFile(
          join(databases, "proposal-migrations/meta/_journal.json"),
          "utf8",
        ),
      );
      expect(
        (
          await pools.upgrade.query(
            `select count(*)::int as n from drizzle.${ledger}`,
          )
        ).rows[0].n,
      ).toBe(journal.entries.length);
      expect(
        (
          await pools.upgrade.query("select * from proposals where id = $1", [
            ids.proposal,
          ])
        ).rows[0],
      ).toEqual(before);
      expect(await catalog(pools.upgrade)).toEqual(await catalog(pools.fresh));
      // The retained approved proposal obeys the new guards: it cannot become contracted without a contract.
      await expect(
        pools.upgrade.query(
          "update proposals set status = 'contracted', lock_version = lock_version + 1 where id = $1",
          [ids.proposal],
        ),
      ).rejects.toThrow(/pins its current version/);
      // A rerun is idempotent.
      const rerun = await catalog(pools.upgrade);
      await run(pools.upgrade, join(databases, "proposal-migrations"), ledger);
      expect(await catalog(pools.upgrade)).toEqual(rerun);
    });
  },
);
