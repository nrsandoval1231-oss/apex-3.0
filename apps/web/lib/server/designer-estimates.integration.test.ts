import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import * as e from "../../../../packages/database/src/schema-designer-estimates";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import { serializeJob } from "../../../../packages/designer-engine/src/jobFile";
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import { resizePool } from "../../../../packages/designer-engine/src/poolResize";
import { deckOutlineFromBorder } from "../../../../packages/designer-engine/src/deck";
import { createDesign, appendDesignRevision } from "./design";
import {
  createDesignerEstimate,
  handleDesignerEstimates,
  listDesignerEstimates,
} from "./designer-estimates";
import { getDatabase, closeDatabase, type Database } from "./db";
import type { Context } from "./operations";

async function expectSourceGuardFailure(operation: Promise<unknown>) {
  const error = await operation.then(
    () => null,
    (caught: unknown) =>
      caught as { cause?: { code?: string; message?: string } },
  );
  expect(error).not.toBeNull();
  expect(error?.cause?.code).toBe("P0001");
  expect(error?.cause?.message).toContain(
    "Designer estimate must pin a revision from its opportunity and design",
  );
}

describe.skipIf(!process.env.DATABASE_URL)(
  "immutable Designer estimate snapshots",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const otherTenantId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const opportunityId = crypto.randomUUID();
    const otherOpportunityId = crypto.randomUUID();
    const manager: Context = { tenantId, userId, role: "manager" };
    const otherManager: Context = {
      tenantId: otherTenantId,
      userId: otherUserId,
      role: "manager",
    };
    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Estimate snapshot test" },
        { id: otherTenantId, name: "Other estimate snapshot test" },
      ]);
      await db.insert(s.user).values([
        {
          id: userId,
          name: "Estimate Manager",
          email: `${userId}@example.test`,
        },
        {
          id: otherUserId,
          name: "Other Estimate Manager",
          email: `${otherUserId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId, role: "manager" },
        { tenantId: otherTenantId, userId: otherUserId, role: "manager" },
      ]);
      await db.insert(s.leads).values([
        {
          id: opportunityId,
          tenantId,
          name: "Estimate opportunity",
          email: "estimate@example.test",
          division: "designer-pools",
          details: "Test source",
          source: "test",
        },
        {
          id: otherOpportunityId,
          tenantId,
          name: "Other estimate opportunity",
          email: "other-estimate@example.test",
          division: "designer-pools",
          details: "Test source",
          source: "test",
        },
      ]);
    });
    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx
          .delete(e.designerEstimates)
          .where(eq(e.designerEstimates.tenantId, tenantId));
        await tx
          .delete(d.designRevisions)
          .where(eq(d.designRevisions.tenantId, tenantId));
        await tx.delete(d.designs).where(eq(d.designs.tenantId, tenantId));
        await tx.delete(s.leads).where(eq(s.leads.tenantId, tenantId));
        await tx.delete(s.leads).where(eq(s.leads.tenantId, otherTenantId));
        await tx
          .delete(s.memberships)
          .where(eq(s.memberships.tenantId, tenantId));
        await tx
          .delete(s.memberships)
          .where(eq(s.memberships.tenantId, otherTenantId));
        await tx.delete(s.user).where(eq(s.user.id, userId));
        await tx.delete(s.user).where(eq(s.user.id, otherUserId));
        await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId));
        await tx.delete(s.tenants).where(eq(s.tenants.id, otherTenantId));
      });
      await closeDatabase();
    });

    it("persists exact unapproved provenance idempotently and leaves earlier evidence stale but unchanged after edits", async () => {
      // No plumbing: this case is about the structural envelope; the catalogue
      // pump cannot deliver the design flow of an 80 ft pool.
      const resized = resizePool(
        { ...STANDARD_MODEL, equipment: undefined, hydraulics: undefined },
        "deep",
        80,
      );
      const outOfEnvelopeModel = {
        ...resized,
        deck: {
          ...resized.deck!,
          outline: deckOutlineFromBorder(
            resized.pool.lengthFt,
            resized.pool.widthFt,
            4,
          ),
        },
      };
      const blockedEnvelope = {
        schemaVersion: 1 as const,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: QUANTITY_MODEL_VERSION,
        jobFile: serializeJob(outOfEnvelopeModel),
      };
      const blockedDesign = await createDesign(db, manager, {
        opportunityId,
        title: "Outside structural envelope",
        description: "Valid saved geometry outside available detail bounds",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: blockedEnvelope,
      });
      await expect(
        createDesignerEstimate(db, manager, {
          designRevisionId: blockedDesign.id,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining(
          "in-envelope stored structural detail",
        ),
      });

      const invalidDeckDesign = await createDesign(db, manager, {
        opportunityId,
        title: "Invalid deck outline",
        description: "Saved model with deck missing part of its pool",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: {
          ...blockedEnvelope,
          jobFile: serializeJob(resized),
        },
      });
      await expect(
        createDesignerEstimate(db, manager, {
          designRevisionId: invalidDeckDesign.id,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining(
          "Deck outline does not contain the pool",
        ),
      });

      const invalidInputs = [
        {
          title: "Invalid legacy profile",
          job: {
            ...STANDARD_MODEL,
            pool: {
              ...STANDARD_MODEL.pool,
              profile: {
                ...STANDARD_MODEL.pool.profile,
                shallowDepth: 5,
                deepDepth: 3,
              },
            },
            equipment: undefined,
          },
          reason: "Deep depth 3 ft is less than shallow depth 5 ft.",
        },
        {
          title: "Zero shell thickness",
          job: {
            ...STANDARD_MODEL,
            excavation: { ...STANDARD_MODEL.excavation, shellThicknessFt: 0 },
            equipment: undefined,
          },
          reason: "Shell thickness must be greater than zero.",
        },
      ];
      for (const invalid of invalidInputs) {
        const design = await createDesign(db, manager, {
          opportunityId,
          title: invalid.title,
          description:
            "Syntactically valid saved inputs with a semantic engine blocker",
          sourceReference: "Owner supplied geometry",
          geometryEnvelope: {
            ...blockedEnvelope,
            jobFile: serializeJob(invalid.job),
          },
        });
        await expect(
          createDesignerEstimate(db, manager, {
            designRevisionId: design.id,
            idempotencyKey: crypto.randomUUID(),
          }),
        ).rejects.toMatchObject({ status: 422, message: invalid.reason });
      }

      const firstEnvelope = {
        schemaVersion: 1 as const,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: QUANTITY_MODEL_VERSION,
        jobFile: serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
      };
      const design = await createDesign(db, manager, {
        opportunityId,
        title: "Estimate source",
        description: "Saved geometry source",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: firstEnvelope,
      });
      const key = crypto.randomUUID();
      const [first, retry] = await Promise.all([
        createDesignerEstimate(db, manager, {
          designRevisionId: design.id,
          idempotencyKey: key,
        }),
        createDesignerEstimate(db, manager, {
          designRevisionId: design.id,
          idempotencyKey: key,
        }),
      ]);
      expect(retry.id).toBe(first.id);
      expect(first).toMatchObject({
        status: "unapproved",
        stale: false,
        designRevisionId: design.id,
        designRevision: 1,
      });
      expect(first.sourceEnvelope).toEqual(firstEnvelope);
      expect(first.quantityPayloadSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(
        first.quantities.some((q) => q.basis === "construction-assumption"),
      ).toBe(true);
      expect("price" in first).toBe(false);
      await expect(
        createDesignerEstimate(
          db,
          { ...manager, role: "member" },
          { designRevisionId: design.id, idempotencyKey: crypto.randomUUID() },
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        createDesignerEstimate(db, otherManager, {
          designRevisionId: design.id,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 404 });
      expect(
        await listDesignerEstimates(db, otherManager, opportunityId),
      ).toEqual([]);

      const secondModel = {
        ...STANDARD_MODEL,
        pool: {
          ...STANDARD_MODEL.pool,
          lengthFt: STANDARD_MODEL.pool.lengthFt + 1,
          profile: {
            ...STANDARD_MODEL.pool.profile,
            deepRun: STANDARD_MODEL.pool.profile.deepRun + 1,
          },
        },
        equipment: undefined,
      };
      const secondEnvelope = {
        ...firstEnvelope,
        jobFile: serializeJob(secondModel),
      };
      const next = await appendDesignRevision(db, manager, design.designId, {
        version: 1,
        title: "Estimate source revised",
        description: "New customer geometry",
        sourceReference: "Owner supplied geometry revision 2",
        geometryEnvelope: secondEnvelope,
      });
      const second = await createDesignerEstimate(db, manager, {
        designRevisionId: next.id,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(
        createDesignerEstimate(db, manager, {
          designRevisionId: next.id,
          idempotencyKey: key,
        }),
      ).rejects.toMatchObject({ status: 409 });
      const rows = await listDesignerEstimates(db, manager, opportunityId);
      expect(second).toMatchObject({
        estimateRevision: 2,
        designRevisionId: next.id,
        designRevision: 2,
        stale: false,
      });
      expect(rows.find((row) => row.id === first.id)).toMatchObject({
        stale: true,
        quantityPayloadSha256: first.quantityPayloadSha256,
      });
      const persistedFirst = await db
        .select()
        .from(e.designerEstimates)
        .where(eq(e.designerEstimates.id, first.id));
      expect(persistedFirst[0].sourceEnvelope).toEqual(firstEnvelope);
      await expect(
        db
          .update(e.designerEstimates)
          .set({ status: "approved" })
          .where(eq(e.designerEstimates.id, first.id)),
      ).rejects.toThrow();
      await expect(
        db
          .delete(e.designerEstimates)
          .where(eq(e.designerEstimates.id, first.id)),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`truncate table designer_estimates`),
      ).rejects.toThrow();
      await expectSourceGuardFailure(
        db.insert(e.designerEstimates).values({
          ...persistedFirst[0],
          id: crypto.randomUUID(),
          revision: 99,
          opportunityId: otherOpportunityId,
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      await expectSourceGuardFailure(
        db.insert(e.designerEstimates).values({
          ...persistedFirst[0],
          id: crypto.randomUUID(),
          revision: 99,
          designRevision: 99,
          idempotencyKey: crypto.randomUUID(),
        }),
      );
    });

    it("keeps historical v5 revisions and estimate snapshots readable while refusing v6 recomputation", async () => {
      const designId = crypto.randomUUID();
      const revisionId = crypto.randomUUID();
      const historicalEnvelope = {
        schemaVersion: 1 as const,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: "designer-quantity-v5",
        jobFile: serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
      };
      await db.insert(d.designs).values({
        id: designId,
        tenantId,
        opportunityId,
        version: 1,
        createdBy: userId,
      });
      await db.insert(d.designRevisions).values({
        id: revisionId,
        tenantId,
        designId,
        revision: 1,
        title: "Historical v5 design",
        description: "Immutable saved source from the previous quantity model",
        sourceReference: "Previously saved Designer geometry",
        measurements: null,
        geometryEnvelope: historicalEnvelope,
        measurementsVerified: false,
        createdBy: userId,
      });

      await expect(
        createDesignerEstimate(db, manager, {
          designRevisionId: revisionId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 422,
        message:
          "Save a new design revision using current quantity model before creating estimate",
      });

      const estimateId = crypto.randomUUID();
      await db.insert(e.designerEstimates).values({
        id: estimateId,
        tenantId,
        opportunityId,
        designId,
        revision: 1,
        designRevisionId: revisionId,
        designRevision: 1,
        status: "unapproved",
        sourceEnvelope: historicalEnvelope,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: "designer-quantity-v5",
        jobInputSha256: "a".repeat(64),
        quantityPayloadSha256: "b".repeat(64),
        calcLedgerSha256: "c".repeat(64),
        quantities: [{ code: "historical.quantity", unit: "ft", value: 1 }],
        calcLedger: [
          { id: "historical.calc", formula: "stored historical evidence" },
        ],
        assumptions: [],
        idempotencyKey: crypto.randomUUID(),
        requestHash: "d".repeat(64),
        createdBy: userId,
      });
      const rows = await listDesignerEstimates(db, manager, opportunityId);
      expect(rows.find((row) => row.id === estimateId)).toMatchObject({
        id: estimateId,
        stale: false,
        status: "unapproved",
        quantityModelVersion: "designer-quantity-v5",
        sourceEnvelope: historicalEnvelope,
        quantities: [{ code: "historical.quantity", unit: "ft", value: 1 }],
      });
    });
    it("a refused estimate returns the specific blocking reason, not only that one exists", async () => {
      const small = resizePool(
        resizePool({ ...STANDARD_MODEL, equipment: undefined }, "deep", 24),
        "bottom",
        12,
      );
      const design = await createDesign(db, manager, {
        opportunityId,
        title: "Small pool",
        description: "Under the 6 hour turnover rate for 36 gpm",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: {
          schemaVersion: 1 as const,
          engineVersion: DESIGNER_ENGINE_VERSION,
          quantityModelVersion: QUANTITY_MODEL_VERSION,
          jobFile: serializeJob({
            ...small,
            deck: {
              ...small.deck!,
              outline: deckOutlineFromBorder(24, 12, 4),
            },
          }),
        },
      });
      await expect(
        createDesignerEstimate(db, manager, {
          designRevisionId: design.id,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining("Engineering review required"),
      });
    });
    it("refuses state-changing requests from another origin or without a configured origin", async () => {
      const previous = process.env.BETTER_AUTH_URL;
      const post = (origin?: string) =>
        handleDesignerEstimates(
          new Request("http://127.0.0.1:3100/api/designer-estimates", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(origin ? { origin } : {}),
            },
            body: "{}",
          }),
        );
      try {
        process.env.BETTER_AUTH_URL = "http://127.0.0.1:3100";
        expect((await post("https://attacker.example.test")).status).toBe(403);
        expect((await post()).status).toBe(403);
        delete process.env.BETTER_AUTH_URL;
        expect((await post("http://127.0.0.1:3100")).status).toBe(503);
      } finally {
        if (previous === undefined) delete process.env.BETTER_AUTH_URL;
        else process.env.BETTER_AUTH_URL = previous;
      }
    });
  },
);
