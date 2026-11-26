import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import { getDatabase, closeDatabase, type Database } from "./db";
import { createDesign, appendDesignRevision, listDesigns } from "./design";
import { serializeJob } from "../../../../packages/designer-engine/src/jobFile";
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import type { Context } from "./operations";

describe.skipIf(!process.env.DATABASE_URL)(
  "Design Studio PostgreSQL evidence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      opportunityId = crypto.randomUUID(),
      otherOpportunityId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Design test" },
        { id: otherTenant, name: "Other design test" },
      ]);
      await db.insert(s.user).values([
        {
          id: managerId,
          name: "Design Manager",
          email: `${managerId}@example.test`,
        },
        {
          id: memberId,
          name: "Design Member",
          email: `${memberId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: memberId, role: "member" },
      ]);
      await db.insert(s.leads).values({
        id: opportunityId,
        tenantId,
        name: "Design opportunity",
        email: "design@example.test",
        division: "designer-pools",
        details: "User supplied request",
        source: "test",
      });
      await db.insert(s.leads).values({
        id: otherOpportunityId,
        tenantId: otherTenant,
        name: "Other design opportunity",
        email: "other-design@example.test",
        division: "designer-pools",
        details: "User supplied request",
        source: "test",
      });
    });
    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx
          .delete(d.designRevisions)
          .where(eq(d.designRevisions.tenantId, tenantId));
        await tx.delete(d.designs).where(eq(d.designs.tenantId, tenantId));
        await tx
          .delete(s.leads)
          .where(inArray(s.leads.tenantId, [tenantId, otherTenant]));
        await tx
          .delete(s.memberships)
          .where(eq(s.memberships.tenantId, tenantId));
      });
      await db.delete(s.user).where(eq(s.user.id, managerId));
      await db.delete(s.user).where(eq(s.user.id, memberId));
      await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      await db.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
      await closeDatabase();
    });
    it("requires existing same-tenant opportunity, appends immutable revisions, rejects stale writes and member access", async () => {
      await expect(
        createDesign(db, manager, {
          opportunityId: crypto.randomUUID(),
          title: "Pool",
          description: "Concept",
          sourceReference: "Customer sketch",
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        createDesign(
          db,
          { ...manager, role: "member" },
          {
            opportunityId,
            title: "Pool",
            description: "Concept",
            sourceReference: "Customer sketch",
          },
        ),
      ).rejects.toMatchObject({ status: 403 });
      const requestId = crypto.randomUUID();
      const createPayload = {
        requestId,
        opportunityId,
        title: "Pool concept",
        description: "A sourced concept",
        sourceReference: "Call 2026-11-11",
        measurements: { length: "32 ft" },
      };
      const [created, retried] = await Promise.all([
        createDesign(db, manager, createPayload),
        createDesign(db, manager, createPayload),
      ]);
      expect(retried.id).toBe(created.id);
      expect(retried.designId).toBe(created.designId);
      expect(
        (await listDesigns(db, manager)).filter(
          (r) => r.designId === created.designId,
        ),
      ).toHaveLength(1);
      await expect(
        createDesign(db, manager, {
          ...createPayload,
          title: "Changed payload",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        createDesign(
          db,
          { ...manager, tenantId: otherTenant },
          { ...createPayload, opportunityId: otherOpportunityId },
        ),
      ).rejects.toMatchObject({
        status: 409,
        message:
          "This design request conflicts with an existing save. Use a new request identifier.",
      });
      expect(created.revision).toBe(1);
      expect(created.measurementsVerified).toBe(false);
      expect(created.geometryEnvelope).toBeNull();
      await expect(
        createDesign(db, manager, {
          opportunityId,
          title: "Bad geometry",
          description: "Malformed",
          sourceReference: "Test",
          geometryEnvelope: {
            schemaVersion: 1,
            engineVersion: DESIGNER_ENGINE_VERSION,
            quantityModelVersion: QUANTITY_MODEL_VERSION,
            jobFile: "{}",
          },
        }),
      ).rejects.toMatchObject({ status: 400 });
      const withGeometry = await createDesign(db, manager, {
        opportunityId,
        title: "Dimensional model",
        description: "Engine validated",
        sourceReference: "Designer model",
        geometryEnvelope: {
          schemaVersion: 1,
          engineVersion: DESIGNER_ENGINE_VERSION,
          quantityModelVersion: QUANTITY_MODEL_VERSION,
          jobFile: serializeJob(STANDARD_MODEL),
        },
      });
      expect(withGeometry.geometryEnvelope?.jobFile).toBe(
        serializeJob(STANDARD_MODEL),
      );
      const appended = await appendDesignRevision(
        db,
        manager,
        created.designId,
        {
          version: 1,
          title: "Pool concept 2",
          description: "Updated from supplied sketch",
          sourceReference: "Sketch received 2026-11-11",
        },
      );
      expect(appended.revision).toBe(2);
      expect(appended.measurements).toBeNull();
      await expect(
        appendDesignRevision(db, manager, created.designId, {
          version: 1,
          title: "Conflicting",
          description: "Stale",
          sourceReference: "Call",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        appendDesignRevision(
          db,
          { ...manager, tenantId: otherTenant },
          created.designId,
          {
            version: 2,
            title: "Cross tenant",
            description: "Denied",
            sourceReference: "Call",
          },
        ),
      ).rejects.toMatchObject({ status: 404 });
      const race = await Promise.allSettled([
        appendDesignRevision(db, manager, created.designId, {
          version: 2,
          title: "Concurrent A",
          description: "First concurrent save",
          sourceReference: "Call A",
        }),
        appendDesignRevision(db, manager, created.designId, {
          version: 2,
          title: "Concurrent B",
          description: "Second concurrent save",
          sourceReference: "Call B",
        }),
      ]);
      expect(
        race.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        race.filter(
          (result) =>
            result.status === "rejected" && result.reason?.status === 409,
        ),
      ).toHaveLength(1);
      expect(
        (await listDesigns(db, manager))
          .filter((r) => r.designId === created.designId)
          .map((r) => r.revision),
      ).toEqual([3, 2, 1]);
      expect(
        (await listDesigns(db, manager)).find(
          (r) => r.designId === created.designId && r.revision === 1,
        )?.geometryEnvelope,
      ).toBeNull();
      await expect(
        listDesigns(db, { ...manager, tenantId: otherTenant }),
      ).resolves.toEqual([]);
      await expect(
        db
          .update(d.designRevisions)
          .set({ title: "Changed" })
          .where(eq(d.designRevisions.id, created.id)),
      ).rejects.toThrow();
      await expect(
        db
          .delete(d.designRevisions)
          .where(eq(d.designRevisions.id, created.id)),
      ).rejects.toThrow();
    });
  },
);
