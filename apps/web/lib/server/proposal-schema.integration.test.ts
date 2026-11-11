import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import { closeDatabase, getDatabase, type Database } from "./db";

describe.skipIf(!process.env.DATABASE_URL)("Proposal PostgreSQL evidence constraints", () => {
  let db: Database;
  const tenantId = crypto.randomUUID(), otherTenant = crypto.randomUUID();
  const actorId = crypto.randomUUID(), customerId = crypto.randomUUID(), anotherCustomerId = crypto.randomUUID();
  const opportunityId = crypto.randomUUID(), proposalId = crypto.randomUUID(), versionId = crypto.randomUUID();
  const hash = "1".repeat(64);
  beforeAll(async () => {
    db = await getDatabase();
    await db.insert(s.tenants).values([{ id: tenantId, name: "Proposal evidence fixture" }, { id: otherTenant, name: "Other proposal evidence fixture" }]);
    await db.insert(s.user).values({ id: actorId, name: "Proposal manager fixture", email: `${actorId}@example.test` });
    await db.insert(s.memberships).values({ tenantId, userId: actorId, role: "manager" });
    await db.insert(s.customers).values([{ id: customerId, tenantId, name: "First customer fixture" }, { id: anotherCustomerId, tenantId, name: "Second customer fixture" }]);
    await db.insert(s.leads).values({ id: opportunityId, tenantId, customerId, name: "Proposal opportunity fixture", email: "proposal@example.test", division: "designer-pools", details: "Fictional schema-only evidence fixture", source: "test" });
    await db.insert(p.proposals).values({ id: proposalId, tenantId, opportunityId, customerId, createdBy: actorId });
    await db.insert(p.proposalVersions).values({ id: versionId, tenantId, proposalId, version: 1, snapshot: { source: "original" }, customerDocument: { title: "Customer-safe fixture" }, contentHash: hash, readiness: "preliminary", createdBy: actorId });
    await db.update(p.proposals).set({ currentVersion: 1, lockVersion: 2 }).where(eq(p.proposals.id, proposalId));
  });
  afterAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.delete(p.proposalEvents).where(eq(p.proposalEvents.tenantId, tenantId));
      await tx.delete(p.proposalGenerationRequests).where(eq(p.proposalGenerationRequests.tenantId, tenantId));
      await tx.delete(p.proposalArtifacts).where(eq(p.proposalArtifacts.tenantId, tenantId));
      await tx.delete(p.proposalShareGrants).where(eq(p.proposalShareGrants.tenantId, tenantId));
      await tx.delete(p.proposalVersions).where(eq(p.proposalVersions.tenantId, tenantId));
      await tx.delete(p.proposals).where(eq(p.proposals.tenantId, tenantId));
      await tx.delete(s.leads).where(eq(s.leads.tenantId, tenantId));
      await tx.delete(s.customers).where(eq(s.customers.tenantId, tenantId));
      await tx.delete(s.memberships).where(eq(s.memberships.tenantId, tenantId));
      await tx.delete(s.user).where(eq(s.user.id, actorId));
      await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      await tx.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
    });
    await closeDatabase();
  });
  it("retains immutable snapshots and prevents evidence UPDATE, DELETE and TRUNCATE", async () => {
    await expect(db.update(p.proposalVersions).set({ snapshot: { source: "replacement" } }).where(eq(p.proposalVersions.id, versionId))).rejects.toThrow();
    await expect(db.delete(p.proposalVersions).where(eq(p.proposalVersions.id, versionId))).rejects.toThrow();
    await expect(db.execute(sql`truncate proposal_versions cascade`)).rejects.toThrow();
    const [retained] = await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.id, versionId));
    expect(retained.snapshot).toEqual({ source: "original" });
  });
  it("enforces tenant and exact-customer foreign keys on versions and sharing", async () => {
    await expect(db.insert(p.proposalVersions).values({ id: crypto.randomUUID(), tenantId: otherTenant, proposalId, version: 1, snapshot: {}, customerDocument: {}, contentHash: hash, readiness: "preliminary", createdBy: actorId })).rejects.toThrow();
    const grant = { id: crypto.randomUUID(), tenantId, proposalId, versionId, customerId, tokenHash: "2".repeat(64), expiresAt: new Date(Date.now() + 60_000), createdBy: actorId };
    await expect(db.insert(p.proposalShareGrants).values({ ...grant, customerId: anotherCustomerId })).rejects.toThrow();
    await expect(db.insert(p.proposalShareGrants).values({ ...grant, tenantId: otherTenant })).rejects.toThrow();
    await expect(db.insert(p.proposalShareGrants).values({ ...grant, versionId: crypto.randomUUID() })).rejects.toThrow();
    await expect(db.insert(p.proposals).values({ id: crypto.randomUUID(), tenantId: otherTenant, opportunityId, createdBy: actorId })).rejects.toThrow();
  });
  it("advances version pointers only with a retained new draft and sequential lock", async () => {
    await expect(db.update(p.proposals).set({ currentVersion: 2, lockVersion: 3 }).where(eq(p.proposals.id, proposalId))).rejects.toThrow();
    await expect(db.update(p.proposals).set({ customerId: anotherCustomerId, lockVersion: 3 }).where(eq(p.proposals.id, proposalId))).rejects.toThrow();
    await expect(db.update(p.proposals).set({ status: "internal-review" }).where(eq(p.proposals.id, proposalId))).rejects.toThrow();
    const secondId = crypto.randomUUID();
    await db.insert(p.proposalVersions).values({ id: secondId, tenantId, proposalId, version: 2, snapshot: { source: "new revision" }, customerDocument: {}, contentHash: hash, readiness: "preliminary", createdBy: actorId });
    await expect(db.update(p.proposals).set({ currentVersion: 2, status: "approved", lockVersion: 3 }).where(eq(p.proposals.id, proposalId))).rejects.toThrow();
    await db.update(p.proposals).set({ currentVersion: 2, status: "draft", lockVersion: 3 }).where(eq(p.proposals.id, proposalId));
    const [retained] = await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.id, versionId));
    expect(retained.snapshot).toEqual({ source: "original" });
  });
  it("pins idempotency receipts and append-only audit to the exact immutable version", async () => {
    const key = crypto.randomUUID();
    const receipt = { id: crypto.randomUUID(), tenantId, idempotencyKey: key, requestHash: hash, proposalId, versionId, createdBy: actorId };
    await db.insert(p.proposalGenerationRequests).values(receipt);
    await expect(db.insert(p.proposalGenerationRequests).values({ ...receipt, id: crypto.randomUUID() })).rejects.toThrow();
    await expect(db.update(p.proposalGenerationRequests).set({ requestHash: "3".repeat(64) }).where(eq(p.proposalGenerationRequests.id, receipt.id))).rejects.toThrow();
    const event = { id: crypto.randomUUID(), tenantId, proposalId, versionId, actorId, eventType: "generated", payload: { contentHash: hash }, idempotencyKey: key, requestHash: hash };
    await db.insert(p.proposalEvents).values(event);
    await expect(db.insert(p.proposalEvents).values({ ...event, id: crypto.randomUUID() })).rejects.toThrow();
    await expect(db.update(p.proposalEvents).set({ payload: {} }).where(eq(p.proposalEvents.id, event.id))).rejects.toThrow();
    await expect(db.delete(p.proposalEvents).where(eq(p.proposalEvents.id, event.id))).rejects.toThrow();
  });
  it("keeps artifacts immutable and share grants expiring, exact-version and only revocable", async () => {
    const grant = { id: crypto.randomUUID(), tenantId, proposalId, versionId, customerId, tokenHash: "4".repeat(64), expiresAt: new Date(Date.now() + 60_000), createdBy: actorId };
    await expect(db.insert(p.proposalShareGrants).values({ ...grant, expiresAt: new Date(Date.now() - 60_000) })).rejects.toThrow();
    await db.insert(p.proposalShareGrants).values(grant);
    await expect(db.update(p.proposalShareGrants).set({ expiresAt: new Date(Date.now() + 120_000) }).where(eq(p.proposalShareGrants.id, grant.id))).rejects.toThrow();
    await db.update(p.proposalShareGrants).set({ revokedAt: new Date() }).where(eq(p.proposalShareGrants.id, grant.id));
    await expect(db.update(p.proposalShareGrants).set({ revokedAt: null }).where(eq(p.proposalShareGrants.id, grant.id))).rejects.toThrow();
    const artifact = { id: crypto.randomUUID(), tenantId, proposalId, versionId, kind: "pdf", contentHash: hash, contentBase64: "JVBERi0=", mimeType: "application/pdf", rendererVersion: "fixture-v1", metadata: { runtime: "schema-test" }, createdBy: actorId };
    await db.insert(p.proposalArtifacts).values(artifact);
    await expect(db.update(p.proposalArtifacts).set({ contentBase64: "b3RoZXI=" }).where(eq(p.proposalArtifacts.id, artifact.id))).rejects.toThrow();
    await expect(db.delete(p.proposalArtifacts).where(eq(p.proposalArtifacts.id, artifact.id))).rejects.toThrow();
    await expect(db.insert(p.proposalArtifacts).values({ ...artifact, id: crypto.randomUUID(), contentBase64: "not base64" })).rejects.toThrow();
  });
});
