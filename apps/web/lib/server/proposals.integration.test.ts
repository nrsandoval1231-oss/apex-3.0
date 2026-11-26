import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import { appendDesignRevision, createDesign } from "./design";
import {
  createDesignerEstimate,
  listDesignerEstimates,
} from "./designer-estimates";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as e from "../../../../packages/database/src/schema-designer-estimates";
import { getDatabase, closeDatabase, type Database } from "./db";
import {
  artifactResponse,
  customerProposalArtifact,
  generateProposal,
  getProposal,
  listProposals,
  proposalAction,
  proposalArtifact,
  proposalErrorResponse,
  getCustomerProposal,
  customerProposalAction,
} from "./proposals";
import { z } from "zod";
import { ProposalInputError } from "../../../../packages/domain/src/proposal";
import {
  memoryArtifactStorage,
  readArtifactBytes,
  sha256Hex,
  type ArtifactStorage,
} from "./artifact-storage";
import { setArtifactStorageForTests } from "./artifact-storage-runtime";
import { OperationError, type Context } from "./operations";

import { verifiedManual } from "../../tests/proposal-fixtures";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import { serializeJob } from "../../../../packages/designer-engine/src/jobFile";
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";

// Shared proposals now start from priced sources (sharing requires pricing), whose PDFs are
// heavier to render; allow for a loaded shared machine.
vi.setConfig({ testTimeout: 30_000 });

describe.skipIf(!process.env.DATABASE_URL)(
  "Proposal Studio PostgreSQL security and snapshot evidence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      adminId = crypto.randomUUID(),
      otherAdminId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      otherManagerId = crypto.randomUUID();
    const customerId = crypto.randomUUID(),
      otherCustomerId = crypto.randomUUID(),
      reassignedCustomerId = crypto.randomUUID();
    const opportunityId = crypto.randomUUID(),
      otherOpportunityId = crypto.randomUUID(),
      secondOpportunityId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    // Separation of duties: a second person (the admin) approves what the manager submitted.
    const admin: Context = { tenantId, userId: adminId, role: "admin" };
    const otherAdmin: Context = {
      tenantId: otherTenant,
      userId: otherAdminId,
      role: "admin",
    };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };
    const shareSecret = "proposal-share-test-secret-0123456789ab";
    const storage = memoryArtifactStorage();
    const saved = {
      share: process.env.PROPOSAL_SHARE_SECRET,
      auth: process.env.BETTER_AUTH_SECRET,
    };
    beforeAll(async () => {
      process.env.PROPOSAL_SHARE_SECRET = shareSecret;
      process.env.BETTER_AUTH_SECRET =
        "session-secret-session-secret-0123456789";
      setArtifactStorageForTests(storage);
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Proposal acceptance" },
        { id: otherTenant, name: "Other proposal acceptance" },
      ]);
      await db.insert(s.user).values([
        {
          id: managerId,
          name: "Proposal Manager",
          email: `${managerId}@example.test`,
        },
        {
          id: memberId,
          name: "Proposal Member",
          email: `${memberId}@example.test`,
        },
        {
          id: otherManagerId,
          name: "Other Manager",
          email: `${otherManagerId}@example.test`,
        },
        {
          id: adminId,
          name: "Proposal Admin",
          email: `${adminId}@example.test`,
        },
        {
          id: otherAdminId,
          name: "Other Admin",
          email: `${otherAdminId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: memberId, role: "member" },
        { tenantId: otherTenant, userId: otherManagerId, role: "manager" },
        { tenantId, userId: adminId, role: "admin" },
        { tenantId: otherTenant, userId: otherAdminId, role: "admin" },
      ]);
      await db.insert(s.customers).values([
        { id: customerId, tenantId, name: "Fictional proposal homeowner" },
        {
          id: otherCustomerId,
          tenantId: otherTenant,
          name: "Other fictional homeowner",
        },
        {
          id: reassignedCustomerId,
          tenantId,
          name: "Fictional reassigned homeowner",
        },
      ]);
      await db.insert(s.leads).values([
        {
          id: opportunityId,
          customerId,
          tenantId,
          name: "Fictional sourced pool",
          email: "proposal@example.test",
          division: "designer-pools",
          details: "Independent proposal fixture",
          source: "test",
        },
        {
          id: secondOpportunityId,
          customerId,
          tenantId,
          name: "Second fictional opportunity",
          email: "second-proposal@example.test",
          division: "designer-pools",
          details: "Second independent fixture",
          source: "test",
        },
        {
          id: otherOpportunityId,
          customerId: otherCustomerId,
          tenantId: otherTenant,
          name: "Other sourced pool",
          email: "other-proposal@example.test",
          division: "designer-pools",
          details: "Other independent fixture",
          source: "test",
        },
      ]);
    });
    afterAll(async () => {
      setArtifactStorageForTests(undefined);
      for (const [name, value] of [
        ["PROPOSAL_SHARE_SECRET", saved.share],
        ["BETTER_AUTH_SECRET", saved.auth],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          p.proposalEvents,
          p.proposalArtifacts,
          p.proposalGenerationRequests,
          p.proposalShareGrants,
          p.proposalVersions,
          p.proposals,
        ])
          await tx
            .delete(table)
            .where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(e.designerEstimates)
          .where(
            sql`${e.designerEstimates.tenantId} in (${tenantId},${otherTenant})`,
          );
        await tx
          .delete(d.designRevisions)
          .where(eq(d.designRevisions.tenantId, tenantId));
        await tx.delete(d.designs).where(eq(d.designs.tenantId, tenantId));
        await tx
          .delete(s.leads)
          .where(sql`${s.leads.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.customers)
          .where(sql`${s.customers.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.memberships)
          .where(
            sql`${s.memberships.tenantId} in (${tenantId},${otherTenant})`,
          );
        await tx
          .delete(s.user)
          .where(
            sql`${s.user.id} in (${managerId},${memberId},${otherManagerId},${adminId},${otherAdminId})`,
          );
        await tx
          .delete(s.tenants)
          .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
      });
      await closeDatabase();
    });
    it("creates an honest preliminary source snapshot, is idempotent, and denies another tenant or member", async () => {
      const input = {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      };
      const [first, retried] = await Promise.all([
        generateProposal(db, manager, input),
        generateProposal(db, manager, input),
      ]);
      expect(retried).toMatchObject({
        id: first.id,
        versionId: first.versionId,
        contentHash: first.contentHash,
      });
      expect(first.readiness).toBe("Preliminary");
      const found = await getProposal(db, manager, first.id);
      expect(found.validation.state).toBe("Preliminary");
      expect(found.validation.issues.length).toBeGreaterThan(0);
      expect(found.document.investment).toBeNull();
      await expect(
        generateProposal(db, manager, {
          ...input,
          opportunityId: otherOpportunityId,
        }),
      ).rejects.toThrow();
      await expect(getProposal(db, outsider, first.id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        getProposal(
          db,
          { ...manager, userId: memberId, role: "member" },
          first.id,
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        generateProposal(db, manager, {
          opportunityId: otherOpportunityId,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 404 });
      const rows = await db
        .select()
        .from(p.proposalGenerationRequests)
        .where(
          and(
            eq(p.proposalGenerationRequests.tenantId, tenantId),
            eq(
              p.proposalGenerationRequests.idempotencyKey,
              input.idempotencyKey,
            ),
          ),
        );
      expect(rows).toHaveLength(1);
    });
    it("resolves an exact existing Design Studio revision without relying on the active unmerged geometry branch", async () => {
      const design = await createDesign(db, manager, {
        opportunityId,
        title: "Actual sourced design fixture",
        description: "Customer supplied design narrative",
        sourceReference: "Independent saved design source",
        measurements: { length: "20 ft" },
      });
      const created = await generateProposal(db, manager, {
        opportunityId,
        designRevisionId: design.id,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const detail = await getProposal(db, manager, created.id);
      expect(detail.document.design?.title).toBe(
        "Actual sourced design fixture",
      );
      expect(detail.document.design?.description).toBe(
        "Customer supplied design narrative",
      );
      expect(detail.document.design?.dimensionsVerified).toBe(false);
      expect(detail.document.design?.geometry).toBeUndefined();
      await expect(
        generateProposal(db, manager, {
          opportunityId: secondOpportunityId,
          designRevisionId: design.id,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 404 });
    });
    it("snapshots an explicitly selected unapproved estimate revision and leaves old proposal evidence unchanged", async () => {
      const geometryEnvelope = {
        schemaVersion: 1 as const,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: QUANTITY_MODEL_VERSION,
        jobFile: serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
      };
      const design = await createDesign(db, manager, {
        opportunityId,
        title: "Saved geometry source",
        description: "Customer supplied pool geometry",
        sourceReference: "Customer supplied geometry file",
        geometryEnvelope,
      });
      const estimate = await createDesignerEstimate(db, manager, {
        designRevisionId: design.id,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          designRevisionId: design.id,
          estimateRevisionId: estimate.id,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          manual: {
            ...verifiedManual(),
            sourceReference: "Attempted takeoff override",
            verified: true,
          },
        }),
      ).rejects.toMatchObject({ status: 409 });
      const first = await generateProposal(db, manager, {
        opportunityId,
        designRevisionId: design.id,
        estimateRevisionId: estimate.id,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const before = await getProposal(db, manager, first.id, first.versionId);
      expect(before.document.design?.geometry).toMatchObject({
        schemaVersion: 1,
        unit: "ft",
        length: STANDARD_MODEL.pool.lengthFt,
        width: STANDARD_MODEL.pool.widthFt,
      });
      const [versionRow] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, first.versionId));
      const source = (
        versionRow.snapshot.source as unknown as {
          design: {
            value: {
              designerSource: {
                envelope: unknown;
                estimateRevision: { id: string };
                estimateDraft: {
                  status: string;
                  designRevision: { id: string };
                  quantities: unknown[];
                };
              };
            };
          };
        }
      ).design.value.designerSource;
      expect(source.envelope).toEqual(geometryEnvelope);
      expect(source.estimateRevision.id).toBe(estimate.id);
      expect(source.estimateDraft).toMatchObject({
        status: "unapproved",
        designRevision: { id: design.id },
      });
      expect(source.estimateDraft.quantities.length).toBeGreaterThan(0);
      expect(before.validation.state).toBe("Preliminary");
      expect(JSON.stringify(before.document)).not.toContain("designerSource");
      const edited = await appendDesignRevision(db, manager, design.designId, {
        version: 1,
        title: "Saved geometry source revised",
        description: "Customer revised pool geometry",
        sourceReference: "Customer supplied geometry file, revision 2",
        geometryEnvelope,
      });
      expect(
        (await listDesignerEstimates(db, manager, opportunityId))[0],
      ).toMatchObject({ id: estimate.id, stale: true });
      const editedEstimate = await createDesignerEstimate(db, manager, {
        designRevisionId: edited.id,
        idempotencyKey: crypto.randomUUID(),
      });
      const secondProposal = await generateProposal(db, manager, {
        opportunityId,
        designRevisionId: edited.id,
        estimateRevisionId: editedEstimate.id,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const [secondVersion] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, secondProposal.versionId));
      const secondSource = (
        secondVersion.snapshot.source as unknown as {
          design: {
            value: {
              designerSource: {
                estimateRevision: { id: string; stale: boolean };
              };
            };
          };
        }
      ).design.value.designerSource;
      expect(secondSource.estimateRevision).toEqual({
        id: editedEstimate.id,
        revision: "2",
        status: "unapproved",
        stale: false,
      });
      expect(
        (
          await db
            .select()
            .from(p.proposalVersions)
            .where(eq(p.proposalVersions.id, first.versionId))
        )[0].snapshot,
      ).toEqual(versionRow.snapshot);
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          designRevisionId: design.id,
          estimateRevisionId: estimate.id,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toThrow();
      expect(
        (await getProposal(db, manager, first.id, first.versionId)).document,
      ).toEqual(before.document);
    });
    it("does not recompute a proposal from a historical v5 estimate", async () => {
      const designId = crypto.randomUUID();
      const revisionId = crypto.randomUUID();
      const estimateId = crypto.randomUUID();
      const envelope = {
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
        createdBy: managerId,
      });
      await db.insert(d.designRevisions).values({
        id: revisionId,
        tenantId,
        designId,
        revision: 1,
        title: "Historical quantity model",
        description: "Previously saved geometry",
        sourceReference: "Historical Designer source",
        measurements: null,
        geometryEnvelope: envelope,
        measurementsVerified: false,
        createdBy: managerId,
      });
      await db.insert(e.designerEstimates).values({
        id: estimateId,
        tenantId,
        opportunityId,
        designId,
        revision: 1,
        designRevisionId: revisionId,
        designRevision: 1,
        status: "unapproved",
        sourceEnvelope: envelope,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: "designer-quantity-v5",
        jobInputSha256: "a".repeat(64),
        quantityPayloadSha256: "b".repeat(64),
        calcLedgerSha256: "c".repeat(64),
        quantities: [{ code: "historical.quantity", unit: "ft", value: 1 }],
        calcLedger: [],
        assumptions: [],
        idempotencyKey: crypto.randomUUID(),
        requestHash: "d".repeat(64),
        createdBy: managerId,
      });
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          designRevisionId: revisionId,
          estimateRevisionId: estimateId,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 422,
        message:
          "Save a new design revision using current quantity model before creating a proposal from this estimate",
      });
    });
    it("rejects missing or inconsistent contract-ready finances without creating a proposal", async () => {
      const before = await db
        .select()
        .from(p.proposals)
        .where(eq(p.proposals.tenantId, tenantId));
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toThrow();
      const manual = verifiedManual();
      manual.financial.lines[0].amount.amountMinor = 1.25;
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          manual,
        }),
      ).rejects.toThrow();
      const after = await db
        .select()
        .from(p.proposals)
        .where(eq(p.proposals.tenantId, tenantId));
      expect(after).toHaveLength(before.length);
    });
    it("blocks a changed design paired with stale takeoff evidence even for preliminary generation", async () => {
      const manual = verifiedManual();
      manual.design.revision = "2";
      manual.design.geometry.length = 40;
      manual.design.geometry.profile[0].length = 40;
      const before = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.tenantId, tenantId));
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          manual,
        }),
      ).rejects.toMatchObject({ status: 422 });
      const after = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.tenantId, tenantId));
      expect(after).toHaveLength(before.length);
    });
    it("explicitly revokes a shared preliminary proposal even without a preset snapshot expiration", async () => {
      // Priced (sharing requires it) but with no snapshot expiration.
      const { expiresAt: _expiresAt, ...pricedWithoutExpiry } =
        verifiedManual();
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        manual: pricedWithoutExpiry,
      });
      const before = await getProposal(db, manager, created.id);
      expect(before.document.expiresAt).toBeNull();
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const shared = await proposalAction(db, manager, created.id, {
        action: "share",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const token = new URL(shared.reviewUrl!, "https://example.test").pathname
        .split("/")
        .pop()!;
      expect((await getCustomerProposal(db, token)).versionId).toBe(
        created.versionId,
      );
      await proposalAction(db, manager, created.id, {
        action: "expire",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(getCustomerProposal(db, token)).rejects.toMatchObject({
        status: 410,
      });
      await expect(
        customerProposalAction(db, token, {
          action: "acknowledge",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 410 });
      expect((await getProposal(db, manager, created.id)).document).toEqual(
        before.document,
      );
    });
    it("records change requests and declines against the exact shared version idempotently", async () => {
      for (const action of ["change-request", "decline"] as const) {
        const created = await generateProposal(db, manager, {
          opportunityId,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          manual: verifiedManual(),
        });
        await proposalAction(db, manager, created.id, {
          action: "submit",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        await proposalAction(db, admin, created.id, {
          action: "approve",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        const shared = await proposalAction(db, manager, created.id, {
          action: "share",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        });
        const token = new URL(
          shared.reviewUrl!,
          "https://example.test",
        ).pathname
          .split("/")
          .pop()!;
        const response = {
          action,
          message: "Independent recorded homeowner decision",
          idempotencyKey: crypto.randomUUID(),
        };
        const recorded = await customerProposalAction(db, token, response);
        expect(recorded.status).toBe(
          action === "decline" ? "declined" : "revision-requested",
        );
        expect(await customerProposalAction(db, token, response)).toEqual(
          recorded,
        );
        const rows = await db
          .select()
          .from(p.proposalEvents)
          .where(
            and(
              eq(p.proposalEvents.tenantId, tenantId),
              eq(p.proposalEvents.idempotencyKey, response.idempotencyKey),
            ),
          );
        expect(rows).toHaveLength(1);
        expect(rows[0].versionId).toBe(created.versionId);
        expect(rows[0].payload.message).toBe(response.message);
      }
    });
    async function approvedProposal(priced = true) {
      // Sharing requires pricing, so the shared-proposal tests start from a priced source.
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        ...(priced ? { manual: verifiedManual() } : {}),
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      return created;
    }
    const shareInput = (versionId: string, idempotencyKey: string) => ({
      action: "share" as const,
      versionId,
      idempotencyKey,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
    const tokenOf = (reviewUrl?: string) =>
      new URL(reviewUrl!, "https://example.test").pathname.split("/").pop()!;
    it("fails closed with 503 when the dedicated share secret is missing or short, without signing with the session secret", async () => {
      const created = await approvedProposal();
      for (const value of [undefined, "too-short"]) {
        if (value === undefined) delete process.env.PROPOSAL_SHARE_SECRET;
        else process.env.PROPOSAL_SHARE_SECRET = value;
        try {
          await expect(
            proposalAction(
              db,
              manager,
              created.id,
              shareInput(created.versionId, crypto.randomUUID()),
            ),
          ).rejects.toMatchObject({
            status: 503,
            message: "Secure share signing is not configured",
          });
        } finally {
          process.env.PROPOSAL_SHARE_SECRET = shareSecret;
        }
      }
      const grants = await db
        .select()
        .from(p.proposalShareGrants)
        .where(eq(p.proposalShareGrants.proposalId, created.id));
      expect(grants).toHaveLength(0);
    });
    it("signs tokens with PROPOSAL_SHARE_SECRET only and re-displays the identical link on an idempotent replay", async () => {
      const created = await approvedProposal();
      const input = shareInput(created.versionId, crypto.randomUUID());
      const shared = await proposalAction(db, manager, created.id, input);
      const token = tokenOf(shared.reviewUrl);
      expect((await getCustomerProposal(db, token)).versionId).toBe(
        created.versionId,
      );
      const savedAuth = process.env.BETTER_AUTH_SECRET;
      process.env.BETTER_AUTH_SECRET =
        "rotated-session-secret-rotated-0123456789";
      try {
        // Rotating the session secret does not affect issued links or their replay.
        expect(await proposalAction(db, manager, created.id, input)).toEqual(
          shared,
        );
        expect((await getCustomerProposal(db, token)).versionId).toBe(
          created.versionId,
        );
      } finally {
        process.env.BETTER_AUTH_SECRET = savedAuth;
      }
    });
    it("keeps a legacy (session-secret signed) link valid and its idempotent replay working after the share secret is introduced", async () => {
      const created = await approvedProposal();
      const input = shareInput(created.versionId, crypto.randomUUID());
      // Issue as the previous release did: HMAC keyed by BETTER_AUTH_SECRET.
      process.env.PROPOSAL_SHARE_SECRET = process.env.BETTER_AUTH_SECRET;
      let legacy: Awaited<ReturnType<typeof proposalAction>>;
      try {
        legacy = await proposalAction(db, manager, created.id, input);
      } finally {
        process.env.PROPOSAL_SHARE_SECRET = shareSecret;
      }
      const legacyToken = tokenOf(legacy.reviewUrl);
      // Validation is by stored hash, so the legacy link still opens under the new secret.
      expect((await getCustomerProposal(db, legacyToken)).versionId).toBe(
        created.versionId,
      );
      // Replay returns the original link, not a different token with no matching stored hash.
      const replay = await proposalAction(db, manager, created.id, input);
      expect(replay.reviewUrl).toBe(legacy.reviewUrl);
      expect(
        (await getCustomerProposal(db, tokenOf(replay.reviewUrl))).versionId,
      ).toBe(created.versionId);
      // A new share under the new secret is a different token that also validates.
      const fresh = await approvedProposal();
      const next = await proposalAction(
        db,
        manager,
        fresh.id,
        shareInput(fresh.versionId, crypto.randomUUID()),
      );
      expect(tokenOf(next.reviewUrl)).not.toBe(legacyToken);
      expect(
        (await getCustomerProposal(db, tokenOf(next.reviewUrl))).versionId,
      ).toBe(fresh.versionId);
      // If neither secret can reproduce the stored hash, fail clearly instead of returning a dead link.
      const savedAuth = process.env.BETTER_AUTH_SECRET;
      process.env.BETTER_AUTH_SECRET =
        "another-rotated-secret-another-0123456789";
      try {
        await expect(
          proposalAction(db, manager, created.id, input),
        ).rejects.toMatchObject({ status: 409 });
      } finally {
        process.env.BETTER_AUTH_SECRET = savedAuth;
      }
    });
    it("refuses to re-display a revoked or expired grant on an idempotent replay", async () => {
      const created = await approvedProposal();
      const input = shareInput(created.versionId, crypto.randomUUID());
      const shared = await proposalAction(db, manager, created.id, input);
      expect(await proposalAction(db, manager, created.id, input)).toEqual(
        shared,
      );
      // revoked_at comes from the app clock and created_at from the database clock;
      // leave room for container/host clock skew so the revocation constraint holds.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await proposalAction(db, manager, created.id, {
        action: "revoke",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(
        proposalAction(db, manager, created.id, input),
      ).rejects.toMatchObject({ status: 409 });
      const other = await approvedProposal();
      // Grants are immutable once issued, so let a very short-lived one lapse.
      const otherInput = {
        ...shareInput(other.versionId, crypto.randomUUID()),
        expiresAt: new Date(Date.now() + 1500).toISOString(),
      };
      await proposalAction(db, manager, other.id, otherInput);
      await new Promise((resolve) => setTimeout(resolve, 1700));
      await expect(
        proposalAction(db, manager, other.id, otherInput),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("stores generated artifact bytes in object storage, never in PostgreSQL, and serves verified identical bytes", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const rows = await db
        .select()
        .from(p.proposalArtifacts)
        .where(eq(p.proposalArtifacts.versionId, created.versionId));
      expect(rows.map((row) => row.kind).sort()).toEqual(["html", "pdf"]);
      for (const row of rows) {
        expect(row.contentBase64).toBeNull();
        expect(row.storageKey).toBe(
          `proposal-artifacts/${tenantId}/${row.contentHash}`,
        );
        const stored = storage.objects.get(row.storageKey!)!;
        expect(stored.byteLength).toBe(row.byteSize);
        expect(await sha256Hex(stored)).toBe(row.contentHash);
        const staff = await artifactResponse(
          await proposalArtifact(
            db,
            manager,
            created.id,
            created.versionId,
            row.kind as "pdf" | "html",
          ),
        );
        expect(
          Buffer.from(await staff.arrayBuffer()).equals(Buffer.from(stored)),
        ).toBe(true);
        expect(staff.headers.get("etag")).toBe(`"${row.contentHash}"`);
        expect(staff.headers.get("cache-control")).toBe("private, no-store");
        expect(staff.headers.get("content-type")).toBe(row.mimeType);
        expect(JSON.stringify(created)).not.toContain(row.storageKey!);
      }
      const pdf = rows.find((row) => row.kind === "pdf")!,
        html = rows.find((row) => row.kind === "html")!;
      expect(
        Buffer.from(
          storage.objects.get(pdf.storageKey!)!.subarray(0, 5),
        ).toString(),
      ).toBe("%PDF-");
      expect(
        new TextDecoder().decode(storage.objects.get(html.storageKey!)!),
      ).toMatch(/^<!doctype html>/i);
      // Another tenant is denied by the database filter before any storage key is read.
      await expect(
        proposalArtifact(db, outsider, created.id, created.versionId, "pdf"),
      ).rejects.toMatchObject({ status: 404 });
    });
    it("serves customers verified bytes via a share grant and fails closed on missing or tampered objects", async () => {
      const manual = verifiedManual();
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual,
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const share = await proposalAction(db, manager, created.id, {
        action: "share",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const token = new URL(share.reviewUrl!, "https://example.test").pathname
        .split("/")
        .pop()!;
      const row = await customerProposalArtifact(db, token, "pdf");
      const original = new Uint8Array(storage.objects.get(row.storageKey!)!);
      const response = await artifactResponse(row);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(original);
      // Tampered bytes (same length) must not be served.
      const tampered = new Uint8Array(original);
      tampered[tampered.length - 1] ^= 0xff;
      storage.objects.set(row.storageKey!, tampered);
      const failure = await artifactResponse(row).then(
        () => null,
        (error) => error,
      );
      expect(failure).toMatchObject({
        status: 500,
        message: "Artifact failed its integrity check",
      });
      expect(String(failure.message)).not.toContain("proposal-artifacts");
      // A different length is also rejected, and a missing object is a generic 503.
      storage.objects.set(
        row.storageKey!,
        original.subarray(0, original.length - 1),
      );
      await expect(artifactResponse(row)).rejects.toMatchObject({
        status: 500,
      });
      storage.objects.delete(row.storageKey!);
      const missing = await artifactResponse(row).then(
        () => null,
        (error) => error,
      );
      expect(missing).toMatchObject({
        status: 503,
        message: "Artifact storage is unavailable. Please retry.",
      });
      expect(String(missing.message)).not.toContain(row.storageKey!);
      storage.objects.set(row.storageKey!, original);
      expect(
        new Uint8Array(await (await artifactResponse(row)).arrayBuffer()),
      ).toEqual(original);
    });
    it("aborts generation without committing evidence when object storage is unavailable", async () => {
      const before = (
        await db
          .select()
          .from(p.proposalArtifacts)
          .where(eq(p.proposalArtifacts.tenantId, tenantId))
      ).length;
      const proposalsBefore = (
        await db
          .select()
          .from(p.proposals)
          .where(eq(p.proposals.tenantId, tenantId))
      ).length;
      setArtifactStorageForTests({
        put: async () => {
          throw new Error("bucket outage detail");
        },
        get: async () => null,
        head: async () => null,
      });
      try {
        const key = crypto.randomUUID();
        const failure = await generateProposal(db, manager, {
          opportunityId: secondOpportunityId,
          requestedType: "preliminary",
          idempotencyKey: key,
        }).then(
          () => null,
          (error) => error,
        );
        expect(failure).toMatchObject({ status: 503 });
        expect(String(failure.message)).not.toContain("outage");
      } finally {
        setArtifactStorageForTests(storage);
      }
      expect(
        (
          await db
            .select()
            .from(p.proposalArtifacts)
            .where(eq(p.proposalArtifacts.tenantId, tenantId))
        ).length,
      ).toBe(before);
      expect(
        (
          await db
            .select()
            .from(p.proposals)
            .where(eq(p.proposals.tenantId, tenantId))
        ).length,
      ).toBe(proposalsBefore);
    });
    it("commits no evidence when the HTML write fails after the PDF write succeeded", async () => {
      const count = async () => ({
        artifacts: (
          await db
            .select()
            .from(p.proposalArtifacts)
            .where(eq(p.proposalArtifacts.tenantId, tenantId))
        ).length,
        proposals: (
          await db
            .select()
            .from(p.proposals)
            .where(eq(p.proposals.tenantId, tenantId))
        ).length,
        versions: (
          await db
            .select()
            .from(p.proposalVersions)
            .where(eq(p.proposalVersions.tenantId, tenantId))
        ).length,
      });
      const before = await count();
      let puts = 0;
      const flaky = memoryArtifactStorage();
      const failing: ArtifactStorage = {
        ...flaky,
        put: async (key, bytes, options) => {
          puts += 1;
          if (puts === 2) throw new Error("second write failed");
          return flaky.put(key, bytes, options);
        },
      };
      setArtifactStorageForTests(failing);
      try {
        const failure = await generateProposal(db, manager, {
          opportunityId: secondOpportunityId,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
        }).then(
          () => null,
          (error) => error,
        );
        expect(failure).toMatchObject({ status: 503 });
      } finally {
        setArtifactStorageForTests(storage);
      }
      expect(puts).toBe(2);
      expect(flaky.objects.size).toBe(1); // the PDF object is an unreferenced orphan, never a committed row
      expect(await count()).toEqual(before);
    });
    it("denies another tenant's staff read before any storage access", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const calls: string[] = [];
      const spy: ArtifactStorage = {
        put: async (key, bytes, options) => storage.put(key, bytes, options),
        get: async (key) => {
          calls.push("get");
          return storage.get(key);
        },
        head: async (key) => {
          calls.push("head");
          return storage.head(key);
        },
      };
      setArtifactStorageForTests(spy);
      try {
        await expect(
          proposalArtifact(db, outsider, created.id, created.versionId, "pdf"),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
          proposalArtifact(db, outsider, created.id, created.versionId, "html"),
        ).rejects.toMatchObject({ status: 404 });
      } finally {
        setArtifactStorageForTests(storage);
      }
      expect(calls).toEqual([]);
    });
    it("honors total-only contract disclosure without serializing the internal cost-plus breakdown", async () => {
      const manual = verifiedManual();
      manual.financial.terms.disclosure = "total-only";
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual,
      });
      const detail = await getProposal(db, manager, created.id);
      expect(detail.document.investment?.totalMinor).toBe(143000);
      expect(detail.document.investment?.rows).toEqual([
        { label: "Authorized customer estimate", amountMinor: 143000 },
      ]);
      expect(JSON.stringify(detail.document)).not.toContain("CONFIDENTIAL");
      expect(JSON.stringify(detail.document)).not.toContain("Builder fee");
    });
    it("pins source prices/materials, protects approved snapshots, scopes review and records exact-version acknowledgment without project creation", async () => {
      const projectCount = (
        await db
          .select()
          .from(s.projects)
          .where(eq(s.projects.tenantId, tenantId))
      ).length;
      const manual = verifiedManual();
      const first = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual,
      });
      expect(first.readiness).toBe("Ready");
      await db
        .update(s.leads)
        .set({ customerId: reassignedCustomerId })
        .where(eq(s.leads.id, opportunityId));
      try {
        await expect(
          generateProposal(db, manager, {
            opportunityId,
            proposalId: first.id,
            requestedType: "contract-ready",
            idempotencyKey: crypto.randomUUID(),
            manual,
          }),
        ).rejects.toMatchObject({ status: 409 });
      } finally {
        await db
          .update(s.leads)
          .set({ customerId })
          .where(eq(s.leads.id, opportunityId));
      }

      const initial = await getProposal(db, manager, first.id, first.versionId);
      // Independent arithmetic: 100000 direct + 20000 allowance + 18000 fee + 5000 tax = 143000 cents.
      expect(initial.document.investment?.totalMinor).toBe(143000);
      if (process.env.APEX_PROPOSAL_EVIDENCE_DIR) {
        const outputDir = process.env.APEX_PROPOSAL_EVIDENCE_DIR;
        await mkdir(outputDir, { recursive: true });
        const [artifact] = await db
          .select()
          .from(p.proposalArtifacts)
          .where(
            and(
              eq(p.proposalArtifacts.versionId, first.versionId),
              eq(p.proposalArtifacts.kind, "pdf"),
            ),
          );
        const path = join(outputDir, "apex-proposal-generated-service.pdf");
        await writeFile(
          path,
          await readArtifactBytes(artifact, async () => storage),
        );
        await writeFile(
          join(outputDir, "apex-proposal-generated-service-document.json"),
          JSON.stringify(initial.document, null, 2),
        );
        const extracted = execFileSync("pdftotext", ["-layout", path, "-"], {
          encoding: "utf8",
        });
        await writeFile(
          join(outputDir, "apex-proposal-generated-service.txt"),
          extracted,
        );
        expect(extracted).toContain("USD 1,430.00");
        for (const item of [
          ...initial.document.scope.inclusions,
          ...initial.document.scope.exclusions,
          ...initial.document.scope.allowances,
        ])
          expect(extracted.replace(/\s+/g, " ")).toContain(
            item.replace(/\s+/g, " "),
          );
      }
      await proposalAction(db, manager, first.id, {
        action: "submit",
        versionId: first.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, first.id, {
        action: "approve",
        versionId: first.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(
        db
          .update(p.proposalVersions)
          .set({ contentHash: "0".repeat(64) })
          .where(eq(p.proposalVersions.id, first.versionId)),
      ).rejects.toThrow();
      const share = await proposalAction(db, manager, first.id, {
        action: "share",
        versionId: first.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const token = new URL(share.reviewUrl!, "https://example.test").pathname
        .split("/")
        .pop()!;
      const customer = await getCustomerProposal(db, token);
      expect(customer.versionId).toBe(first.versionId);
      expect(customer.document.investment?.totalMinor).toBe(143000);
      expect(JSON.stringify(customer)).not.toContain("CONFIDENTIAL");
      expect(JSON.stringify(customer)).not.toContain('"committed"');
      expect(JSON.stringify(customer)).not.toContain('"actual"');
      await expect(
        getCustomerProposal(db, crypto.randomUUID().replaceAll("-", "")),
      ).rejects.toThrow();
      await customerProposalAction(db, token, {
        action: "view",
        idempotencyKey: crypto.randomUUID(),
      });
      await customerProposalAction(db, token, {
        action: "comment",
        message: "Please review the material sample",
        idempotencyKey: crypto.randomUUID(),
      });
      const revisedManual = structuredClone(manual);
      revisedManual.financial.lines[0].amount.amountMinor = 110000;
      revisedManual.pricing.records[0].amount.amountMinor = 110000;
      revisedManual.financial.lines[0].source.revision = "2";
      revisedManual.materials[0].name = "Revised fictional finish";
      const revised = await generateProposal(db, manager, {
        opportunityId,
        proposalId: first.id,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual: revisedManual,
      });
      expect(revised.version).toBe(2);
      const old = await getProposal(db, manager, first.id, first.versionId);
      expect(old.document).toEqual(initial.document);
      expect(old.status).toBe("superseded");
      const next = await getProposal(db, manager, first.id, revised.versionId);
      expect(next.document.investment?.totalMinor).toBe(154500);
      expect(next.document.materials[0].name).toBe("Revised fictional finish");
      await expect(getCustomerProposal(db, token)).rejects.toThrow();
      await expect(
        proposalAction(db, admin, first.id, {
          action: "approve",
          versionId: first.versionId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toThrow();
      await proposalAction(db, manager, first.id, {
        action: "submit",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, first.id, {
        action: "approve",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const secondShare = await proposalAction(db, manager, first.id, {
        action: "share",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const secondToken = new URL(
        secondShare.reviewUrl!,
        "https://example.test",
      ).pathname
        .split("/")
        .pop()!;
      const otherProposal = await generateProposal(db, outsider, {
        opportunityId: otherOpportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        manual: verifiedManual(),
      });
      await proposalAction(db, outsider, otherProposal.id, {
        action: "submit",
        versionId: otherProposal.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, otherAdmin, otherProposal.id, {
        action: "approve",
        versionId: otherProposal.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const otherShared = await proposalAction(db, outsider, otherProposal.id, {
        action: "share",
        versionId: otherProposal.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const otherToken = new URL(
        otherShared.reviewUrl!,
        "https://example.test",
      ).pathname
        .split("/")
        .pop()!;
      expect(
        (await getCustomerProposal(db, otherToken)).document.customerName,
      ).toBe("Other fictional homeowner");
      expect(
        (await getCustomerProposal(db, secondToken)).document.customerName,
      ).toBe("Fictional proposal homeowner");
      await expect(
        customerProposalAction(db, secondToken, {
          action: "acknowledge",
          versionId: otherProposal.versionId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      const requestId = crypto.randomUUID();
      const response = { action: "acknowledge", idempotencyKey: requestId };
      await customerProposalAction(db, secondToken, response);
      await customerProposalAction(db, secondToken, response);
      const receipt = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.idempotencyKey, requestId),
          ),
        );
      expect(receipt).toHaveLength(1);
      expect(receipt[0].versionId).toBe(revised.versionId);
      expect(
        (
          await db
            .select()
            .from(s.projects)
            .where(eq(s.projects.tenantId, tenantId))
        ).length,
      ).toBe(projectCount);
      const handoffKey = crypto.randomUUID();
      const handoff = await proposalAction(db, manager, first.id, {
        action: "handoff",
        versionId: revised.versionId,
        idempotencyKey: handoffKey,
      });
      expect(handoff.handoff).toMatchObject({
        customerAcknowledgment: {
          verifiedSignerIdentity: false,
          contractExecution: false,
        },
        projectCreated: false,
        contractSigned: false,
        messageSent: false,
      });
      expect(handoff.handoff).toMatchObject({
        integrations: {
          email: { status: "unavailable" },
          electronicSignature: { status: "unavailable" },
          projectHandoff: { status: "unavailable" },
          quickBooks: { status: "unavailable" },
        },
      });
      expect(
        await proposalAction(db, manager, first.id, {
          action: "handoff",
          versionId: revised.versionId,
          idempotencyKey: handoffKey,
        }),
      ).toEqual(handoff);
      expect(
        (
          await db
            .select()
            .from(s.projects)
            .where(eq(s.projects.tenantId, tenantId))
        ).length,
      ).toBe(projectCount);
      const accepted = await getProposal(db, manager, first.id);
      const revoked = await proposalAction(db, manager, first.id, {
        action: "revoke",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(revoked.status).toBe("accepted");
      await expect(getCustomerProposal(db, secondToken)).rejects.toMatchObject({
        status: 410,
      });
      const retainedAcceptance = await getProposal(db, manager, first.id);
      expect(retainedAcceptance.status).toBe("accepted");
      expect(retainedAcceptance.document).toEqual(accepted.document);
      expect(
        (await listProposals(db, manager, opportunityId)).proposals.some(
          (proposal) => proposal.id === first.id,
        ),
      ).toBe(true);
    });
    it("issues a fresh private link for the same version after revocation, only when no link is active", async () => {
      const created = await approvedProposal();
      const first = await proposalAction(
        db,
        manager,
        created.id,
        shareInput(created.versionId, crypto.randomUUID()),
      );
      const firstToken = tokenOf(first.reviewUrl);
      // An active link must be revoked before another is issued.
      await expect(
        proposalAction(
          db,
          manager,
          created.id,
          shareInput(created.versionId, crypto.randomUUID()),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await customerProposalAction(db, firstToken, {
        action: "view",
        idempotencyKey: crypto.randomUUID(),
      });
      expect((await getProposal(db, manager, created.id)).shareActive).toBe(
        true,
      );
      await proposalAction(db, manager, created.id, {
        action: "revoke",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect((await getProposal(db, manager, created.id)).shareActive).toBe(
        false,
      );
      await expect(getCustomerProposal(db, firstToken)).rejects.toMatchObject({
        status: 410,
      });
      await expect(
        proposalAction(
          db,
          { ...manager, userId: memberId, role: "member" },
          created.id,
          shareInput(created.versionId, crypto.randomUUID()),
        ),
      ).rejects.toMatchObject({ status: 403 });
      const tooLong = {
        ...shareInput(created.versionId, crypto.randomUUID()),
        expiresAt: new Date(Date.now() + 31 * 86400000).toISOString(),
      };
      await expect(
        proposalAction(db, manager, created.id, tooLong),
      ).rejects.toMatchObject({ status: 422 });
      const reissueInput = shareInput(created.versionId, crypto.randomUUID());
      const second = await proposalAction(
        db,
        manager,
        created.id,
        reissueInput,
      );
      expect(second.status).toBe("customer-review");
      const secondToken = tokenOf(second.reviewUrl);
      expect(secondToken).not.toBe(firstToken);
      expect((await getCustomerProposal(db, secondToken)).versionId).toBe(
        created.versionId,
      );
      await expect(getCustomerProposal(db, firstToken)).rejects.toMatchObject({
        status: 410,
      });
      expect(
        await proposalAction(db, manager, created.id, reissueInput),
      ).toEqual(second);
      const detail = await getProposal(db, manager, created.id);
      expect(detail).toMatchObject({
        status: "customer-review",
        shareActive: true,
      });
      expect(
        detail.events.filter((event) => event.eventType === "shared"),
      ).toHaveLength(2);
      const [receipt] = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.idempotencyKey, reissueInput.idempotencyKey),
          ),
        );
      expect(receipt).toMatchObject({
        fromState: "customer-review",
        toState: "customer-review",
        versionId: created.versionId,
      });
      expect(receipt.payload).toMatchObject({
        reissued: true,
        contentHash: detail.contentHash,
      });
      // Once the customer has responded the review is closed: no replacement link.
      await customerProposalAction(db, secondToken, {
        action: "acknowledge",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, manager, created.id, {
        action: "revoke",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(
        proposalAction(
          db,
          manager,
          created.id,
          shareInput(created.versionId, crypto.randomUUID()),
        ),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("returns 409, not a database failure, when one idempotency key is used on two proposals at once", async () => {
      const [a, b] = await Promise.all([
        approvedProposal(),
        approvedProposal(),
      ]);
      const key = crypto.randomUUID();
      const results = await Promise.allSettled(
        [a, b].map((proposal) =>
          proposalAction(
            db,
            manager,
            proposal.id,
            shareInput(proposal.versionId, key),
          ),
        ),
      );
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      const [rejected] = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      expect(rejected.reason).toMatchObject({ status: 409 });
      const receipts = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.idempotencyKey, key),
          ),
        );
      expect(receipts).toHaveLength(1);
    });
    it("blocks a zero customer total and flags tax excluded from the customer estimate", async () => {
      const zero = verifiedManual();
      for (const line of zero.financial.lines) line.reimbursable = false;
      for (const requestedType of ["preliminary", "contract-ready"] as const)
        await expect(
          generateProposal(db, manager, {
            opportunityId,
            requestedType,
            idempotencyKey: crypto.randomUUID(),
            manual: zero,
          }),
        ).rejects.toMatchObject({
          status: 422,
          message: expect.stringMatching(/totals zero/),
        });
      const untaxed = verifiedManual();
      untaxed.financial.lines[2].reimbursable = false;
      await expect(
        generateProposal(db, manager, {
          opportunityId,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          manual: untaxed,
        }),
      ).rejects.toMatchObject({ status: 422 });
      const preliminary = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        manual: untaxed,
      });
      expect(preliminary.readiness).toBe("Preliminary");
      const detail = await getProposal(db, manager, preliminary.id);
      expect(detail.validation.issues.map((issue) => issue.code)).toContain(
        "tax-not-reimbursable",
      );
      // Cost-plus math is unchanged: 100000 direct + 20000 allowance + 18000 fee, tax excluded.
      expect(detail.document.investment?.totalMinor).toBe(138000);
    });
    it("renders every snapshot the domain accepts, beyond the former document-only caps", async () => {
      const manual = verifiedManual();
      manual.scope.inclusions = [
        ...Array.from(
          { length: 150 },
          (_, i) => `Fictional inclusion ${i + 1}`,
        ),
        "Long inclusion ".repeat(200).trim(),
      ];
      manual.scope.allowances[0].qualification =
        "Subject to verified selection ".repeat(80).trim();
      manual.materials[0].name = "Fictional extended finish name "
        .repeat(10)
        .trim();
      // Continuity within the domain's relative tolerance at depth, though not within 1e-9 absolute.
      manual.design.geometry.profile = [
        { length: 10, startDepth: 9000, endDepth: 9000 },
        { length: 10, startDepth: 9000.0000005, endDepth: 9000 },
      ];
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual,
      });
      expect(created.readiness).toBe("Ready");
      const detail = await getProposal(db, manager, created.id);
      expect(detail.document.scope.inclusions).toHaveLength(151);
      expect(detail.document.materials[0].name).toBe(manual.materials[0].name);
      expect(detail.document.design?.geometry?.profile).toHaveLength(2);
      const rows = await db
        .select()
        .from(p.proposalArtifacts)
        .where(eq(p.proposalArtifacts.versionId, created.versionId));
      expect(rows.map((row) => row.kind).sort()).toEqual(["html", "pdf"]);
    });
    it("keeps a date-only proposal expiration valid through the end of that UTC day", async () => {
      const today = new Date().toISOString().slice(0, 10);
      const manual = verifiedManual();
      manual.expiresAt = today;
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual,
      });
      expect(created.readiness).toBe("Ready");
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(
        proposalAction(db, manager, created.id, {
          ...shareInput(created.versionId, crypto.randomUUID()),
          expiresAt: new Date(
            Date.parse(`${today}T23:59:59.999Z`) + 60_000,
          ).toISOString(),
        }),
      ).rejects.toMatchObject({ status: 422 });
      const shared = await proposalAction(db, manager, created.id, {
        action: "share",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(
        (await getCustomerProposal(db, tokenOf(shared.reviewUrl))).versionId,
      ).toBe(created.versionId);
      const [grant] = await db
        .select()
        .from(p.proposalShareGrants)
        .where(eq(p.proposalShareGrants.versionId, created.versionId));
      expect(grant.expiresAt.toISOString()).toBe(`${today}T23:59:59.999Z`);
    });
  },
);
describe("Proposal API error responses", () => {
  const read = async (response: Response) => ({
    status: response.status,
    body: (await response.json()) as { error: string },
  });
  it("exposes only deliberate validation messages and answers anything unexpected generically", async () => {
    expect(
      await read(
        proposalErrorResponse(
          new OperationError(409, "Select the current exact proposal version"),
        ),
      ),
    ).toEqual({
      status: 409,
      body: { error: "Select the current exact proposal version" },
    });
    expect(
      await read(
        proposalErrorResponse(
          new ProposalInputError(
            "Fee rate must be integer basis points from 0 through 10000.",
          ),
        ),
      ),
    ).toEqual({
      status: 422,
      body: {
        error: "Fee rate must be integer basis points from 0 through 10000.",
      },
    });
    for (const unexpected of [
      new TypeError(
        "Cannot read properties of undefined (reading 'secret_column')",
      ),
      new RangeError("Invalid time value at internal/path"),
      new Error("connection refused 10.0.0.5"),
    ]) {
      const response = await read(proposalErrorResponse(unexpected));
      expect(response).toEqual({
        status: 503,
        body: { error: "Proposal Studio is unavailable. Please retry." },
      });
    }
    const zod = z.object({ name: z.string() }).safeParse({ name: 1 });
    expect(zod.success).toBe(false);
    expect(await read(proposalErrorResponse(zod.error))).toEqual({
      status: 422,
      body: { error: "Provide valid proposal details" },
    });
  });
  it("maps a unique violation on an idempotency receipt to 409 and any other constraint to 503", async () => {
    const violation = (constraint: string) =>
      new Error("Failed query", {
        cause: Object.assign(new Error("duplicate key value"), {
          code: "23505",
          constraint,
        }),
      });
    expect(
      (
        await read(
          proposalErrorResponse(
            violation("proposal_events_tenant_id_idempotency_key_unique"),
          ),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await read(
          proposalErrorResponse(
            violation(
              "proposal_generation_requests_tenant_id_idempotency_key_unique",
            ),
          ),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await read(
          proposalErrorResponse(
            violation("proposal_share_grants_token_hash_unique"),
          ),
        )
      ).status,
    ).toBe(503);
  });
});
