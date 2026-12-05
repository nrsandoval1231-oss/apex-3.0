import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import { closeDatabase, getDatabase, type Database } from "./db";

/** Globally unique (e.g. share-token) hashes must differ per run so the suite can be re-run against the same database. */
const randomHash = () =>
  createHash("sha256").update(crypto.randomUUID()).digest("hex");
/** Messages of a rejected statement, including drizzle's wrapped driver error, or null when it succeeded. */
async function rejection(query: PromiseLike<unknown>) {
  try {
    await query;
  } catch (error) {
    let text = "";
    for (
      let e: unknown = error;
      e instanceof Error;
      e = (e as { cause?: unknown }).cause
    )
      text += `${e.message}\n`;
    return text;
  }
  return null;
}
/** The evidence trigger (not a CHECK/FK) rejected it, and it was not the role gate. */
async function guardRejects(query: PromiseLike<unknown>, label: string) {
  const text = await rejection(query);
  expect(text, `${label}: should be rejected`).not.toBeNull();
  expect(text, label).toMatch(/immutable evidence/);
  expect(text, label).not.toMatch(/apex_artifact_offloader/);
}

describe.skipIf(!process.env.DATABASE_URL)(
  "Proposal PostgreSQL evidence constraints",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const actorId = crypto.randomUUID(),
      customerId = crypto.randomUUID(),
      anotherCustomerId = crypto.randomUUID();
    const opportunityId = crypto.randomUUID(),
      proposalId = crypto.randomUUID(),
      versionId = crypto.randomUUID();
    const hash = "1".repeat(64);
    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Proposal evidence fixture" },
        { id: otherTenant, name: "Other proposal evidence fixture" },
      ]);
      await db.insert(s.user).values({
        id: actorId,
        name: "Proposal manager fixture",
        email: `${actorId}@example.test`,
      });
      await db
        .insert(s.memberships)
        .values({ tenantId, userId: actorId, role: "manager" });
      await db.insert(s.customers).values([
        { id: customerId, tenantId, name: "First customer fixture" },
        { id: anotherCustomerId, tenantId, name: "Second customer fixture" },
      ]);
      await db.insert(s.leads).values({
        id: opportunityId,
        tenantId,
        customerId,
        name: "Proposal opportunity fixture",
        email: "proposal@example.test",
        division: "designer-pools",
        details: "Fictional schema-only evidence fixture",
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
        snapshot: { source: "original" },
        customerDocument: { title: "Customer-safe fixture" },
        contentHash: hash,
        readiness: "preliminary",
        createdBy: actorId,
      });
      await db
        .update(p.proposals)
        .set({ currentVersion: 1, lockVersion: 2 })
        .where(eq(p.proposals.id, proposalId));
    });
    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx
          .delete(p.proposalEvents)
          .where(eq(p.proposalEvents.tenantId, tenantId));
        await tx
          .delete(p.proposalGenerationRequests)
          .where(eq(p.proposalGenerationRequests.tenantId, tenantId));
        await tx
          .delete(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.tenantId, tenantId));
        await tx
          .delete(p.proposalShareGrants)
          .where(eq(p.proposalShareGrants.tenantId, tenantId));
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
        await tx.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
      });
      await closeDatabase();
    });
    it("retains immutable snapshots and prevents evidence UPDATE, DELETE and TRUNCATE", async () => {
      await expect(
        db
          .update(p.proposalVersions)
          .set({ snapshot: { source: "replacement" } })
          .where(eq(p.proposalVersions.id, versionId)),
      ).rejects.toThrow();
      await expect(
        db
          .delete(p.proposalVersions)
          .where(eq(p.proposalVersions.id, versionId)),
      ).rejects.toThrow();
      await guardRejects(
        db.execute(sql`truncate proposal_versions cascade`),
        "truncate",
      );
      const [retained] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, versionId));
      expect(retained.snapshot).toEqual({ source: "original" });
    });
    it("enforces tenant and exact-customer foreign keys on versions and sharing", async () => {
      await expect(
        db.insert(p.proposalVersions).values({
          id: crypto.randomUUID(),
          tenantId: otherTenant,
          proposalId,
          version: 1,
          snapshot: {},
          customerDocument: {},
          contentHash: hash,
          readiness: "preliminary",
          createdBy: actorId,
        }),
      ).rejects.toThrow();
      const grant = {
        id: crypto.randomUUID(),
        tenantId,
        proposalId,
        versionId,
        customerId,
        tokenHash: randomHash(),
        expiresAt: new Date(Date.now() + 60_000),
        createdBy: actorId,
      };
      await expect(
        db
          .insert(p.proposalShareGrants)
          .values({ ...grant, customerId: anotherCustomerId }),
      ).rejects.toThrow();
      await expect(
        db
          .insert(p.proposalShareGrants)
          .values({ ...grant, tenantId: otherTenant }),
      ).rejects.toThrow();
      await expect(
        db
          .insert(p.proposalShareGrants)
          .values({ ...grant, versionId: crypto.randomUUID() }),
      ).rejects.toThrow();
      await expect(
        db.insert(p.proposals).values({
          id: crypto.randomUUID(),
          tenantId: otherTenant,
          opportunityId,
          createdBy: actorId,
        }),
      ).rejects.toThrow();
    });
    it("advances version pointers only with a retained new draft and sequential lock", async () => {
      await expect(
        db
          .update(p.proposals)
          .set({ currentVersion: 2, lockVersion: 3 })
          .where(eq(p.proposals.id, proposalId)),
      ).rejects.toThrow();
      await expect(
        db
          .update(p.proposals)
          .set({ customerId: anotherCustomerId, lockVersion: 3 })
          .where(eq(p.proposals.id, proposalId)),
      ).rejects.toThrow();
      await expect(
        db
          .update(p.proposals)
          .set({ status: "internal-review" })
          .where(eq(p.proposals.id, proposalId)),
      ).rejects.toThrow();
      const secondId = crypto.randomUUID();
      await db.insert(p.proposalVersions).values({
        id: secondId,
        tenantId,
        proposalId,
        version: 2,
        snapshot: { source: "new revision" },
        customerDocument: {},
        contentHash: hash,
        readiness: "preliminary",
        createdBy: actorId,
      });
      await expect(
        db
          .update(p.proposals)
          .set({ currentVersion: 2, status: "approved", lockVersion: 3 })
          .where(eq(p.proposals.id, proposalId)),
      ).rejects.toThrow();
      await db
        .update(p.proposals)
        .set({ currentVersion: 2, status: "draft", lockVersion: 3 })
        .where(eq(p.proposals.id, proposalId));
      const [retained] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, versionId));
      expect(retained.snapshot).toEqual({ source: "original" });
    });
    it("permits only workflow status transitions on the same version, and regeneration back to draft", async () => {
      const id = crypto.randomUUID();
      await db.insert(p.proposals).values({
        id,
        tenantId,
        opportunityId,
        customerId,
        createdBy: actorId,
      });
      const version = (n: number) =>
        db.insert(p.proposalVersions).values({
          id: crypto.randomUUID(),
          tenantId,
          proposalId: id,
          version: n,
          snapshot: {},
          customerDocument: {},
          contentHash: hash,
          readiness: "preliminary",
          createdBy: actorId,
        });
      let lock = 1;
      const update = (values: { status?: string; currentVersion?: number }) =>
        db
          .update(p.proposals)
          .set({ ...values, lockVersion: lock + 1 })
          .where(eq(p.proposals.id, id));
      const step = async (status: string) => {
        await update({ status });
        lock += 1;
      };
      const illegal = async (status: string) =>
        expect(await rejection(update({ status })), status).toMatch(
          /Illegal proposal status transition/,
        );
      await version(1);
      await update({ currentVersion: 1 });
      lock += 1;
      for (const status of [
        "approved",
        "shared",
        "customer-review",
        "accepted",
        "expired",
      ])
        await illegal(status);
      await step("internal-review");
      await step("draft");
      await step("internal-review");
      await illegal("shared");
      await step("approved");
      for (const status of ["draft", "internal-review", "accepted"])
        await illegal(status);
      await step("shared");
      await illegal("approved");
      await step("customer-review");
      await step("customer-review"); // lock-only update keeps the status
      for (const status of ["shared", "approved", "draft"])
        await illegal(status);
      await step("accepted");
      for (const status of [
        "declined",
        "customer-review",
        "shared",
        "expired",
        "draft",
      ])
        await illegal(status);
      // Regeneration of a new draft version is still the way forward from a terminal response.
      await version(2);
      await update({ currentVersion: 2, status: "draft" });
      lock += 1;
      await step("internal-review");
      await step("approved");
      await step("expired");
      for (const status of ["approved", "shared", "customer-review", "draft"])
        await illegal(status);
      const [row] = await db
        .select()
        .from(p.proposals)
        .where(eq(p.proposals.id, id));
      expect(row).toMatchObject({
        status: "expired",
        currentVersion: 2,
        lockVersion: lock,
      });
    });
    it("pins idempotency receipts and append-only audit to the exact immutable version", async () => {
      const key = crypto.randomUUID();
      const receipt = {
        id: crypto.randomUUID(),
        tenantId,
        idempotencyKey: key,
        requestHash: hash,
        proposalId,
        versionId,
        createdBy: actorId,
      };
      await db.insert(p.proposalGenerationRequests).values(receipt);
      await expect(
        db
          .insert(p.proposalGenerationRequests)
          .values({ ...receipt, id: crypto.randomUUID() }),
      ).rejects.toThrow();
      await expect(
        db
          .update(p.proposalGenerationRequests)
          .set({ requestHash: "3".repeat(64) })
          .where(eq(p.proposalGenerationRequests.id, receipt.id)),
      ).rejects.toThrow();
      const event = {
        id: crypto.randomUUID(),
        tenantId,
        proposalId,
        versionId,
        actorId,
        eventType: "generated",
        payload: { contentHash: hash },
        idempotencyKey: key,
        requestHash: hash,
      };
      await db.insert(p.proposalEvents).values(event);
      await expect(
        db
          .insert(p.proposalEvents)
          .values({ ...event, id: crypto.randomUUID() }),
      ).rejects.toThrow();
      await expect(
        db
          .update(p.proposalEvents)
          .set({ payload: {} })
          .where(eq(p.proposalEvents.id, event.id)),
      ).rejects.toThrow();
      await expect(
        db.delete(p.proposalEvents).where(eq(p.proposalEvents.id, event.id)),
      ).rejects.toThrow();
    });
    it("keeps artifacts immutable and share grants expiring, exact-version and only revocable", async () => {
      const grant = {
        id: crypto.randomUUID(),
        tenantId,
        proposalId,
        versionId,
        customerId,
        tokenHash: randomHash(),
        expiresAt: new Date(Date.now() + 60_000),
        createdBy: actorId,
      };
      await expect(
        db
          .insert(p.proposalShareGrants)
          .values({ ...grant, expiresAt: new Date(Date.now() - 60_000) }),
      ).rejects.toThrow();
      await db.insert(p.proposalShareGrants).values(grant);
      await expect(
        db
          .update(p.proposalShareGrants)
          .set({ expiresAt: new Date(Date.now() + 120_000) })
          .where(eq(p.proposalShareGrants.id, grant.id)),
      ).rejects.toThrow();
      await db
        .update(p.proposalShareGrants)
        .set({
          revokedAt: sql`greatest(now(), ${p.proposalShareGrants.createdAt})`,
        })
        .where(eq(p.proposalShareGrants.id, grant.id));
      await expect(
        db
          .update(p.proposalShareGrants)
          .set({ revokedAt: null })
          .where(eq(p.proposalShareGrants.id, grant.id)),
      ).rejects.toThrow();
      const artifact = {
        id: crypto.randomUUID(),
        tenantId,
        proposalId,
        versionId,
        kind: "pdf",
        contentHash: hash,
        contentBase64: "JVBERi0=",
        mimeType: "application/pdf",
        rendererVersion: "fixture-v1",
        metadata: { runtime: "schema-test" },
        createdBy: actorId,
      };
      await db.insert(p.proposalArtifacts).values(artifact);
      await guardRejects(
        db
          .update(p.proposalArtifacts)
          .set({ contentBase64: "b3RoZXI=" })
          .where(eq(p.proposalArtifacts.id, artifact.id)),
        "edit base64",
      );
      await guardRejects(
        db
          .delete(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, artifact.id)),
        "delete",
      );
      await expect(
        db.insert(p.proposalArtifacts).values({
          ...artifact,
          id: crypto.randomUUID(),
          contentBase64: "not base64",
        }),
      ).rejects.toThrow();
      for (const change of [
        { metadata: { runtime: "edited" } },
        { mimeType: "text/html" },
        { createdBy: crypto.randomUUID() },
        { byteSize: 8 },
        { storageKey: `proposal-artifacts/${tenantId}/${hash}` },
        { contentHash: "2".repeat(64) },
      ])
        await guardRejects(
          db
            .update(p.proposalArtifacts)
            .set(change)
            .where(eq(p.proposalArtifacts.id, artifact.id)),
          JSON.stringify(change),
        );
      const [retained] = await db
        .select()
        .from(p.proposalArtifacts)
        .where(eq(p.proposalArtifacts.id, artifact.id));
      expect(retained).toMatchObject({
        contentBase64: "JVBERi0=",
        storageKey: null,
        byteSize: null,
        contentHash: hash,
      });
    });
    describe("object-storage offload of artifact bytes", () => {
      const sha = (bytes: Buffer) =>
        createHash("sha256").update(bytes).digest("hex");
      const keyFor = (hex: string, tenant = tenantId) =>
        `proposal-artifacts/${tenant}/${hex}`;
      const base = (renderer: string) => ({
        id: crypto.randomUUID(),
        tenantId,
        proposalId,
        versionId,
        kind: "html",
        mimeType: "text/html",
        rendererVersion: renderer,
        metadata: { runtime: "offload-test" },
        createdBy: actorId,
      });
      const legacy = (renderer: string, text: string) => {
        const bytes = Buffer.from(text);
        return {
          ...base(renderer),
          contentHash: sha(bytes),
          contentBase64: bytes.toString("base64"),
          size: bytes.length,
        };
      };
      const offload = (id: string, key: string, size: number) =>
        db
          .update(p.proposalArtifacts)
          .set({ contentBase64: null, storageKey: key, byteSize: size })
          .where(eq(p.proposalArtifacts.id, id));

      it("offloads a legacy row only when the bytes provably match the immutable hash", async () => {
        const row = legacy("offload-ok", "<p>Legacy retained artifact</p>");
        const { size, ...values } = row;
        await db.insert(p.proposalArtifacts).values(values);
        const [before] = await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, row.id));
        await offload(row.id, keyFor(row.contentHash), size);
        const [after] = await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, row.id));
        expect(after).toMatchObject({
          ...before,
          contentBase64: null,
          storageKey: keyFor(row.contentHash),
          byteSize: size,
        });
      });
      it("rejects an offload with the wrong key, size, tenant or any other changed column (guard message, not a CHECK)", async () => {
        const row = legacy(
          "offload-bad-fields",
          "<p>Another legacy artifact</p>",
        );
        const { size, ...values } = row;
        await db.insert(p.proposalArtifacts).values(values);
        const good = {
          contentBase64: null,
          storageKey: keyFor(row.contentHash),
          byteSize: size,
        };
        // Each attempt differs from the valid offload by exactly one condition. The guard is a BEFORE
        // trigger, so its "immutable evidence" message (never a CHECK/FK message) proves it fired.
        const attempts: Array<[string, Record<string, unknown>]> = [
          [
            "key for other content",
            { ...good, storageKey: keyFor("a".repeat(64)) },
          ],
          [
            "other tenant's key",
            { ...good, storageKey: keyFor(row.contentHash, otherTenant) },
          ],
          ["size too large", { ...good, byteSize: size + 1 }],
          ["size too small", { ...good, byteSize: size - 1 }],
          ["metadata", { ...good, metadata: { runtime: "rewritten" } }],
          ["created_at", { ...good, createdAt: new Date(0) }],
          ["created_by", { ...good, createdBy: crypto.randomUUID() }],
          ["renderer_version", { ...good, rendererVersion: "offload-renamed" }],
          [
            "kind and mime together with the correct key",
            { ...good, mimeType: "application/pdf", kind: "pdf" },
          ],
          ["kind only", { ...good, kind: "pdf" }],
          ["content_hash", { ...good, contentHash: "9".repeat(64) }],
          ["version_id", { ...good, versionId: crypto.randomUUID() }],
          ["proposal_id", { ...good, proposalId: crypto.randomUUID() }],
          ["tenant_id", { ...good, tenantId: otherTenant }],
          ["id", { ...good, id: crypto.randomUUID() }],
          [
            "clearing every location",
            { contentBase64: null, storageKey: null, byteSize: null },
          ],
          [
            "keeping base64 while adding a key",
            { storageKey: keyFor(row.contentHash), byteSize: size },
          ],
        ];
        for (const [label, attempt] of attempts)
          await guardRejects(
            db
              .update(p.proposalArtifacts)
              .set(attempt)
              .where(eq(p.proposalArtifacts.id, row.id)),
            label,
          );
        const [kept] = await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, row.id));
        expect(kept).toMatchObject({
          contentBase64: values.contentBase64,
          storageKey: null,
          byteSize: null,
        });
      });
      it("refuses to offload a row whose stored bytes do not hash to its content hash", async () => {
        const bad = {
          ...base("offload-hash-mismatch"),
          contentHash: "5".repeat(64),
          contentBase64: Buffer.from("not the hashed bytes").toString("base64"),
        };
        await db.insert(p.proposalArtifacts).values(bad);
        await guardRejects(
          offload(
            bad.id,
            keyFor(bad.contentHash),
            Buffer.from("not the hashed bytes").length,
          ),
          "hash mismatch",
        );
        const [kept] = await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, bad.id));
        expect(kept.contentBase64).toBe(bad.contentBase64);
      });
      it("keeps an offloaded row immutable: no re-offload, no edit, no return to base64, no delete or truncate", async () => {
        const row = legacy("offload-final", "<p>Final offloaded artifact</p>");
        const { size, ...values } = row;
        await db.insert(p.proposalArtifacts).values(values);
        await offload(row.id, keyFor(row.contentHash), size);
        const where = eq(p.proposalArtifacts.id, row.id);
        await guardRejects(
          offload(row.id, keyFor(row.contentHash), size),
          "re-offload",
        );
        await guardRejects(
          db
            .update(p.proposalArtifacts)
            .set({ byteSize: size + 1 })
            .where(where),
          "resize",
        );
        await guardRejects(
          db
            .update(p.proposalArtifacts)
            .set({ metadata: { runtime: "edited" } })
            .where(where),
          "metadata",
        );
        await guardRejects(
          db
            .update(p.proposalArtifacts)
            .set({ storageKey: keyFor("b".repeat(64)) })
            .where(where),
          "rekey",
        );
        await guardRejects(
          db
            .update(p.proposalArtifacts)
            .set({
              contentBase64: values.contentBase64,
              storageKey: null,
              byteSize: null,
            })
            .where(where),
          "un-offload",
        );
        await guardRejects(
          db.delete(p.proposalArtifacts).where(where),
          "delete",
        );
        await guardRejects(
          db.execute(sql`truncate proposal_artifacts cascade`),
          "truncate",
        );
        const [kept] = await db.select().from(p.proposalArtifacts).where(where);
        expect(kept).toMatchObject({
          contentBase64: null,
          storageKey: keyFor(row.contentHash),
          byteSize: size,
        });
      });
      it("requires exactly one storage location, a tenant-scoped content-addressed key and a bounded size", async () => {
        const hex = "c".repeat(64);
        const stored = {
          ...base("storage-only"),
          contentHash: hex,
          contentBase64: null,
          storageKey: keyFor(hex),
          byteSize: 1234,
        };
        const invalid: Array<[string, Record<string, unknown>]> = [
          ["no location", { storageKey: null, byteSize: null }],
          ["both locations", { contentBase64: "JVBERi0=" }],
          ["key without size", { byteSize: null }],
          ["size without key", { storageKey: null }],
          [
            "base64 with size only",
            { storageKey: null, contentBase64: "JVBERi0=" },
          ],
          ["another tenant's key", { storageKey: keyFor(hex, otherTenant) }],
          ["key for other content", { storageKey: keyFor("d".repeat(64)) }],
          [
            "traversal key",
            { storageKey: `proposal-artifacts/${tenantId}/../${hex}` },
          ],
          ["zero size", { byteSize: 0 }],
          ["oversized", { byteSize: 6291457 }],
        ];
        for (const [label, value] of invalid)
          await expect(
            db.insert(p.proposalArtifacts).values({
              ...stored,
              ...value,
              id: crypto.randomUUID(),
              rendererVersion: `storage-only-${label}`,
            }),
            label,
          ).rejects.toThrow();
        await db.insert(p.proposalArtifacts).values(stored);
        const [row] = await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.id, stored.id));
        expect(row).toMatchObject({
          contentBase64: null,
          storageKey: keyFor(hex),
          byteSize: 1234,
        });
      });
      it("only lets members of apex_artifact_offloader offload; any other role is refused", async () => {
        const role = `apex_test_offload_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
        // Roles are cluster-wide: remove leftovers from an aborted earlier run so reruns stay clean.
        const dropRole = async (name: string) => {
          await db.execute(sql.raw(`DROP OWNED BY "${name}"`));
          await db.execute(sql.raw(`DROP ROLE IF EXISTS "${name}"`));
        };
        const stale = await db.execute(
          sql`select rolname from pg_roles where rolname like 'apex\_test\_offload\_%'`,
        );
        for (const { rolname } of stale.rows as Array<{ rolname: string }>)
          await dropRole(rolname);
        const row = legacy(
          "offload-role-gate",
          "<p>Role gated legacy artifact</p>",
        );
        const { size, ...values } = row;
        await db.insert(p.proposalArtifacts).values(values);
        const asRole = <T>(
          run: (
            tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
          ) => Promise<T>,
        ) =>
          db.transaction(async (tx) => {
            await tx.execute(sql.raw(`SET LOCAL ROLE "${role}"`));
            return run(tx);
          });
        const attempt = () =>
          asRole((tx) =>
            tx
              .update(p.proposalArtifacts)
              .set({
                contentBase64: null,
                storageKey: keyFor(row.contentHash),
                byteSize: size,
              })
              .where(eq(p.proposalArtifacts.id, row.id)),
          );
        try {
          await db.execute(sql.raw(`CREATE ROLE "${role}" NOLOGIN`));
          await db.execute(
            sql.raw(`GRANT SELECT, UPDATE ON proposal_artifacts TO "${role}"`),
          );
          const refused = await rejection(attempt());
          expect(refused).toMatch(/immutable evidence/);
          expect(refused).toMatch(/apex_artifact_offloader/);
          expect(
            (
              await db
                .select()
                .from(p.proposalArtifacts)
                .where(eq(p.proposalArtifacts.id, row.id))
            )[0].contentBase64,
          ).toBe(values.contentBase64);
          // Membership alone is not enough to bypass the evidence checks...
          await db.execute(
            sql.raw(`GRANT apex_artifact_offloader TO "${role}"`),
          );
          const invalid = await rejection(
            asRole((tx) =>
              tx
                .update(p.proposalArtifacts)
                .set({
                  contentBase64: null,
                  storageKey: keyFor(row.contentHash),
                  byteSize: size + 1,
                })
                .where(eq(p.proposalArtifacts.id, row.id)),
            ),
          );
          expect(invalid).toMatch(/immutable evidence/);
          expect(invalid).not.toMatch(/apex_artifact_offloader/);
          // ...but the valid offload now succeeds.
          await attempt();
          expect(
            (
              await db
                .select()
                .from(p.proposalArtifacts)
                .where(eq(p.proposalArtifacts.id, row.id))
            )[0],
          ).toMatchObject({
            contentBase64: null,
            storageKey: keyFor(row.contentHash),
            byteSize: size,
          });
        } finally {
          await dropRole(role);
        }
      });
    });
  },
);
