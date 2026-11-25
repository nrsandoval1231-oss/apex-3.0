import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { backfillProposalArtifacts } from "./artifact-backfill";
import {
  artifactStorageKey,
  fileArtifactStorage,
  readArtifactBytes,
} from "./artifact-storage";

const databases = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/database",
);

/**
 * Upgrade path for retained evidence: a database that already holds legacy base64 artifacts
 * (proposal migration 0000 only) must take migration 0001 without altering those rows, keep
 * the immutability protections, match a fresh install, and then be offloadable by the backfill.
 * Uses two disposable databases created beside DATABASE_URL and dropped afterwards.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "Proposal artifact upgrade from legacy base64 storage",
  () => {
    const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const names = {
      upgrade: `apex_upg_${suffix}`,
      fresh: `apex_frs_${suffix}`,
    };
    const admin = new Pool({ connectionString: process.env.DATABASE_URL });
    const pools: Record<"upgrade" | "fresh", Pool> = {} as never;
    const scratch: string[] = [];
    const tenantId = "aaaaaaaa-0000-4000-8000-000000000001";
    const proposalId = "aaaaaaaa-0000-4000-8000-0000000000e1",
      versionId = "aaaaaaaa-0000-4000-8000-0000000000f1";
    const bytes = Buffer.from(
      "%PDF-1.7 legacy retained artifact for the upgrade test",
    );
    const hash = createHash("sha256").update(bytes).digest("hex");
    const legacyId = crypto.randomUUID(),
      tamperedId = crypto.randomUUID();
    let legacyBefore: Record<string, unknown>;

    const urlFor = (name: string) => {
      const url = new URL(process.env.DATABASE_URL!);
      url.pathname = `/${name}`;
      return url.toString();
    };
    const dbMigrate = (pool: Pool, folder: string, table?: string) =>
      migrate(drizzle(pool), {
        migrationsFolder: folder,
        ...(table ? { migrationsTable: table } : {}),
      });
    async function structure(pool: Pool) {
      const rows = await pool.query(`
      SELECT 'column' AS kind, column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS definition
        FROM information_schema.columns WHERE table_schema='public' AND table_name='proposal_artifacts'
      UNION ALL SELECT 'constraint', conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.proposal_artifacts'::regclass
      UNION ALL SELECT 'trigger', pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid='public.proposal_artifacts'::regclass AND NOT tgisinternal
      UNION ALL SELECT 'function', pg_get_functiondef(p.oid) FROM pg_proc p WHERE p.proname IN ('apex_guard_proposal_artifact_update','apex_reject_proposal_evidence_change')
      ORDER BY 1, 2`);
      return rows.rows;
    }

    beforeAll(async () => {
      const temp = await mkdtemp(join(tmpdir(), "apex-upgrade-"));
      scratch.push(temp);
      // Proposal stream truncated to migration 0000, exactly as it shipped before object storage.
      const legacyStream = join(temp, "legacy-proposal-migrations");
      await mkdir(join(legacyStream, "meta"), { recursive: true });
      await cp(
        join(databases, "proposal-migrations/0000_proposal_studio.sql"),
        join(legacyStream, "0000_proposal_studio.sql"),
      );
      await cp(
        join(databases, "proposal-migrations/meta/0000_snapshot.json"),
        join(legacyStream, "meta/0000_snapshot.json"),
      );
      const journal = JSON.parse(
        await readFile(
          join(databases, "proposal-migrations/meta/_journal.json"),
          "utf8",
        ),
      );
      journal.entries = journal.entries.slice(0, 1);
      await writeFile(
        join(legacyStream, "meta/_journal.json"),
        JSON.stringify(journal),
      );
      for (const name of Object.values(names))
        await admin.query(`CREATE DATABASE "${name}"`);
      pools.upgrade = new Pool({ connectionString: urlFor(names.upgrade) });
      pools.fresh = new Pool({ connectionString: urlFor(names.fresh) });
      const core = join(databases, "migrations"),
        proposals = join(databases, "proposal-migrations"),
        ledger = "__drizzle_proposal_migrations";
      await dbMigrate(pools.fresh, core);
      await dbMigrate(pools.fresh, proposals, ledger);
      await dbMigrate(pools.upgrade, core);
      await dbMigrate(pools.upgrade, legacyStream, ledger);
      // Legacy state: base64 artifacts retained by the previous release (one valid, one whose bytes do not match its hash).
      const q = (text: string, values: unknown[] = []) =>
        pools.upgrade.query(text, values);
      await q(`insert into tenants(id,name) values ($1,'Upgrade tenant')`, [
        tenantId,
      ]);
      await q(
        `insert into "user"(id,name,email) values ('u-upg','Upgrade manager','upg@example.test')`,
      );
      await q(
        `insert into memberships(tenant_id,user_id,role) values ($1,'u-upg','manager')`,
        [tenantId],
      );
      await q(
        `insert into customers(id,tenant_id,name) values ('aaaaaaaa-0000-4000-8000-0000000000c1',$1,'Upgrade customer')`,
        [tenantId],
      );
      await q(
        `insert into leads(id,tenant_id,customer_id,name,email,division,details,source) values ('aaaaaaaa-0000-4000-8000-0000000000d1',$1,'aaaaaaaa-0000-4000-8000-0000000000c1','Upgrade lead','u@example.test','designer-pools','x','test')`,
        [tenantId],
      );
      await q(
        `insert into proposals(id,tenant_id,opportunity_id,customer_id,created_by) values ($1,$2,'aaaaaaaa-0000-4000-8000-0000000000d1','aaaaaaaa-0000-4000-8000-0000000000c1','u-upg')`,
        [proposalId, tenantId],
      );
      await q(
        `insert into proposal_versions(id,tenant_id,proposal_id,version,snapshot,customer_document,content_hash,readiness,created_by) values ($1,$2,$3,1,'{}','{}',repeat('1',64),'preliminary','u-upg')`,
        [versionId, tenantId, proposalId],
      );
      const insertArtifact = (
        id: string,
        kind: string,
        contentHash: string,
        content: Buffer,
        renderer: string,
      ) =>
        q(
          `insert into proposal_artifacts(id,tenant_id,proposal_id,version_id,kind,content_hash,content_base64,mime_type,renderer_version,metadata,created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{"legacy":true}','u-upg')`,
          [
            id,
            tenantId,
            proposalId,
            versionId,
            kind,
            contentHash,
            content.toString("base64"),
            kind === "pdf" ? "application/pdf" : "text/html",
            renderer,
          ],
        );
      await insertArtifact(legacyId, "pdf", hash, bytes, "legacy-pdf");
      await insertArtifact(
        tamperedId,
        "html",
        "9".repeat(64),
        Buffer.from("tampered"),
        "legacy-tampered",
      );
      legacyBefore = (
        await q("select * from proposal_artifacts where id = $1", [legacyId])
      ).rows[0];
      // Upgrade: apply the remaining (0001) migration on top of the legacy data.
      await dbMigrate(pools.upgrade, proposals, ledger);
    }, 120_000);

    // pool.end() resolves once the pool forgets its clients, before their
    // sockets close. DROP DATABASE ... WITH (FORCE) would then terminate
    // backends whose clients are still closing (FATAL 57P01), and the error
    // would surface as an unhandled pool error. Wait for every socket to close.
    async function closePool(pool: Pool) {
      const open = pool.totalCount;
      const closed = new Promise<void>((resolve) => {
        let removed = 0;
        if (open === 0) resolve();
        pool.on("remove", () => {
          if (++removed >= open) resolve();
        });
      });
      await pool.end();
      await closed;
    }

    afterAll(async () => {
      await Promise.all(
        Object.values(pools).map((pool) => pool && closePool(pool)),
      );
      for (const name of Object.values(names))
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
      for (const dir of scratch)
        await rm(dir, { recursive: true, force: true });
    });

    it("applies 0001 without changing retained legacy rows, which remain readable and hash-verified", async () => {
      const after = (
        await pools.upgrade.query(
          "select * from proposal_artifacts where id = $1",
          [legacyId],
        )
      ).rows[0];
      expect(after).toMatchObject({
        ...legacyBefore,
        storage_key: null,
        byte_size: null,
      });
      const row = {
        tenantId,
        contentHash: after.content_hash,
        contentBase64: after.content_base64,
        storageKey: after.storage_key,
        byteSize: after.byte_size,
      };
      expect(
        Buffer.from(
          await readArtifactBytes(row, async () => {
            throw new Error("legacy rows need no storage");
          }),
        ).equals(bytes),
      ).toBe(true);
      const ledger = await pools.upgrade.query(
        "select count(*)::int as n from drizzle.__drizzle_proposal_migrations",
      );
      const journal = JSON.parse(
        await readFile(
          join(databases, "proposal-migrations/meta/_journal.json"),
          "utf8",
        ),
      );
      expect(ledger.rows[0].n).toBe(journal.entries.length);
    });

    it("enforces workflow status transitions on proposals retained from before the guard", async () => {
      const before = (
        await pools.upgrade.query("select * from proposals where id = $1", [
          proposalId,
        ])
      ).rows[0];
      await expect(
        pools.upgrade.query(
          "update proposals set status = 'accepted', lock_version = lock_version + 1 where id = $1",
          [proposalId],
        ),
      ).rejects.toThrow(/Illegal proposal status transition/);
      expect(
        (
          await pools.upgrade.query("select * from proposals where id = $1", [
            proposalId,
          ])
        ).rows[0],
      ).toEqual(before);
    });

    it("matches a fresh installation (columns, constraints, triggers, guard functions)", async () => {
      expect(await structure(pools.upgrade)).toEqual(
        await structure(pools.fresh),
      );
      const triggers = (await structure(pools.upgrade))
        .filter((r) => r.kind === "trigger")
        .map((r) => String(r.definition));
      expect(
        triggers.some((t) =>
          /proposal_artifacts_offload_only BEFORE UPDATE .* FOR EACH ROW/.test(
            t,
          ),
        ),
      ).toBe(true);
      expect(
        triggers.some((t) =>
          /proposal_artifacts_immutable BEFORE DELETE OR TRUNCATE .* FOR EACH STATEMENT/.test(
            t,
          ),
        ),
      ).toBe(true);
      const role = await pools.upgrade.query(
        "select 1 from pg_roles where rolname = 'apex_artifact_offloader'",
      );
      expect(role.rowCount).toBe(1);
    });

    it("keeps DELETE, TRUNCATE and non-offload UPDATE rejected on the upgraded data", async () => {
      await expect(
        pools.upgrade.query("delete from proposal_artifacts where id = $1", [
          legacyId,
        ]),
      ).rejects.toThrow(/immutable evidence/);
      await expect(
        pools.upgrade.query("truncate proposal_artifacts cascade"),
      ).rejects.toThrow(/immutable evidence/);
      await expect(
        pools.upgrade.query(
          "update proposal_artifacts set metadata = '{}' where id = $1",
          [legacyId],
        ),
      ).rejects.toThrow(/immutable evidence/);
      expect(
        (
          await pools.upgrade.query(
            "select count(*)::int as n from proposal_artifacts",
          )
        ).rows[0].n,
      ).toBe(2);
    });

    it("then offloads the legacy row via the backfill and keeps the tampered row for review", async () => {
      const directory = await mkdtemp(join(tmpdir(), "apex-upgrade-store-"));
      scratch.push(directory);
      const storage = fileArtifactStorage(directory);
      const result = await backfillProposalArtifacts({
        pool: pools.upgrade,
        storage,
        apply: true,
      });
      expect(result).toMatchObject({
        eligible: 1,
        offloaded: 1,
        remaining: 1,
        failed: [],
      });
      expect(result.mismatched.map((m) => m.id)).toEqual([tamperedId]);
      const row = (
        await pools.upgrade.query(
          "select * from proposal_artifacts where id = $1",
          [legacyId],
        )
      ).rows[0];
      expect(row).toMatchObject({
        content_base64: null,
        storage_key: artifactStorageKey(tenantId, hash),
        byte_size: bytes.length,
        content_hash: hash,
      });
      expect(
        Buffer.from((await storage.get(row.storage_key))!).equals(bytes),
      ).toBe(true);
      await expect(
        pools.upgrade.query(
          "update proposal_artifacts set content_base64 = $2 where id = $1",
          [legacyId, bytes.toString("base64")],
        ),
      ).rejects.toThrow(/immutable evidence/);
      const tampered = (
        await pools.upgrade.query(
          "select content_base64 from proposal_artifacts where id = $1",
          [tamperedId],
        )
      ).rows[0];
      expect(tampered.content_base64).toBe(
        Buffer.from("tampered").toString("base64"),
      );
    });
  },
);
