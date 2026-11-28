import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as c from "../../../../packages/database/src/schema-contracts";
import { ChangeOrderError } from "../../../../packages/domain/src/change-order";
import { getDatabase, closeDatabase, type Database } from "./db";
import {
  changeOrderAction,
  changeOrderErrorResponse,
  createChangeOrder,
  getChangeOrder,
  listChangeOrders,
} from "./change-orders";
import type { Context } from "./operations";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

const LINES = [
  {
    id: "line-water-feature",
    description: "Add a water feature",
    kind: "add" as const,
    amount: { currency: "USD" as const, amountMinor: 125_000 },
  },
  {
    id: "line-decking-credit",
    description: "Credit unused decking",
    kind: "credit" as const,
    amount: { currency: "USD" as const, amountMinor: 25_000 },
  },
];

/** Captures a rejection so the mapped HTTP status can be asserted. */
async function rejection(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to be rejected");
}

describe.skipIf(!process.env.DATABASE_URL)(
  "Change-order PostgreSQL workflow and evidence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID();
    const otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID();
    const creatorId = crypto.randomUUID();
    const approverId = crypto.randomUUID();
    const otherManagerId = crypto.randomUUID();
    const executedContractId = crypto.randomUUID();
    const pendingContractId = crypto.randomUUID();
    const executedProposalId = crypto.randomUUID();
    const pendingProposalId = crypto.randomUUID();
    const executedVersionId = crypto.randomUUID();
    const pendingVersionId = crypto.randomUUID();
    const executedOpportunityId = crypto.randomUUID();
    const pendingOpportunityId = crypto.randomUUID();

    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const creator: Context = { tenantId, userId: creatorId, role: "member" };
    const approver: Context = {
      tenantId,
      userId: approverId,
      role: "manager",
    };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };

    let memberChangeOrderId: string;

    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Change order acceptance" },
        { id: otherTenant, name: "Other change order acceptance" },
      ]);
      await db.insert(s.user).values([
        {
          id: managerId,
          name: "CO Manager",
          email: `${managerId}@example.test`,
        },
        {
          id: creatorId,
          name: "CO Creator",
          email: `${creatorId}@example.test`,
        },
        {
          id: approverId,
          name: "CO Approver",
          email: `${approverId}@example.test`,
        },
        {
          id: otherManagerId,
          name: "Other CO Manager",
          email: `${otherManagerId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: creatorId, role: "member" },
        { tenantId, userId: approverId, role: "manager" },
        { tenantId: otherTenant, userId: otherManagerId, role: "manager" },
      ]);
      await db.insert(s.leads).values([
        {
          id: executedOpportunityId,
          tenantId,
          name: "Executed contract opportunity",
          email: "executed@example.test",
          division: "designer-pools",
          details: "Fixture for change-order tests",
          source: "test",
        },
        {
          id: pendingOpportunityId,
          tenantId,
          name: "Pending contract opportunity",
          email: "pending@example.test",
          division: "designer-pools",
          details: "Fixture for a non-executed contract",
          source: "test",
        },
      ]);
      await db.insert(p.proposals).values([
        {
          id: executedProposalId,
          tenantId,
          opportunityId: executedOpportunityId,
          createdBy: managerId,
        },
        {
          id: pendingProposalId,
          tenantId,
          opportunityId: pendingOpportunityId,
          createdBy: managerId,
        },
      ]);
      await db.insert(p.proposalVersions).values([
        {
          id: executedVersionId,
          tenantId,
          proposalId: executedProposalId,
          version: 1,
          snapshot: {},
          customerDocument: {},
          contentHash: HASH_A,
          readiness: "ready",
          createdBy: managerId,
        },
        {
          id: pendingVersionId,
          tenantId,
          proposalId: pendingProposalId,
          version: 1,
          snapshot: {},
          customerDocument: {},
          contentHash: HASH_B,
          readiness: "ready",
          createdBy: managerId,
        },
      ]);
      await db.insert(c.contracts).values([
        {
          id: executedContractId,
          tenantId,
          proposalId: executedProposalId,
          versionId: executedVersionId,
          contentHash: HASH_A,
          totalMinor: 500_000,
          currency: "USD",
          termsRevision: "terms-1",
          state: "executed",
          executedAt: new Date("2026-11-01T12:00:00Z"),
          createdBy: managerId,
        },
        {
          id: pendingContractId,
          tenantId,
          proposalId: pendingProposalId,
          versionId: pendingVersionId,
          contentHash: HASH_B,
          totalMinor: 400_000,
          currency: "USD",
          termsRevision: "terms-1",
          state: "pending-signature",
          createdBy: managerId,
        },
      ]);
    });

    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          c.billingMilestones,
          c.changeOrderLines,
          c.changeOrders,
          c.contractAcceptances,
          c.contracts,
          p.proposalVersions,
          p.proposals,
          s.leads,
          s.memberships,
        ])
          await tx
            .delete(table)
            .where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.user)
          .where(
            sql`${s.user.id} in (${managerId},${creatorId},${approverId},${otherManagerId})`,
          );
        await tx
          .delete(s.tenants)
          .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
      });
      await closeDatabase();
    });

    it("refuses a change order on a contract that is not executed", async () => {
      const error = await rejection(() =>
        createChangeOrder(db, manager, pendingContractId, {
          idempotencyKey: crypto.randomUUID(),
          reason: "Scope change before signature",
          lines: LINES,
        }),
      );
      expect(error).toBeInstanceOf(ChangeOrderError);
      expect(changeOrderErrorResponse(error).status).toBe(422);
      const rows = await db
        .select({ id: c.changeOrders.id })
        .from(c.changeOrders)
        .where(eq(c.changeOrders.tenantId, tenantId));
      expect(rows).toHaveLength(0);
    });

    it("lets any role create a draft and replays the same idempotency key", async () => {
      const key = crypto.randomUUID();
      const created = await createChangeOrder(db, creator, executedContractId, {
        idempotencyKey: key,
        reason: "Customer added a water feature",
        lines: LINES,
      });
      memberChangeOrderId = created.id;
      expect(created.state).toBe("draft");
      expect(created.sequence).toBe(1);
      expect(created.createdBy).toBe(creatorId);
      expect(created.lockVersion).toBe(1);
      expect(created.delta).toEqual({ currency: "USD", amountMinor: 100_000 });
      expect(created.lines).toHaveLength(2);

      const replayed = await createChangeOrder(
        db,
        creator,
        executedContractId,
        {
          idempotencyKey: key,
          reason: "Customer added a water feature",
          lines: LINES,
        },
      );
      expect(replayed.id).toBe(created.id);

      const conflict = await rejection(() =>
        createChangeOrder(db, creator, executedContractId, {
          idempotencyKey: key,
          reason: "A different reason",
          lines: LINES,
        }),
      );
      expect(changeOrderErrorResponse(conflict).status).toBe(409);
    });

    it("fixes lines once created and allows a draft reason edit", async () => {
      const lineEdit = await rejection(() =>
        changeOrderAction(db, manager, memberChangeOrderId, {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: 1,
          action: "edit",
          lines: [LINES[0]],
        }),
      );
      expect(changeOrderErrorResponse(lineEdit).status).toBe(422);
      expect((lineEdit as Error).message).toMatch(/Lines are fixed/);

      const edited = await changeOrderAction(db, manager, memberChangeOrderId, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: 1,
        action: "edit",
        reason: "Customer added a water feature and removed decking",
      });
      expect(edited.reason).toBe(
        "Customer added a water feature and removed decking",
      );
      expect(edited.lockVersion).toBe(2);
      expect(edited.lines).toHaveLength(2);
    });

    it("rejects a creator approving their own change order", async () => {
      const own = await createChangeOrder(db, manager, executedContractId, {
        idempotencyKey: crypto.randomUUID(),
        reason: "Manager-created draft",
        lines: LINES,
      });
      expect(own.sequence).toBe(2);
      const review = await changeOrderAction(db, manager, own.id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: own.lockVersion,
        action: "transition",
        to: "internal-review",
        now: "2026-11-28T10:00:00Z",
      });
      expect(review.state).toBe("internal-review");

      const error = await rejection(() =>
        changeOrderAction(db, manager, own.id, {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: review.lockVersion,
          action: "transition",
          to: "approved",
          now: "2026-11-28T10:05:00Z",
        }),
      );
      expect(error).toBeInstanceOf(ChangeOrderError);
      expect(changeOrderErrorResponse(error).status).toBe(422);
      expect((error as Error).message).toMatch(/Separation of duties/);
    });

    it("drives draft to customer acceptance and issues a billing milestone", async () => {
      const review = await changeOrderAction(db, creator, memberChangeOrderId, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: 2,
        action: "transition",
        to: "internal-review",
        now: "2026-11-28T11:00:00Z",
      });
      expect(review.state).toBe("internal-review");

      const approved = await changeOrderAction(
        db,
        approver,
        memberChangeOrderId,
        {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: review.lockVersion,
          action: "transition",
          to: "approved",
          now: "2026-11-28T11:30:00Z",
        },
      );
      expect(approved.state).toBe("approved");
      expect(approved.approvedBy).toBe(approverId);
      expect(approved.contentHash).toMatch(/^[a-f0-9]{64}$/);

      const accepted = await changeOrderAction(
        db,
        approver,
        memberChangeOrderId,
        {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: approved.lockVersion,
          action: "transition",
          to: "customer-accepted",
          now: "2026-11-28T12:00:00Z",
          customerAcceptance: {
            signerName: "Fictional Homeowner",
            acceptedAt: "2026-11-28T11:59:00Z",
            contentHash: approved.contentHash as string,
          },
        },
      );
      expect(accepted.state).toBe("customer-accepted");
      expect(accepted.customerAcceptance).toEqual({
        signerName: "Fictional Homeowner",
        acceptedAt: "2026-11-28T11:59:00.000Z",
        contentHash: approved.contentHash,
      });

      const milestones = await db
        .select()
        .from(c.billingMilestones)
        .where(eq(c.billingMilestones.changeOrderId, memberChangeOrderId));
      expect(milestones).toHaveLength(1);
      expect(milestones[0]?.kind).toBe("change-order");
      expect(milestones[0]?.amountMinor).toBe(100_000);
      expect(milestones[0]?.currency).toBe("USD");
      expect(milestones[0]?.sequence).toBe(1);
      expect(milestones[0]?.trigger).toEqual({
        type: "change-order-accepted",
        changeOrderId: memberChangeOrderId,
      });

      const listed = await listChangeOrders(db, manager, executedContractId);
      expect(listed.originalTotal.amountMinor).toBe(500_000);
      expect(listed.revisedTotal).toEqual({
        currency: "USD",
        amountMinor: 600_000,
      });
      expect(listed.changeOrders.map((entry) => entry.sequence)).toEqual([
        1, 2,
      ]);
    });

    it("hides change orders from another tenant", async () => {
      expect(
        changeOrderErrorResponse(
          await rejection(() =>
            getChangeOrder(db, outsider, memberChangeOrderId),
          ),
        ).status,
      ).toBe(404);
      expect(
        changeOrderErrorResponse(
          await rejection(() =>
            listChangeOrders(db, outsider, executedContractId),
          ),
        ).status,
      ).toBe(404);
    });
  },
);
