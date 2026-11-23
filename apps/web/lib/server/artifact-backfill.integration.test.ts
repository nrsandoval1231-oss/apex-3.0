import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import { backfillProposalArtifacts } from "./artifact-backfill";
import {
  artifactStorageKey,
  fileArtifactStorage,
  readArtifactBytes,
  type ArtifactStorage,
} from "./artifact-storage";
import { closeDatabase, getDatabase, type Database } from "./db";

describe.skipIf(!process.env.DATABASE_URL)(
  "Legacy proposal artifact backfill to object storage",
  () => {
    let db: Database;
    let pool: Pool;
    let directory: string;
    const tenantId = crypto.randomUUID();
    const actorId = crypto.randomUUID(),
      customerId = crypto.randomUUID();
    const opportunityId = crypto.randomUUID(),
      proposalId = crypto.randomUUID(),
      versionId = crypto.randomUUID();
    const sha = (bytes: Buffer) =>
      createHash("sha256").update(bytes).digest("hex");
    const pdfBytes = Buffer.concat([
      Buffer.from("%PDF-1.7\n"),
      Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 31) % 256)),
    ]);
    const htmlBytes = Buffer.from(
      "<!doctype html><title>Legacy proposal é</title>",
    );
    const tamperedBytes = Buffer.from("these bytes are not what was hashed");
    const legacy = (
      kind: "pdf" | "html",
      bytes: Buffer,
      contentHash = sha(bytes),
    ) => ({
      id: crypto.randomUUID(),
      tenantId,
      proposalId,
      versionId,
      kind,
      mimeType: kind === "pdf" ? "application/pdf" : "text/html",
      rendererVersion: `legacy-${kind}-${contentHash.slice(0, 6)}`,
      metadata: { legacy: true },
      createdBy: actorId,
      contentHash,
      contentBase64: bytes.toString("base64"),
    });
    const rows = {
      pdf: legacy("pdf", pdfBytes),
      html: legacy("html", htmlBytes),
      tampered: legacy("html", tamperedBytes, "7".repeat(64)),
    };

    beforeAll(async () => {
      directory = await mkdtemp(join(tmpdir(), "apex-backfill-test-"));
      db = await getDatabase();
      pool = new Pool({ connectionString: process.env.DATABASE_URL });
      await db
        .insert(s.tenants)
        .values({ id: tenantId, name: "Artifact backfill fixture" });
      await db.insert(s.user).values({
        id: actorId,
        name: "Backfill manager",
        email: `${actorId}@example.test`,
      });
      await db
        .insert(s.memberships)
        .values({ tenantId, userId: actorId, role: "manager" });
      await db
        .insert(s.customers)
        .values({ id: customerId, tenantId, name: "Backfill customer" });
      await db.insert(s.leads).values({
        id: opportunityId,
        tenantId,
        customerId,
        name: "Backfill opportunity",
        email: "backfill@example.test",
        division: "designer-pools",
        details: "Fictional backfill fixture",
        source: "test",
      });
      await db.insert(p.proposals).values({
        id: proposalId,
        tenantId,
        opportunityId,
        customerId,
        createdBy: actorId,
      });
      await db.insert(p.proposalVersions).values({
        id: versionId,
        tenantId,
        proposalId,
        version: 1,
        snapshot: {},
        customerDocument: {},
        contentHash: "1".repeat(64),
        readiness: "preliminary",
        createdBy: actorId,
      });
      await db.insert(p.proposalArtifacts).values(Object.values(rows));
    });
    afterAll(async () => {
      await pool?.end();
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx
          .delete(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.tenantId, tenantId));
        await tx
          .delete(p.proposalVersions)
          .where(eq(p.proposalVersions.tenantId, tenantId));
        await tx.delete(p.proposals).where(eq(p.proposals.tenantId, tenantId));
        await tx.delete(s.leads).where(eq(s.leads.tenantId, tenantId));
        await tx.delete(s.customers).where(eq(s.customers.tenantId, tenantId));
        await tx
          .delete(s.memberships)
          .where(eq(s.memberships.tenantId, tenantId));
        await tx.delete(s.user).where(eq(s.user.id, actorId));
        await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      });
      await closeDatabase();
      await rm(directory, { recursive: true, force: true });
    });
    const load = async (id: string) =>
      (
        await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, id))
      )[0];

    it("dry run reports counts and the mismatch but writes nothing", async () => {
      const result = await backfillProposalArtifacts({
        pool,
        storage: null,
        apply: false,
        tenantId,
      });
      expect(result).toMatchObject({
        apply: false,
        inspected: 3,
        eligible: 2,
        offloaded: 0,
        remaining: 3,
        failed: [],
        aborted: false,
      });
      expect(result.mismatched.map((m) => m.id)).toEqual([rows.tampered.id]);
      expect((await load(rows.pdf.id)).contentBase64).toBe(
        rows.pdf.contentBase64,
      );
    });

    it("offloads verified rows with identical bytes, skips and reports the tampered row, and changes nothing else", async () => {
      const storage = fileArtifactStorage(directory);
      const before = {
        pdf: await load(rows.pdf.id),
        html: await load(rows.html.id),
        tampered: await load(rows.tampered.id),
      };
      const result = await backfillProposalArtifacts({
        pool,
        storage,
        apply: true,
        batchSize: 1,
        tenantId,
      });
      expect(result).toMatchObject({
        apply: true,
        inspected: 3,
        eligible: 2,
        offloaded: 2,
        remaining: 1,
        failed: [],
        aborted: false,
      });
      expect(result.mismatched.map((m) => m.id)).toEqual([rows.tampered.id]);
      for (const [name, bytes] of [
        ["pdf", pdfBytes],
        ["html", htmlBytes],
      ] as const) {
        const after = await load(rows[name].id);
        expect(after).toMatchObject({
          ...before[name],
          contentBase64: null,
          storageKey: artifactStorageKey(tenantId, sha(bytes)),
          byteSize: bytes.length,
        });
        expect(
          (await readFile(join(directory, tenantId, sha(bytes)))).equals(bytes),
        ).toBe(true);
        expect(
          Buffer.from(
            await readArtifactBytes(after, async () => storage),
          ).equals(bytes),
        ).toBe(true);
      }
      expect(await load(rows.tampered.id)).toEqual(before.tampered);
    });

    it("is idempotent: a second run is a no-op and still reports the tampered row", async () => {
      const storage = fileArtifactStorage(directory);
      const result = await backfillProposalArtifacts({
        pool,
        storage,
        apply: true,
        tenantId,
      });
      expect(result).toMatchObject({
        inspected: 1,
        eligible: 0,
        offloaded: 0,
        remaining: 1,
        failed: [],
      });
      expect(result.mismatched.map((m) => m.id)).toEqual([rows.tampered.id]);
    });

    it("never offloads when the written object cannot be read back with the same hash", async () => {
      const good = legacy("pdf", Buffer.from("%PDF-1.7 read-back check"));
      await db.insert(p.proposalArtifacts).values(good);
      const real = fileArtifactStorage(directory);
      const corrupting: ArtifactStorage = {
        put: async (key, bytes, options) => {
          await real.put(key, bytes, options);
          await writeFile(
            join(directory, tenantId, key.split("/").pop()!),
            "corrupted",
          );
        },
        get: real.get,
        head: real.head,
      };
      const failed = await backfillProposalArtifacts({
        pool,
        storage: corrupting,
        apply: true,
        tenantId,
      });
      expect(failed.failed.map((f) => f.id)).toEqual([good.id]);
      expect(failed.offloaded).toBe(0);
      expect((await load(good.id)).contentBase64).toBe(good.contentBase64);
      // Resumable: with a healthy backend the same row now completes.
      const resumed = await backfillProposalArtifacts({
        pool,
        storage: real,
        apply: true,
        tenantId,
      });
      expect(resumed).toMatchObject({ offloaded: 1, failed: [] });
      expect((await load(good.id)).contentBase64).toBeNull();
    });

    it("explains and writes nothing when the database principal is not an apex_artifact_offloader member", async () => {
      const role = `apex_test_backfill_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const stale = await pool.query(
        "select rolname from pg_roles where rolname like 'apex_test_backfill_%'",
      );
      for (const { rolname } of stale.rows as Array<{ rolname: string }>) {
        await pool.query(`DROP OWNED BY "${rolname}"`);
        await pool.query(`DROP ROLE IF EXISTS "${rolname}"`);
      }
      const gated = legacy("pdf", Buffer.from("%PDF-1.7 role gated backfill"));
      await db.insert(p.proposalArtifacts).values(gated);
      const target = await mkdtemp(join(tmpdir(), "apex-backfill-gate-"));
      await pool.query(`CREATE ROLE "${role}" NOLOGIN`);
      await pool.query(
        `GRANT SELECT, UPDATE ON proposal_artifacts TO "${role}"`,
      );
      const restricted = new Pool({
        connectionString: process.env.DATABASE_URL,
        options: `-c role=${role}`,
      });
      try {
        await expect(
          backfillProposalArtifacts({
            pool: restricted,
            storage: fileArtifactStorage(target),
            apply: true,
            tenantId,
          }),
        ).rejects.toThrow(
          /apex_artifact_offloader.*never grant it to the application/,
        );
        expect((await load(gated.id)).contentBase64).toBe(gated.contentBase64);
        await expect(
          readFile(join(target, tenantId, gated.contentHash)),
        ).rejects.toThrow();
      } finally {
        await restricted.end();
        await pool.query(`DROP OWNED BY "${role}"`);
        await pool.query(`DROP ROLE IF EXISTS "${role}"`);
        await rm(target, { recursive: true, force: true });
      }
    });

    // Roles and privileges are per cluster/database; cleanup must never fail a run.
    async function dropRole(role: string) {
      try {
        await pool.query(`DROP OWNED BY "${role}"`);
        await pool.query(`DROP ROLE IF EXISTS "${role}"`);
      } catch {
        // ignored by design
      }
    }

    it("does not treat a role creator's implicit non-inheriting membership as offload authority, but honors a normal grant (PostgreSQL 16+)", async () => {
      const version = Number(
        (await pool.query("show server_version_num")).rows[0]
          .server_version_num,
      );
      if (version < 160000) return; // earlier servers have no implicit creator membership
      const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
      const creator = `apex_test_backfill_creator_${suffix}`,
        operator = `apex_test_backfill_operator_${suffix}`;
      const target = await mkdtemp(join(tmpdir(), "apex-backfill-creator-"));
      const gated = legacy(
        "pdf",
        Buffer.from("%PDF-1.7 creator membership gate"),
      );
      await db.insert(p.proposalArtifacts).values(gated);
      await pool.query(`CREATE ROLE "${creator}" NOLOGIN CREATEROLE`);
      await pool.query(`CREATE ROLE "${operator}" NOLOGIN`);
      for (const role of [creator, operator])
        await pool.query(
          `GRANT SELECT, UPDATE ON proposal_artifacts TO "${role}"`,
        );
      let creatorPool: Pool | undefined, operatorPool: Pool | undefined;
      try {
        // Premise: a CREATEROLE principal that creates a role is a MEMBER of it without USAGE.
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(`SET LOCAL ROLE "${creator}"`);
          await client.query("CREATE ROLE apex_test_backfill_probe NOLOGIN");
          await client.query("RESET ROLE");
          const probe = await client.query(
            "select pg_has_role($1, 'apex_test_backfill_probe', 'MEMBER') as member, pg_has_role($1, 'apex_test_backfill_probe', 'USAGE') as usage",
            [creator],
          );
          expect(probe.rows[0]).toEqual({ member: true, usage: false });
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
        // The state a migrating principal is left in for apex_artifact_offloader.
        await pool.query(
          `GRANT apex_artifact_offloader TO "${creator}" WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`,
        );
        creatorPool = new Pool({
          connectionString: process.env.DATABASE_URL,
          options: `-c role=${creator}`,
        });
        expect(
          (
            await creatorPool.query(
              "select pg_has_role(current_user, 'apex_artifact_offloader', 'MEMBER') as m",
            )
          ).rows[0].m,
        ).toBe(true);
        await expect(
          backfillProposalArtifacts({
            pool: creatorPool,
            storage: fileArtifactStorage(target),
            apply: true,
            tenantId,
          }),
        ).rejects.toThrow(/apex_artifact_offloader/);
        // The database refuses it too, independently of the application's pre-check.
        await expect(
          creatorPool.query(
            "update proposal_artifacts set content_base64 = null, storage_key = 'x', byte_size = 1 where id = $1",
            [gated.id],
          ),
        ).rejects.toThrow(/apex_artifact_offloader/);
        expect((await load(gated.id)).contentBase64).toBe(gated.contentBase64);

        // A normal GRANT (inherit on) to the operator that runs the backfill is accepted.
        await pool.query(`GRANT apex_artifact_offloader TO "${operator}"`);
        operatorPool = new Pool({
          connectionString: process.env.DATABASE_URL,
          options: `-c role=${operator}`,
        });
        const result = await backfillProposalArtifacts({
          pool: operatorPool,
          storage: fileArtifactStorage(target),
          apply: true,
          tenantId,
        });
        expect(result.failed).toEqual([]);
        expect((await load(gated.id)).contentBase64).toBeNull();
      } finally {
        await creatorPool?.end();
        await operatorPool?.end();
        await dropRole(creator);
        await dropRole(operator);
        await rm(target, { recursive: true, force: true });
      }
    });

    it("leaves rows readable from PostgreSQL when the storage backend is down", async () => {
      const pending = legacy(
        "html",
        Buffer.from("<p>storage outage check</p>"),
      );
      await db.insert(p.proposalArtifacts).values(pending);
      const down: ArtifactStorage = {
        put: async () => {
          throw new Error("outage");
        },
        get: async () => null,
        head: async () => null,
      };
      const result = await backfillProposalArtifacts({
        pool,
        storage: down,
        apply: true,
        tenantId,
      });
      expect(result.failed.map((f) => f.id)).toContain(pending.id);
      expect((await load(pending.id)).contentBase64).toBe(
        pending.contentBase64,
      );
    });
  },
);
