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
    const adminId = crypto.randomUUID();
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
    const admin: Context = { tenantId, userId: adminId, role: "admin" };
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
        {
          id: adminId,
          name: "CO Admin",
          email: `${adminId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: creatorId, role: "member" },
        { tenantId, userId: approverId, role: "manager" },
        { tenantId, userId: adminId, role: "admin" },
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
            sql`${s.user.id} in (${managerId},${creatorId},${approverId},${otherManagerId},${adminId})`,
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

    /** A change order created by `creatorCtx` and sent to internal review. */
    async function inReview(creatorCtx: Context, reason: string) {
      const draft = await create(creatorCtx, executedContractId, {
        idempotencyKey: crypto.randomUUID(),
        reason,
        lines: LINES,
      });
      return changeOrderAction(db, creatorCtx, draft.id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: draft.lockVersion,
        action: "transition",
        to: "internal-review",
      });
    }

    const approve = (context: Context, id: string, lockVersion: number) =>
      changeOrderAction(db, context, id, {
        idempotencyKey: crypto.randomUUID(),
        expectedLockVersion: lockVersion,
        action: "transition",
        to: "approved",
      });

    const storedFlag = async (id: string) => {
      const [row] = await db
        .select({
          selfApproved: c.changeOrders.selfApproved,
          approvedBy: c.changeOrders.approvedBy,
        })
        .from(c.changeOrders)
        .where(eq(c.changeOrders.id, id));
      return row;
    };

    it("lets an administrator approve their own change order and records it", async () => {
      const review = await inReview(admin, "Admin-created change order");
      const approved = await approve(admin, review.id, review.lockVersion);
      expect(approved.state).toBe("approved");
      expect(approved.approvedBy).toBe(adminId);
      expect(approved.selfApproved).toBe(true);
      expect(await storedFlag(review.id)).toEqual({
        selfApproved: true,
        approvedBy: adminId,
      });
      const listed = await listChangeOrders(db, admin, executedContractId);
      expect(
        listed.changeOrders.find((order) => order.id === review.id)
          ?.selfApproved,
      ).toBe(true);
    });

    it("refuses a manager approving their own change order", async () => {
      const review = await inReview(approver, "Manager-created change order");
      const error = await rejection(() =>
        approve(approver, review.id, review.lockVersion),
      );
      expect(error).toBeInstanceOf(ChangeOrderError);
      expect(status(error)).toBe(422);
      expect((error as Error).message).toMatch(/Separation of duties/);
      expect(await storedFlag(review.id)).toEqual({
        selfApproved: false,
        approvedBy: null,
      });
    });

    it("does not flag an approval by someone other than the creator", async () => {
      const review = await inReview(creator, "Member-created change order");
      const approved = await approve(admin, review.id, review.lockVersion);
      expect(approved.selfApproved).toBe(false);
      expect((await storedFlag(review.id))?.selfApproved).toBe(false);
    });

    /** The database's own message for a rejected write. */
    async function dbRefusal(run: PromiseLike<unknown>): Promise<string> {
      try {
        await run;
      } catch (error) {
        const cause = (error as { cause?: unknown }).cause;
        return `${(error as Error).message} ${(cause as Error | undefined)?.message ?? ""}`;
      }
      throw new Error("Expected the database to refuse the write");
    }

    it("rejects a self-approval flag the database cannot justify", async () => {
      const managerOwn = await inReview(approver, "Manager direct SQL");
      const memberOwn = await inReview(creator, "Member direct SQL");
      // A manager cannot be recorded as a self-approver, whatever the writer.
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({
              state: "approved",
              approvedBy: approverId,
              selfApproved: true,
            })
            .where(eq(c.changeOrders.id, managerOwn.id)),
        ),
      ).toMatch(/administrator/);
      // Nor can a plain member.
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({
              state: "approved",
              approvedBy: creatorId,
              selfApproved: true,
            })
            .where(eq(c.changeOrders.id, memberOwn.id)),
        ),
      ).toMatch(/administrator/);
      // The flag cannot sit on an approval by a different person.
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({ state: "approved", approvedBy: adminId, selfApproved: true })
            .where(eq(c.changeOrders.id, memberOwn.id)),
        ),
      ).toMatch(/change_order_self_approved_own/);
      // Without the flag, approving one's own change order is still refused.
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({ state: "approved", approvedBy: approverId })
            .where(eq(c.changeOrders.id, managerOwn.id)),
        ),
      ).toMatch(/change_order_approver_distinct/);
      // A temporary table named like the membership table cannot vouch for a
      // manager: the guard reads public.memberships.
      expect(
        await dbRefusal(
          db.transaction(async (tx) => {
            await tx.execute(
              sql`create temp table memberships (tenant_id uuid, user_id text, role text) on commit drop`,
            );
            await tx.execute(
              sql`insert into pg_temp.memberships values (${tenantId}, ${approverId}, 'admin')`,
            );
            await tx
              .update(c.changeOrders)
              .set({
                state: "approved",
                approvedBy: approverId,
                selfApproved: true,
              })
              .where(eq(c.changeOrders.id, managerOwn.id));
          }),
        ),
      ).toMatch(/administrator/);
      for (const row of [managerOwn, memberOwn])
        expect(await storedFlag(row.id)).toEqual({
          selfApproved: false,
          approvedBy: null,
        });
    });

    it("refuses a self-approval flag on a change order that is not approved", async () => {
      const review = await inReview(admin, "Admin flag before approval");
      // An administrator's own row still in review cannot carry the flag, so a
      // later demotion cannot ride on an approval that never happened.
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({ approvedBy: adminId, selfApproved: true })
            .where(eq(c.changeOrders.id, review.id)),
        ),
      ).toMatch(/only by approving/);
      // Nor can the flag be established by any move other than approving.
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({ state: "voided", approvedBy: adminId, selfApproved: true })
            .where(eq(c.changeOrders.id, review.id)),
        ),
      ).toMatch(/only by approving/);
      // A draft that never went through internal review cannot become a
      // self-approved change order either.
      const draft = await create(admin, executedContractId, {
        idempotencyKey: crypto.randomUUID(),
        reason: "Admin draft skipping review",
        lines: LINES,
      });
      expect(
        await dbRefusal(
          db
            .update(c.changeOrders)
            .set({ state: "approved", approvedBy: adminId, selfApproved: true })
            .where(eq(c.changeOrders.id, draft.id)),
        ),
      ).toMatch(/only by approving/);
      expect(await storedFlag(draft.id)).toEqual({
        selfApproved: false,
        approvedBy: null,
      });
      expect(await storedFlag(review.id)).toEqual({
        selfApproved: false,
        approvedBy: null,
      });
    });

    it("keeps a self-approval valid after the administrator is demoted", async () => {
      const review = await inReview(admin, "Admin self-approval then demotion");
      const approved = await approve(admin, review.id, review.lockVersion);
      expect(approved.selfApproved).toBe(true);
      // Replaying the same approve request answers with the recorded flag.
      const replay = await approve(admin, review.id, review.lockVersion);
      expect(replay.selfApproved).toBe(true);
      expect(replay.lockVersion).toBe(approved.lockVersion);

      const setRole = (role: string) =>
        db
          .update(s.memberships)
          .set({ role })
          .where(
            sql`${s.memberships.tenantId} = ${tenantId} and ${s.memberships.userId} = ${adminId}`,
          );
      const totalBefore = (
        await listChangeOrders(db, manager, executedContractId)
      ).revisedTotal.amountMinor;
      await setRole("manager");
      try {
        const accepted = await changeOrderAction(
          db,
          { tenantId, userId: adminId, role: "manager" },
          review.id,
          {
            idempotencyKey: crypto.randomUUID(),
            expectedLockVersion: approved.lockVersion,
            action: "transition",
            to: "customer-accepted",
            customerAcceptance: {
              signerName: "Fictional Homeowner",
              acceptedAt: "2020-01-01T00:00:00Z",
              contentHash: approved.contentHash as string,
            },
          },
        );
        expect(accepted.state).toBe("customer-accepted");
        expect(accepted.selfApproved).toBe(true);
        expect(await storedFlag(review.id)).toEqual({
          selfApproved: true,
          approvedBy: adminId,
        });
        const milestones = await db
          .select({ sequence: c.billingMilestones.sequence })
          .from(c.billingMilestones)
          .where(eq(c.billingMilestones.changeOrderId, review.id));
        expect(milestones).toEqual([{ sequence: 1000 + approved.sequence }]);
        const listed = await listChangeOrders(db, manager, executedContractId);
        expect(listed.revisedTotal).toEqual({
          currency: "USD",
          amountMinor: totalBefore + approved.delta.amountMinor,
        });
      } finally {
        await setRole("admin");
      }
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
      expect(draftB.sequence).toBe(draftA.sequence + 1);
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
