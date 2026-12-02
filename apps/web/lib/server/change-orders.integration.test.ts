import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq, sql } from "drizzle-orm";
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
    amountMinor: 125_000,
  },
  {
    id: "line-decking-credit",
    description: "Credit unused decking",
    kind: "credit" as const,
    amountMinor: 25_000,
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

function status(error: unknown): number {
  return changeOrderErrorResponse(error).status;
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

    const create = (
      context: Context,
      contractId: string,
      body: Record<string, unknown>,
    ) => createChangeOrder(db, context, contractId, body);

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
      // Base billing schedules occupy sequences 1..n. A change-order milestone
      // must never collide with one of these.
      await db.insert(c.billingMilestones).values([
        {
          id: crypto.randomUUID(),
          tenantId,
          contractId: executedContractId,
          sequence: 1,
          kind: "deposit",
          label: "Deposit",
          amountMinor: 150_000,
          currency: "USD",
          trigger: { type: "contract-executed" },
        },
        {
          id: crypto.randomUUID(),
          tenantId,
          contractId: executedContractId,
          sequence: 2,
          kind: "progress",
          label: "Progress",
          amountMinor: 200_000,
          currency: "USD",
          trigger: { type: "substantial-completion" },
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
        create(manager, pendingContractId, {
          idempotencyKey: crypto.randomUUID(),
          reason: "Scope change before signature",
          lines: LINES,
        }),
      );
      expect(error).toBeInstanceOf(ChangeOrderError);
      expect(status(error)).toBe(422);
      const rows = await db
        .select({ id: c.changeOrders.id })
        .from(c.changeOrders)
        .where(eq(c.changeOrders.tenantId, tenantId));
      expect(rows).toHaveLength(0);
    });

    it("creates a draft, persists the idempotency key and replays it", async () => {
      const key = crypto.randomUUID();
      const created = await create(creator, executedContractId, {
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

      // The key and the body digest are durable, not merely derived in memory.
      const [stored] = await db
        .select()
        .from(c.changeOrders)
        .where(eq(c.changeOrders.id, created.id));
      expect(stored?.idempotencyKey).toBe(key);
      expect(stored?.requestHash).toMatch(/^[a-f0-9]{64}$/);
      const requestHash = stored?.requestHash;

      const replayed = await create(creator, executedContractId, {
        idempotencyKey: key,
        reason: "Customer added a water feature",
        lines: LINES,
      });
      expect(replayed.id).toBe(created.id);

      const [replayedRow] = await db
        .select()
        .from(c.changeOrders)
        .where(eq(c.changeOrders.id, created.id));
      expect(replayedRow?.requestHash).toBe(requestHash);

      const conflict = await rejection(() =>
        create(creator, executedContractId, {
          idempotencyKey: key,
          reason: "A different reason",
          lines: LINES,
        }),
      );
      expect(status(conflict)).toBe(409);

      const lineConflict = await rejection(() =>
        create(creator, executedContractId, {
          idempotencyKey: key,
          reason: "Customer added a water feature",
          lines: [{ ...LINES[0], amountMinor: 999_999 }, LINES[1]],
        }),
      );
      expect(status(lineConflict)).toBe(409);

      // The same key in the same tenant may not address a second contract.
      const contractConflict = await rejection(() =>
        create(creator, pendingContractId, {
          idempotencyKey: key,
          reason: "Customer added a water feature",
          lines: LINES,
        }),
      );
      expect(status(contractConflict)).toBe(409);
    });

    it("rejects duplicate line ids and non-positive amounts as 422", async () => {
      const duplicate = await rejection(() =>
        create(creator, executedContractId, {
          idempotencyKey: crypto.randomUUID(),
          reason: "Duplicate line identity",
          lines: [LINES[0], { ...LINES[1], id: LINES[0].id }],
        }),
      );
      expect(status(duplicate)).toBe(422);
      expect(status(duplicate)).not.toBe(503);

      const zero = await rejection(() =>
        create(creator, executedContractId, {
          idempotencyKey: crypto.randomUUID(),
          reason: "Zero amount",
          lines: [{ ...LINES[0], amountMinor: 0 }],
        }),
      );
      expect(status(zero)).toBe(422);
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
      expect(status(lineEdit)).toBe(422);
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
      const own = await create(manager, executedContractId, {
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
      });
      expect(review.state).toBe("internal-review");

      const error = await rejection(() =>
        changeOrderAction(db, manager, own.id, {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: review.lockVersion,
          action: "transition",
          to: "approved",
        }),
      );
      expect(error).toBeInstanceOf(ChangeOrderError);
      expect(status(error)).toBe(422);
      expect((error as Error).message).toMatch(/Separation of duties/);
    });

    it("forbids a member from accepting a change order", async () => {
      const target = await create(creator, executedContractId, {
        idempotencyKey: crypto.randomUUID(),
        reason: "Member cannot accept this",
        lines: LINES,
      });
      expect(target.sequence).toBe(3);
      const review = await changeOrderAction(db, creator, target.id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: target.lockVersion,
        action: "transition",
        to: "internal-review",
      });
      const approved = await changeOrderAction(db, approver, target.id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: review.lockVersion,
        action: "transition",
        to: "approved",
      });
      const denied = await rejection(() =>
        changeOrderAction(db, creator, target.id, {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: approved.lockVersion,
          action: "transition",
          to: "customer-accepted",
          customerAcceptance: {
            signerName: "Fictional Homeowner",
            acceptedAt: "2020-01-01T00:00:00Z",
            contentHash: approved.contentHash as string,
          },
        }),
      );
      expect(status(denied)).toBe(403);
      const milestones = await db
        .select({ id: c.billingMilestones.id })
        .from(c.billingMilestones)
        .where(eq(c.billingMilestones.changeOrderId, target.id));
      expect(milestones).toHaveLength(0);
    });

    it("drives draft to customer acceptance and uses a non-colliding milestone sequence", async () => {
      const review = await changeOrderAction(db, creator, memberChangeOrderId, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: 2,
        action: "transition",
        to: "internal-review",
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
        },
      );
      expect(approved.state).toBe("approved");
      expect(approved.approvedBy).toBe(approverId);
      expect(approved.contentHash).toMatch(/^[a-f0-9]{64}$/);

      // A stale client-supplied `now` must be ignored; the acceptance instant is
      // in the past, so only the server clock lets this transition succeed.
      const accepted = await changeOrderAction(
        db,
        approver,
        memberChangeOrderId,
        {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: approved.lockVersion,
          action: "transition",
          to: "customer-accepted",
          now: "2000-01-01T00:00:00Z",
          customerAcceptance: {
            signerName: "Fictional Homeowner",
            acceptedAt: "2020-01-01T00:00:00Z",
            contentHash: approved.contentHash as string,
          },
        },
      );
      expect(accepted.state).toBe("customer-accepted");
      expect(accepted.customerAcceptance).toEqual({
        signerName: "Fictional Homeowner",
        acceptedAt: "2020-01-01T00:00:00.000Z",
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
      // Sequence 1 belongs to the base schedule; the change order claims 1001.
      expect(milestones[0]?.sequence).toBe(1001);
      expect(milestones[0]?.trigger).toEqual({
        type: "change-order-accepted",
        changeOrderId: memberChangeOrderId,
      });

      const contractMilestones = await db
        .select({ sequence: c.billingMilestones.sequence })
        .from(c.billingMilestones)
        .where(eq(c.billingMilestones.contractId, executedContractId))
        .orderBy(asc(c.billingMilestones.sequence));
      expect(contractMilestones.map((entry) => entry.sequence)).toEqual([
        1, 2, 1001,
      ]);

      const listed = await listChangeOrders(db, manager, executedContractId);
      expect(listed.originalTotal.amountMinor).toBe(500_000);
      expect(listed.revisedTotal).toEqual({
        currency: "USD",
        amountMinor: 600_000,
      });
      // Earlier tests in this file created change orders 1-3 on this contract.
      expect(listed.changeOrders.map((entry) => entry.sequence)).toEqual([
        1, 2, 3,
      ]);

      // Managers see who created and approved an order by name; a member gets
      // no more than the ids they always had.
      const named = listed.changeOrders.find(
        (entry) => entry.id === memberChangeOrderId,
      );
      expect(named).toMatchObject({
        createdBy: creatorId,
        createdByName: "CO Creator",
        approvedBy: approverId,
        approvedByName: "CO Approver",
      });
      const asMember = await listChangeOrders(db, creator, executedContractId);
      for (const entry of asMember.changeOrders) {
        expect(entry.createdByName).toBeNull();
        expect(entry.approvedByName).toBeNull();
      }
      expect(
        asMember.changeOrders.find((entry) => entry.id === memberChangeOrderId)
          ?.createdBy,
      ).toBe(creatorId);
    });

    it("stops transitions on a voided contract except close-out states", async () => {
      const draftA = await create(creator, executedContractId, {
        idempotencyKey: crypto.randomUUID(),
        reason: "Voided contract draft A",
        lines: LINES,
      });
      const draftB = await create(creator, executedContractId, {
        idempotencyKey: crypto.randomUUID(),
        reason: "Voided contract draft B",
        lines: LINES,
      });
      expect([draftA.sequence, draftB.sequence]).toEqual([4, 5]);
      const reviewB = await changeOrderAction(db, creator, draftB.id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: draftB.lockVersion,
        action: "transition",
        to: "internal-review",
      });

      await db
        .update(c.contracts)
        .set({
          state: "voided",
          voidedAt: new Date("2026-11-28T00:00:00Z"),
          voidReason: "Customer cancelled before construction began",
          voidedBy: approverId,
        })
        .where(eq(c.contracts.id, executedContractId));

      const blockedDraft = await rejection(() =>
        changeOrderAction(db, creator, draftA.id, {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: draftA.lockVersion,
          action: "transition",
          to: "internal-review",
        }),
      );
      expect(status(blockedDraft)).toBe(422);

      const blockedApproval = await rejection(() =>
        changeOrderAction(db, manager, draftB.id, {
          idempotencyKey: crypto.randomUUID(),
          expectedLockVersion: reviewB.lockVersion,
          action: "transition",
          to: "approved",
        }),
      );
      expect(status(blockedApproval)).toBe(422);

      const rejected = await changeOrderAction(db, manager, draftB.id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: reviewB.lockVersion,
        action: "transition",
        to: "rejected",
      });
      expect(rejected.state).toBe("rejected");
    });

    it("hides change orders from another tenant", async () => {
      expect(
        status(
          await rejection(() =>
            getChangeOrder(db, outsider, memberChangeOrderId),
          ),
        ),
      ).toBe(404);
      expect(
        status(
          await rejection(() =>
            listChangeOrders(db, outsider, executedContractId),
          ),
        ),
      ).toBe(404);
    });
  },
);
