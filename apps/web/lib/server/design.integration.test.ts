import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import { getDatabase, closeDatabase, type Database } from "./db";
import { createDesign, appendDesignRevision, listDesigns } from "./design";
import type { Context } from "./operations";

describe.skipIf(!process.env.DATABASE_URL)("Design Studio PostgreSQL evidence", () => {
  let db: Database;
  const tenantId = crypto.randomUUID(), otherTenant = crypto.randomUUID();
  const managerId = crypto.randomUUID(), memberId = crypto.randomUUID(), opportunityId = crypto.randomUUID();
  const manager: Context = { tenantId, userId: managerId, role: "manager" };
  const member: Context = { tenantId, userId: memberId, role: "member" };
  beforeAll(async () => {
    db = await getDatabase();
    await db.insert(s.tenants).values([{ id: tenantId, name: "Design test" }, { id: otherTenant, name: "Other design test" }]);
    await db.insert(s.user).values([
      { id: managerId, name: "Design Manager", email: `${managerId}@example.test` },
      { id: memberId, name: "Design Member", email: `${memberId}@example.test` },
    ]);
    await db.insert(s.memberships).values([{ tenantId, userId: managerId, role: "manager" }, { tenantId, userId: memberId, role: "member" }]);
    await db.insert(s.leads).values({ id: opportunityId, tenantId, name: "Design opportunity", email: "design@example.test", division: "designer-pools", details: "User supplied request", source: "test" });
  });
  afterAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.delete(d.designRevisions).where(eq(d.designRevisions.tenantId, tenantId));
      await tx.delete(d.designs).where(eq(d.designs.tenantId, tenantId));
      await tx.delete(s.leads).where(eq(s.leads.tenantId, tenantId));
      await tx.delete(s.memberships).where(eq(s.memberships.tenantId, tenantId));
    });
    await db.delete(s.user).where(eq(s.user.id, managerId)); await db.delete(s.user).where(eq(s.user.id, memberId));
    await db.delete(s.tenants).where(eq(s.tenants.id, tenantId)); await db.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
    await closeDatabase();
  });
  it("requires existing same-tenant opportunity, appends immutable revisions, rejects stale writes and member access", async () => {
    await expect(createDesign(db, manager, { opportunityId: crypto.randomUUID(), title: "Pool", description: "Concept", sourceReference: "Customer sketch" })).rejects.toMatchObject({ status: 404 });
    await expect(createDesign(db, { ...manager, role: "member" }, { opportunityId, title: "Pool", description: "Concept", sourceReference: "Customer sketch" })).rejects.toMatchObject({ status: 403 });
    const created = await createDesign(db, manager, { opportunityId, title: "Pool concept", description: "A sourced concept", sourceReference: "Call 2026-11-11", measurements: { length: "32 ft" } });
    expect(created.revision).toBe(1); expect(created.measurementsVerified).toBe(false);
    const appended = await appendDesignRevision(db, manager, created.designId, { version: 1, title: "Pool concept 2", description: "Updated from supplied sketch", sourceReference: "Sketch received 2026-11-11" });
    expect(appended.revision).toBe(2); expect(appended.measurements).toBeNull();
    await expect(appendDesignRevision(db, manager, created.designId, { version: 1, title: "Conflicting", description: "Stale", sourceReference: "Call" })).rejects.toMatchObject({ status: 409 });
    expect((await listDesigns(db, manager)).filter((r) => r.designId === created.designId).map((r) => r.revision)).toEqual([2, 1]);
    await expect(db.update(d.designRevisions).set({ title: "Changed" }).where(eq(d.designRevisions.id, created.id))).rejects.toThrow();
    await expect(db.delete(d.designRevisions).where(eq(d.designRevisions.id, created.id))).rejects.toThrow();
  });
  it("preserves exact geometry through immutable revisions and isolates it from another tenant", async () => {
    const precisionPlan = { schemaVersion: 1 as const, unit: "ft" as const, length: 30, width: 15, profile: [{ length: 30, startDepth: 4, endDepth: 6 }] };
    const details = { opportunityId, title: "Dimensioned plan", description: "Explicit longitudinal slope", sourceReference: "Fictional dimension fixture", precisionPlan };
    const created = await createDesign(db, manager, details);
    expect(created.precisionPlan).toEqual(precisionPlan);
    const updatedPlan = { ...precisionPlan, width: 18 };
    await appendDesignRevision(db, manager, created.designId, { title: details.title, description: details.description, sourceReference: details.sourceReference, version: 1, precisionPlan: updatedPlan });
    const history = (await listDesigns(db, manager)).filter((r) => r.designId === created.designId);
    expect(history.map((r) => r.precisionPlan)).toEqual([updatedPlan, precisionPlan]);
    expect((await listDesigns(db, { ...manager, tenantId: otherTenant })).some((r) => r.designId === created.designId)).toBe(false);
    await expect(appendDesignRevision(db, { ...manager, tenantId: otherTenant }, created.designId, { version: 2, title: "Forged", description: "Forged", sourceReference: "Forged", precisionPlan })).rejects.toMatchObject({ status: 404 });
    await expect(createDesign(db, manager, { ...details, precisionPlan: { ...precisionPlan, width: 0 } })).rejects.toMatchObject({ status: 400 });
    await expect(db.update(d.designRevisions).set({ precisionPlan: updatedPlan }).where(eq(d.designRevisions.id, created.id))).rejects.toThrow();
    const { opportunityId: _, precisionPlan: __, ...withoutPlan } = details;
    const appended = await appendDesignRevision(db, manager, created.designId, { ...withoutPlan, version: 2 });
    expect(appended.precisionPlan).toBeNull();
  });

});
