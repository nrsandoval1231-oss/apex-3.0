import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import { createDesign } from "./design";
import * as p from "../../../../packages/database/src/schema-proposals";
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
  putArtifact,
  readArtifactBytes,
  sha256Hex,
  type ArtifactStorage,
} from "./artifact-storage";
import { setArtifactStorageForTests } from "./artifact-storage-runtime";
import { OperationError, type Context } from "./operations";
import { extractPdfPages } from "../proposal-test-support";

import { verifiedManual } from "../../tests/proposal-fixtures";

describe.skipIf(!process.env.DATABASE_URL)(
  "Proposal Studio PostgreSQL security and snapshot evidence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      reviewerId = crypto.randomUUID(),
      otherManagerId = crypto.randomUUID(),
      otherReviewerId = crypto.randomUUID(),
      adminId = crypto.randomUUID();
    const customerId = crypto.randomUUID(),
      otherCustomerId = crypto.randomUUID(),
      reassignedCustomerId = crypto.randomUUID();
    const opportunityId = crypto.randomUUID(),
      otherOpportunityId = crypto.randomUUID(),
      secondOpportunityId = crypto.randomUUID();
    const propertyId = crypto.randomUUID(),
      reassignedPropertyId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const member: Context = { tenantId, userId: memberId, role: "member" };
    // A separate manager who never submits a version, so they may approve it.
    const reviewer: Context = { tenantId, userId: reviewerId, role: "manager" };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };
    const otherReviewer: Context = {
      tenantId: otherTenant,
      userId: otherReviewerId,
      role: "manager",
    };
    // An administrator may approve their own proposal (owner decision 2026-11-29).
    const admin: Context = { tenantId, userId: adminId, role: "admin" };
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
          id: reviewerId,
          name: "Proposal Reviewer",
          email: `${reviewerId}@example.test`,
        },
        {
          id: otherReviewerId,
          name: "Other Reviewer",
          email: `${otherReviewerId}@example.test`,
        },
        {
          id: adminId,
          name: "Proposal Admin",
          email: `${adminId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: memberId, role: "member" },
        { tenantId, userId: reviewerId, role: "manager" },
        { tenantId, userId: adminId, role: "admin" },
        { tenantId: otherTenant, userId: otherManagerId, role: "manager" },
        { tenantId: otherTenant, userId: otherReviewerId, role: "manager" },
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
      await db.insert(s.properties).values([
        {
          id: propertyId,
          tenantId,
          customerId,
          street: "1 Fictional Way",
          city: "Lubbock",
          state: "TX",
          postalCode: "79401",
          normalizedKey: "1 fictional way|79401",
        },
        {
          id: reassignedPropertyId,
          tenantId,
          customerId: reassignedCustomerId,
          street: "2 Fictional Way",
          normalizedKey: "2 fictional way|",
        },
      ]);
      await db.insert(s.leads).values([
        {
          id: opportunityId,
          customerId,
          propertyId,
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
          propertyId,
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
          .delete(d.designRevisions)
          .where(eq(d.designRevisions.tenantId, tenantId));
        await tx.delete(d.designs).where(eq(d.designs.tenantId, tenantId));
        await tx
          .delete(s.leads)
          .where(sql`${s.leads.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.properties)
          .where(sql`${s.properties.tenantId} in (${tenantId},${otherTenant})`);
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
            sql`${s.user.id} in (${managerId},${memberId},${reviewerId},${adminId},${otherManagerId},${otherReviewerId})`,
          );
        await tx
          .delete(s.tenants)
          .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
      });
      await closeDatabase();
    });
    it("freezes the linked site into the proposal and flags a proposal without one", async () => {
      const generated = await generateProposal(db, manager, {
        opportunityId: secondOpportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const issued = await getProposal(
        db,
        manager,
        generated.id,
        generated.versionId,
      );
      expect(issued.document.siteAddress).toBe(
        "1 Fictional Way, Lubbock, TX 79401",
      );
      expect(issued.document.disclosures).not.toContain(
        "Link the project property so the proposal names the site.",
      );
      // Editing the property later never changes the issued version.
      await db
        .update(s.properties)
        .set({ street: "9 Changed Street" })
        .where(eq(s.properties.id, propertyId));
      try {
        const reread = await getProposal(
          db,
          manager,
          generated.id,
          generated.versionId,
        );
        expect(reread.document.siteAddress).toBe(
          "1 Fictional Way, Lubbock, TX 79401",
        );
        expect(reread.contentHash).toBe(issued.contentHash);
      } finally {
        await db
          .update(s.properties)
          .set({ street: "1 Fictional Way" })
          .where(eq(s.properties.id, propertyId));
      }
      // No property: allowed as preliminary, with the reason disclosed.
      const siteless = crypto.randomUUID();
      await db.insert(s.leads).values({
        id: siteless,
        customerId,
        tenantId,
        name: "Siteless fictional opportunity",
        email: "siteless@example.test",
        division: "designer-pools",
        details: "No property linked",
        source: "test",
      });
      const flagged = await generateProposal(db, manager, {
        opportunityId: siteless,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      expect(flagged.readiness).toBe("Preliminary");
      const document = (
        await getProposal(db, manager, flagged.id, flagged.versionId)
      ).document;
      expect(document.siteAddress).toBeNull();
      // Staff keep the reason in the validation receipt; the homeowner never reads it.
      expect(document.disclosures).not.toContain(
        "Link the project property so the proposal names the site.",
      );
      expect(
        (
          await getProposal(db, manager, flagged.id, flagged.versionId)
        ).validation.issues.map((issue) => issue.message),
      ).toContain("Link the project property so the proposal names the site.");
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
    it("returns the homeowner's email from the proposal's own opportunity and the customer name in the list", async () => {
      const ownLead = crypto.randomUUID();
      await db.insert(s.leads).values({
        id: ownLead,
        customerId,
        propertyId,
        tenantId,
        name: "Contact fixture opportunity",
        email: "contact-fixture@example.test",
        division: "designer-pools",
        details: "Contact prefill fixture",
        source: "test",
      });
      const created = await generateProposal(db, manager, {
        opportunityId: ownLead,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const detail = await getProposal(db, manager, created.id);
      expect(detail.customerEmail).toBe("contact-fixture@example.test");
      const other = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      expect((await getProposal(db, manager, other.id)).customerEmail).toBe(
        "proposal@example.test",
      );
      const listed = (await listProposals(db, manager, ownLead)).proposals.find(
        (entry) => entry.id === created.id,
      );
      expect(listed?.customerName).toBe(detail.document.customerName);
      expect(listed?.customerName).not.toBe("");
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
    it("refuses a new proposal on a won or lost opportunity but allows revising its existing one", async () => {
      const closedLead = async (stage: "won" | "lost" | "qualified") => {
        const id = crypto.randomUUID();
        await db.insert(s.leads).values({
          id,
          customerId,
          propertyId,
          tenantId,
          name: `Closed ${stage} fictional opportunity`,
          email: "closed-proposal@example.test",
          division: "designer-pools",
          details: "Closed-opportunity fixture",
          source: "test",
          stage,
        });
        return id;
      };
      const setStage = (id: string, stage: "won" | "lost") =>
        db.update(s.leads).set({ stage }).where(eq(s.leads.id, id));
      for (const stage of ["won", "lost"] as const) {
        const closed = await closedLead(stage);
        for (const requestedType of ["preliminary", "contract-ready"] as const)
          await expect(
            generateProposal(db, manager, {
              opportunityId: closed,
              requestedType,
              idempotencyKey: crypto.randomUUID(),
              ...(requestedType === "contract-ready"
                ? { manual: verifiedManual() }
                : {}),
            }),
          ).rejects.toMatchObject({ status: 409 });
        const stored = await db
          .select()
          .from(p.proposals)
          .where(eq(p.proposals.opportunityId, closed));
        expect(stored).toHaveLength(0);
      }
      // A proposal made while the opportunity was open can still be revised once it is won.
      const opened = await closedLead("qualified");
      const original = await generateProposal(db, manager, {
        opportunityId: opened,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await setStage(opened, "won");
      const revision = await generateProposal(db, manager, {
        opportunityId: opened,
        proposalId: original.id,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      expect(revision.id).toBe(original.id);
      expect(revision.version).toBe(original.version + 1);
      // Replaying a request that succeeded before the stage moved still returns the original.
      const replayLead = await closedLead("qualified");
      const replayInput = {
        opportunityId: replayLead,
        requestedType: "preliminary" as const,
        idempotencyKey: crypto.randomUUID(),
      };
      const first = await generateProposal(db, manager, replayInput);
      await setStage(replayLead, "won");
      const replayed = await generateProposal(db, manager, replayInput);
      expect(replayed).toMatchObject({
        id: first.id,
        versionId: first.versionId,
        contentHash: first.contentHash,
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
    it("requires a different reviewer than the submitter or the version creator to approve", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      // The manager created and submitted this version, so they cannot approve it.
      await expect(
        proposalAction(db, manager, created.id, {
          action: "approve",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 403,
        message: "A different reviewer must approve this proposal",
      });
      // The failed approval wrote nothing and left the version in internal review.
      const pending = await getProposal(db, manager, created.id);
      expect(pending.status).toBe("internal-review");
      // The studio receives the submitter and creator so it can disable the Approve action.
      expect(pending.submittedBy).toBe(managerId);
      expect(pending.versionCreatedBy).toBe(managerId);
      // A member lacks approval permission entirely.
      await expect(
        proposalAction(db, member, created.id, {
          action: "approve",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 403 });
      // A second manager who neither created nor submitted the version may approve it.
      const approved = await proposalAction(db, reviewer, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(approved.status).toBe("approved");
      const pinned = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.proposalId, created.id),
            eq(p.proposalEvents.eventType, "approved"),
          ),
        );
      expect(pinned).toHaveLength(1);
      expect(pinned[0].versionId).toBe(created.versionId);
      expect(pinned[0].actorId).toBe(reviewerId);
      expect(pinned[0].payload.contentHash).toMatch(/^[0-9a-f]{64}$/);
      // A normal approval by a different reviewer is not marked as a self-approval.
      expect(pinned[0].payload.selfApproved).toBeUndefined();
    });
    it("does not mark an administrator's approval of a manager's version as self-approval", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const approved = await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(approved.status).toBe("approved");
      const [event] = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.proposalId, created.id),
            eq(p.proposalEvents.eventType, "approved"),
          ),
        );
      expect(event.actorId).toBe(adminId);
      expect(event.payload.selfApproved).toBeUndefined();
    });
    it("records self-approval when an administrator submits then approves a manager's version", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const approved = await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(approved.status).toBe("approved");
      const [event] = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.proposalId, created.id),
            eq(p.proposalEvents.eventType, "approved"),
          ),
        );
      expect(event.payload.selfApproved).toBe(true);
    });
    it("lets an administrator approve a version they created and submitted, recording it", async () => {
      const created = await generateProposal(db, admin, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const approved = await proposalAction(db, admin, created.id, {
        action: "approve",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(approved.status).toBe("approved");
      expect((await getProposal(db, admin, created.id)).status).toBe(
        "approved",
      );
      const [event] = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, tenantId),
            eq(p.proposalEvents.proposalId, created.id),
            eq(p.proposalEvents.eventType, "approved"),
          ),
        );
      expect(event.actorId).toBe(adminId);
      expect(event.payload.selfApproved).toBe(true);
      expect(event.payload.contentHash).toMatch(/^[0-9a-f]{64}$/);
    });
    it("explicitly revokes a shared preliminary proposal even without a preset snapshot expiration", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      const before = await getProposal(db, manager, created.id);
      expect(before.document.expiresAt).toBeNull();
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, reviewer, created.id, {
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
        });
        await proposalAction(db, manager, created.id, {
          action: "submit",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        await proposalAction(db, reviewer, created.id, {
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
    async function approvedProposal() {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, reviewer, created.id, {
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
      await proposalAction(db, reviewer, created.id, {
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
    it("returns an issued version's stored document to the customer exactly as stored, old wording included", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, reviewer, created.id, {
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
      const artifactBytes = async (kind: "pdf" | "html") => {
        const row = await customerProposalArtifact(db, token, kind);
        return {
          row,
          bytes: await readArtifactBytes(row, async () => storage),
        };
      };
      // A real version issued by the previous renderer (commit 9bd360b, renderer v5): its
      // PDF bytes and customer document, produced by that code and checked in unchanged.
      const fixture = join(process.cwd(), "tests/fixtures/proposal-v5");
      const v5 = JSON.parse(readFileSync(join(fixture, "v5.json"), "utf8")) as {
        rendererVersion: string;
        sha256: string;
        document: Record<string, unknown>;
      };
      const v5Pdf = new Uint8Array(readFileSync(join(fixture, "v5.pdf")));
      expect(await sha256Hex(v5Pdf)).toBe(v5.sha256);
      const htmlBefore = await artifactBytes("html");
      const v5Stored = await putArtifact(
        storage,
        tenantId,
        v5Pdf,
        "application/pdf",
        v5.sha256,
      );
      // Install it as this version's issued evidence (evidence triggers are bypassed only
      // inside this test transaction).
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx
          .update(p.proposalVersions)
          .set({ customerDocument: v5.document })
          .where(eq(p.proposalVersions.id, created.versionId));
        await tx
          .update(p.proposalArtifacts)
          .set({
            contentHash: v5.sha256,
            storageKey: v5Stored.key,
            byteSize: v5Stored.byteSize,
            rendererVersion: v5.rendererVersion,
          })
          .where(
            and(
              eq(p.proposalArtifacts.versionId, created.versionId),
              eq(p.proposalArtifacts.kind, "pdf"),
            ),
          );
      });
      const [row] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, created.versionId));
      const stored = row.customerDocument;
      expect(stored).toEqual(v5.document);
      const customer = await getCustomerProposal(db, token);
      expect(JSON.stringify(customer.document)).toBe(JSON.stringify(stored));
      expect(
        (await getProposal(db, manager, created.id, created.versionId))
          .document,
      ).toEqual(stored);
      // Download: the same v5 bytes, hash and renderer, through staff and customer paths.
      const pdf = await artifactBytes("pdf");
      expect(pdf.bytes).toEqual(v5Pdf);
      expect(await sha256Hex(pdf.bytes)).toBe(pdf.row.contentHash);
      expect(pdf.row.rendererVersion).toBe(
        "apex-proposal-vector-v5-project-site",
      );
      const served = await artifactResponse(pdf.row);
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(v5Pdf);
      const staffRow = await proposalArtifact(
        db,
        manager,
        created.id,
        created.versionId,
        "pdf",
      );
      expect(
        new Uint8Array(await (await artifactResponse(staffRow)).arrayBuffer()),
      ).toEqual(v5Pdf);
      // The old wording stays exactly as it was issued, technical footer included.
      const oldText = (await extractPdfPages(pdf.bytes)).join("\n");
      expect(oldText).toContain(`Snapshot ${String(stored.contentHash)}`);
      expect(oldText).toContain("PRIVATE PROPOSAL");
      expect((await artifactBytes("html")).bytes).toEqual(htmlBefore.bytes);
      // A revision shows the stored previous document, untouched, beside the new current one.
      // The stored version was priced, so its revision must be priced too.
      const revised = await generateProposal(db, manager, {
        opportunityId,
        proposalId: created.id,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual: verifiedManual(),
      });
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, reviewer, created.id, {
        action: "approve",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      const reshared = await proposalAction(db, manager, created.id, {
        action: "share",
        versionId: revised.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const next = await getCustomerProposal(
        db,
        new URL(reshared.reviewUrl!, "https://example.test").pathname
          .split("/")
          .pop()!,
      );
      expect(JSON.stringify(next.previousDocument)).toBe(
        JSON.stringify(stored),
      );
      expect(next.previousDocument).toEqual(v5.document);
      expect(next.document.version).toBe(2);
      expect(next.document.disclosures).toEqual([
        "Customer acknowledgment is not a signed construction contract. No schedule or contractual execution is implied.",
      ]);
    });
    it("keeps an already issued Ready version with an open or uncounted allowance usable, with its stored receipt", async () => {
      const created = await generateProposal(db, manager, {
        opportunityId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual: verifiedManual(),
      });
      expect(created.readiness).toBe("Ready");
      // Rewrite it as a version issued before the allowance rule: Ready, yet its allowance
      // note is the placeholder and its allowance line is not counted.
      const [row] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, created.versionId));
      const snapshot = structuredClone(row.snapshot) as {
        source: {
          scope: { allowances: { qualification: string }[] };
          financial: {
            value: { lines: { kind: string; reimbursable: boolean }[] };
          };
        };
        validationReceipt: { state: string };
      };
      snapshot.source.scope.allowances[0].qualification =
        "The qualification for this allowance has not been entered yet.";
      snapshot.source.financial.value.lines.find(
        (line) => line.kind === "allowance",
      )!.reimbursable = false;
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx
          .update(p.proposalVersions)
          .set({ snapshot })
          .where(eq(p.proposalVersions.id, created.versionId));
      });
      const detail = await getProposal(
        db,
        manager,
        created.id,
        created.versionId,
      );
      expect(detail.validation.state).toBe("Ready");
      expect(detail.readiness).toBe("Ready");
      await proposalAction(db, manager, created.id, {
        action: "submit",
        versionId: created.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, reviewer, created.id, {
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
        { label: "Estimate for your project", amountMinor: 143000 },
      ]);
      expect(JSON.stringify(detail.document)).not.toContain("CONFIDENTIAL");
      expect(JSON.stringify(detail.document)).not.toContain("Builder fee");
      expect(JSON.stringify(detail.document)).not.toContain("APEX fee");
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
        .set({
          customerId: reassignedCustomerId,
          propertyId: reassignedPropertyId,
        })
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
          .set({ customerId, propertyId })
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
      await proposalAction(db, reviewer, first.id, {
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
        proposalAction(db, manager, first.id, {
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
      await proposalAction(db, reviewer, first.id, {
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
      });
      await proposalAction(db, outsider, otherProposal.id, {
        action: "submit",
        versionId: otherProposal.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, otherReviewer, otherProposal.id, {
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
      await proposalAction(db, reviewer, created.id, {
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
