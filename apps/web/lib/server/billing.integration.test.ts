import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as c from "../../../../packages/database/src/schema-contracts";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import { getDatabase, closeDatabase, type Database } from "./db";
import { getAccountingPort } from "./accounting-runtime";
import { FakeAccountingAdapter } from "../../../../packages/domain/src/accounting-port";
import type { BillingTerm } from "../../../../packages/domain/src/billing";
import {
  billingErrorResponse,
  billingMilestoneAction,
  createBillingSchedule,
  getContractBilling,
} from "./billing";
import type { Context } from "./operations";

const EXECUTED_AT = new Date("2026-11-01T00:00:00.000Z");

function requireMilestone<T extends { kind: string }>(
  milestones: readonly T[],
  kind: string,
): T {
  const found = milestones.find((milestone) => milestone.kind === kind);
  if (found === undefined) throw new Error(`Expected a ${kind} milestone`);
  return found;
}

async function rejectionStatus(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
  } catch (error) {
    return billingErrorResponse(error).status;
  }
  throw new Error("Expected the billing call to be rejected");
}

const terms: readonly BillingTerm[] = [
  {
    id: "deposit",
    kind: "deposit",
    label: "Deposit",
    basis: { type: "percent", bps: 3000 },
    trigger: { type: "contract-executed" },
  },
  {
    id: "progress",
    kind: "progress",
    label: "Shell complete",
    basis: { type: "percent", bps: 4000 },
    trigger: { type: "milestone-complete", projectMilestoneId: "pm-shell" },
  },
  {
    id: "final",
    kind: "final",
    label: "Final payment",
    basis: { type: "percent", bps: 3000 },
    trigger: { type: "substantial-completion" },
  },
];

describe("accounting runtime selection", () => {
  it("returns no port unless fake mode is explicitly configured", () => {
    const saved = process.env.APEX_ACCOUNTING_MODE;
    try {
      delete process.env.APEX_ACCOUNTING_MODE;
      expect(getAccountingPort()).toBeNull();
      process.env.APEX_ACCOUNTING_MODE = "fake";
      expect(getAccountingPort()).toBeInstanceOf(FakeAccountingAdapter);
    } finally {
      if (saved === undefined) delete process.env.APEX_ACCOUNTING_MODE;
      else process.env.APEX_ACCOUNTING_MODE = saved;
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  "Billing schedule and external accounting evidence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID();
    const managerId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const customerId = crypto.randomUUID();
    const opportunityId = crypto.randomUUID();
    const proposalId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const contractId = crypto.randomUUID();
    const pendingProposalId = crypto.randomUUID();
    const pendingVersionId = crypto.randomUUID();
    const pendingContractId = crypto.randomUUID();
    const queuedProposalId = crypto.randomUUID();
    const queuedVersionId = crypto.randomUUID();
    const queuedContractId = crypto.randomUUID();
    const changeOrderProposalId = crypto.randomUUID();
    const changeOrderVersionId = crypto.randomUUID();
    const changeOrderContractId = crypto.randomUUID();
    const changeOrderMilestoneId = crypto.randomUUID();
    const creditMilestoneId = crypto.randomUUID();
    const eligibilityProposalId = crypto.randomUUID();
    const eligibilityVersionId = crypto.randomUUID();
    const eligibilityContractId = crypto.randomUUID();
    const eligibilityProjectId = crypto.randomUUID();
    const eligibilityJobId = crypto.randomUUID();
    const eligibilityMilestoneId = crypto.randomUUID();
    const retryProposalId = crypto.randomUUID();
    const retryVersionId = crypto.randomUUID();
    const retryContractId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const member: Context = { tenantId, userId: memberId, role: "member" };
    const savedMode = process.env.APEX_ACCOUNTING_MODE;

    async function insertContractVersion(
      proposal: string,
      version: string,
      contract: string,
      state: "pending-signature" | "executed",
    ) {
      await db.insert(p.proposalVersions).values({
        id: version,
        tenantId,
        proposalId: proposal,
        version: 1,
        snapshot: {},
        customerDocument: {},
        contentHash: "a".repeat(64),
        readiness: "ready",
        createdBy: managerId,
      });
      await db.insert(c.contracts).values({
        id: contract,
        tenantId,
        proposalId: proposal,
        versionId: version,
        contentHash: "b".repeat(64),
        totalMinor: 1_000_000,
        currency: "USD",
        termsRevision: "rev-1",
        state,
        executedAt: state === "executed" ? EXECUTED_AT : null,
        createdBy: managerId,
      });
    }

    beforeAll(async () => {
      process.env.APEX_ACCOUNTING_MODE = "fake";
      db = await getDatabase();
      await db.insert(s.tenants).values({ id: tenantId, name: "Billing" });
      await db.insert(s.user).values([
        {
          id: managerId,
          name: "Billing Manager",
          email: `${managerId}@example.test`,
        },
        {
          id: memberId,
          name: "Billing Member",
          email: `${memberId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: memberId, role: "member" },
      ]);
      await db.insert(s.customers).values({
        id: customerId,
        tenantId,
        name: "Fictional billing customer",
      });
      await db.insert(s.leads).values({
        id: opportunityId,
        customerId,
        tenantId,
        name: "Fictional billing opportunity",
        email: "billing@example.test",
        division: "designer-pools",
        details: "Billing integration fixture",
        source: "test",
      });
      for (const proposal of [
        proposalId,
        pendingProposalId,
        queuedProposalId,
        changeOrderProposalId,
        eligibilityProposalId,
        retryProposalId,
      ])
        await db.insert(p.proposals).values({
          id: proposal,
          tenantId,
          opportunityId,
          customerId,
          status: "accepted",
          createdBy: managerId,
        });
      await insertContractVersion(
        proposalId,
        versionId,
        contractId,
        "executed",
      );
      await insertContractVersion(
        pendingProposalId,
        pendingVersionId,
        pendingContractId,
        "pending-signature",
      );
      await insertContractVersion(
        queuedProposalId,
        queuedVersionId,
        queuedContractId,
        "executed",
      );
      await insertContractVersion(
        changeOrderProposalId,
        changeOrderVersionId,
        changeOrderContractId,
        "executed",
      );
      await insertContractVersion(
        eligibilityProposalId,
        eligibilityVersionId,
        eligibilityContractId,
        "executed",
      );
      await insertContractVersion(
        retryProposalId,
        retryVersionId,
        retryContractId,
        "executed",
      );

      // A change-order milestone already exists at sequence 1001, exactly as
      // the parallel change-orders task writes it. It must never be mistaken
      // for the contract's base schedule.
      await db.insert(c.billingMilestones).values({
        id: changeOrderMilestoneId,
        tenantId,
        contractId: changeOrderContractId,
        sequence: 1001,
        kind: "change-order",
        label: "Added waterfall",
        amountMinor: 25_000,
        currency: "USD",
        trigger: {
          type: "change-order-accepted",
          changeOrderId: "co-fixture",
        },
        changeOrderId: null,
        accountingStatus: "not-requested",
      });

      await db.insert(s.projects).values({
        id: eligibilityProjectId,
        tenantId,
        name: "Eligibility project",
        customerId,
        status: "active",
      });
      await db.insert(s.milestones).values({
        id: eligibilityMilestoneId,
        tenantId,
        projectId: eligibilityProjectId,
        name: "Excavation complete",
        status: "complete",
        completedAt: EXECUTED_AT,
      });
      await db.insert(c.jobs).values({
        id: eligibilityJobId,
        tenantId,
        contractId: eligibilityContractId,
        proposalId: eligibilityProposalId,
        versionId: eligibilityVersionId,
        contentHash: "c".repeat(64),
        customerId,
        projectId: eligibilityProjectId,
        status: "in-progress",
        contractTotalMinor: 1_000_000,
        currency: "USD",
        idempotencyKey: "job-eligibility",
        createdBy: managerId,
      });
    });

    afterAll(async () => {
      if (savedMode === undefined) delete process.env.APEX_ACCOUNTING_MODE;
      else process.env.APEX_ACCOUNTING_MODE = savedMode;
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          c.accountingReceipts,
          c.billingMilestones,
          c.jobs,
          s.milestones,
          s.projects,
          c.contracts,
          p.proposalVersions,
          p.proposals,
        ])
          await tx.delete(table).where(eq(table.tenantId, tenantId));
        await tx.delete(s.leads).where(eq(s.leads.tenantId, tenantId));
        await tx.delete(s.customers).where(eq(s.customers.tenantId, tenantId));
        await tx
          .delete(s.memberships)
          .where(eq(s.memberships.tenantId, tenantId));
        await tx
          .delete(s.user)
          .where(sql`${s.user.id} in (${managerId}, ${memberId})`);
        await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      });
      await closeDatabase();
    });

    it("allocates the whole contract total and replays idempotently", async () => {
      const first = await createBillingSchedule(db, manager, contractId, {
        idempotencyKey: "schedule-1",
        terms,
      });
      expect(first.milestones.map((m) => m.amount.amountMinor)).toEqual([
        300_000, 400_000, 300_000,
      ]);
      expect(
        first.milestones.reduce((sum, m) => sum + m.amount.amountMinor, 0),
      ).toBe(1_000_000);
      const replay = await createBillingSchedule(db, manager, contractId, {
        idempotencyKey: "schedule-1",
        terms,
      });
      expect(replay.milestones.map((m) => m.id)).toEqual(
        first.milestones.map((m) => m.id),
      );
      expect(first.milestones.map((m) => m.accountingStatus)).toEqual([
        "not-requested",
        "not-requested",
        "not-requested",
      ]);
    });

    it("rejects a schedule for a contract that is not executed", async () => {
      expect(
        await rejectionStatus(
          createBillingSchedule(db, manager, pendingContractId, {
            idempotencyKey: "schedule-pending",
            terms,
          }),
        ),
      ).toBe(422);
    });

    it("rejects an invoice request for an ineligible milestone", async () => {
      const view = await getContractBilling(db, manager, contractId);
      const progress = requireMilestone(view.milestones, "progress");
      expect(progress.eligibility).toBe("not-eligible");
      expect(
        await rejectionStatus(
          billingMilestoneAction(db, manager, progress.id, {
            action: "request-invoice",
            idempotencyKey: "invoice-progress",
          }),
        ),
      ).toBe(422);
    });

    it("requests a deposit invoice and records verified open evidence", async () => {
      const view = await getContractBilling(db, manager, contractId);
      const deposit = requireMilestone(view.milestones, "deposit");
      expect(deposit.eligibility).toBe("eligible");
      expect(view.accountingConnected).toBe(true);
      expect(view.summary?.verifiedInvoicedMinor).toBe(0);

      const result = await billingMilestoneAction(db, manager, deposit.id, {
        action: "request-invoice",
        idempotencyKey: "invoice-deposit",
      });
      expect(result.queued).toBe(false);
      const accounting = result.accounting as {
        status: string;
        receipt: {
          externalInvoiceId: string;
          status: string;
          totalMinor: number;
        };
      };
      expect(accounting.status).toBe("verified");
      expect(accounting.receipt.status).toBe("open");
      expect(accounting.receipt.totalMinor).toBe(300_000);

      const after = await getContractBilling(db, manager, contractId);
      expect(after.summary?.verifiedInvoicedMinor).toBe(300_000);
      expect(after.summary?.verifiedPaidMinor).toBe(0);
      expect(after.summary?.outstandingVerifiedMinor).toBe(300_000);
    });

    it("appends immutable evidence and reports provider payments on refresh", async () => {
      const view = await getContractBilling(db, manager, contractId);
      const deposit = requireMilestone(view.milestones, "deposit");
      const [receipt] = await db
        .select()
        .from(c.accountingReceipts)
        .where(sql`${c.accountingReceipts.milestoneId} = ${deposit.id}`);
      if (receipt === undefined) throw new Error("Expected stored evidence");

      const port = getAccountingPort() as FakeAccountingAdapter;
      expect(port).toBeInstanceOf(FakeAccountingAdapter);
      port.recordPayment(receipt.externalInvoiceId, 300_000);

      const refreshed = await billingMilestoneAction(db, manager, deposit.id, {
        action: "refresh-status",
      });
      const accounting = refreshed.accounting as {
        status: string;
        receipt: { status: string; paidMinor: number };
      };
      expect(accounting.receipt.status).toBe("paid");
      expect(accounting.receipt.paidMinor).toBe(300_000);

      const after = await getContractBilling(db, manager, contractId);
      expect(after.summary?.verifiedPaidMinor).toBe(300_000);
      expect(after.summary?.outstandingVerifiedMinor).toBe(0);

      const stored = await db
        .select()
        .from(c.accountingReceipts)
        .where(sql`${c.accountingReceipts.milestoneId} = ${deposit.id}`);
      expect(stored).toHaveLength(2);
    });

    it("creates the base schedule even though a change-order milestone exists", async () => {
      const first = await createBillingSchedule(
        db,
        manager,
        changeOrderContractId,
        { idempotencyKey: "schedule-change-order", terms },
      );
      expect(first.milestones.map((m) => m.sequence)).toEqual([1, 2, 3]);
      const replay = await createBillingSchedule(
        db,
        manager,
        changeOrderContractId,
        { idempotencyKey: "schedule-change-order", terms },
      );
      expect(replay.milestones.map((m) => m.id)).toEqual(
        first.milestones.map((m) => m.id),
      );
      expect(replay.milestones.some((m) => m.kind === "change-order")).toBe(
        false,
      );
      const view = await getContractBilling(db, manager, changeOrderContractId);
      expect(view.milestones.some((m) => m.sequence === 1001)).toBe(true);
    });

    it("queues an invoice request while no accounting provider is connected", async () => {
      const schedule = await createBillingSchedule(
        db,
        manager,
        queuedContractId,
        {
          idempotencyKey: "schedule-queued",
          terms: [
            {
              id: "deposit",
              kind: "deposit",
              label: "Deposit",
              basis: { type: "percent", bps: 5000 },
              trigger: { type: "contract-executed" },
            },
            {
              id: "final",
              kind: "final",
              label: "Final payment",
              basis: { type: "percent", bps: 5000 },
              trigger: { type: "contract-executed" },
            },
          ],
        },
      );
      const deposit = requireMilestone(schedule.milestones, "deposit");
      const previous = process.env.APEX_ACCOUNTING_MODE;
      try {
        delete process.env.APEX_ACCOUNTING_MODE;
        const result = await billingMilestoneAction(db, manager, deposit.id, {
          action: "request-invoice",
          idempotencyKey: "invoice-queued",
        });
        expect(result).toMatchObject({
          queued: true,
          reason: "QuickBooks is not connected",
          accounting: { status: "requested" },
        });
      } finally {
        if (previous === undefined) delete process.env.APEX_ACCOUNTING_MODE;
        else process.env.APEX_ACCOUNTING_MODE = previous;
      }
      const view = await getContractBilling(db, manager, queuedContractId);
      expect(requireMilestone(view.milestones, "deposit").accounting).toEqual({
        status: "requested",
      });
      expect(view.accountingConnected).toBe(true);
    });

    it("sends a queued invoice once an accounting provider is connected", async () => {
      const view = await getContractBilling(db, manager, queuedContractId);
      const deposit = requireMilestone(view.milestones, "deposit");
      expect(deposit.accounting).toEqual({ status: "requested" });

      const result = await billingMilestoneAction(db, manager, deposit.id, {
        action: "request-invoice",
        idempotencyKey: "invoice-queued-retry",
      });
      expect(result.queued).toBe(false);
      const accounting = result.accounting as {
        status: string;
        receipt: { totalMinor: number; status: string };
      };
      expect(accounting.status).toBe("verified");
      expect(accounting.receipt.totalMinor).toBe(500_000);

      const after = await getContractBilling(db, manager, queuedContractId);
      expect(
        requireMilestone(after.milestones, "deposit").accounting,
      ).toMatchObject({ status: "verified" });
    });

    it("retries an invoice after a transient provider failure", async () => {
      const schedule = await createBillingSchedule(
        db,
        manager,
        retryContractId,
        {
          idempotencyKey: "schedule-retry",
          terms: [
            {
              id: "deposit",
              kind: "deposit",
              label: "Deposit",
              basis: { type: "percent", bps: 5000 },
              trigger: { type: "contract-executed" },
            },
            {
              id: "final",
              kind: "final",
              label: "Final payment",
              basis: { type: "percent", bps: 5000 },
              trigger: { type: "contract-executed" },
            },
          ],
        },
      );
      const deposit = requireMilestone(schedule.milestones, "deposit");
      const final = requireMilestone(schedule.milestones, "final");

      const port = getAccountingPort() as FakeAccountingAdapter;
      port.failNext("transient");
      expect(
        await rejectionStatus(
          billingMilestoneAction(db, manager, deposit.id, {
            action: "request-invoice",
            idempotencyKey: "invoice-retry",
          }),
        ),
      ).toBe(503);

      const stuck = await getContractBilling(db, manager, retryContractId);
      expect(requireMilestone(stuck.milestones, "deposit").accounting).toEqual({
        status: "unknown",
      });

      const retried = await billingMilestoneAction(db, manager, deposit.id, {
        action: "request-invoice",
        idempotencyKey: "invoice-retry",
      });
      expect(retried.queued).toBe(false);
      expect((retried.accounting as { status: string }).status).toBe(
        "verified",
      );

      // A milestone with no issued invoice cannot be refreshed.
      expect(
        await rejectionStatus(
          billingMilestoneAction(db, manager, final.id, {
            action: "refresh-status",
          }),
        ),
      ).toBe(409);
    });

    it("uses the contract job and project milestones for eligibility facts", async () => {
      const schedule = await createBillingSchedule(
        db,
        manager,
        eligibilityContractId,
        {
          idempotencyKey: "schedule-eligibility",
          terms: [
            {
              id: "deposit",
              kind: "deposit",
              label: "Deposit",
              basis: { type: "percent", bps: 3000 },
              trigger: { type: "contract-executed" },
            },
            {
              id: "progress",
              kind: "progress",
              label: "Excavation complete",
              basis: { type: "percent", bps: 4000 },
              trigger: {
                type: "milestone-complete",
                projectMilestoneId: eligibilityMilestoneId,
              },
            },
            {
              id: "final",
              kind: "final",
              label: "Final payment",
              basis: { type: "percent", bps: 3000 },
              trigger: { type: "substantial-completion" },
            },
          ],
        },
      );
      const progress = requireMilestone(schedule.milestones, "progress");
      const final = requireMilestone(schedule.milestones, "final");

      const before = await getContractBilling(
        db,
        manager,
        eligibilityContractId,
      );
      expect(
        before.milestones.find((m) => m.id === progress.id)?.eligibility,
      ).toBe("eligible");
      expect(
        before.milestones.find((m) => m.id === final.id)?.eligibility,
      ).toBe("not-eligible");

      await db
        .update(c.jobs)
        .set({ status: "substantially-complete" })
        .where(
          sql`${c.jobs.id} = ${eligibilityJobId} and ${c.jobs.tenantId} = ${tenantId}`,
        );

      const after = await getContractBilling(
        db,
        manager,
        eligibilityContractId,
      );
      expect(after.milestones.find((m) => m.id === final.id)?.eligibility).toBe(
        "eligible",
      );
    });

    it("persists credit-memo document type and applies it on read", async () => {
      await db.insert(c.billingMilestones).values({
        id: creditMilestoneId,
        tenantId,
        contractId: changeOrderContractId,
        sequence: 1002,
        kind: "change-order",
        label: "Removed spa credit",
        amountMinor: -50_000,
        currency: "USD",
        trigger: {
          type: "change-order-accepted",
          changeOrderId: "co-credit",
        },
        changeOrderId: null,
        accountingStatus: "not-requested",
      });
      await db.insert(c.accountingReceipts).values({
        id: crypto.randomUUID(),
        tenantId,
        milestoneId: creditMilestoneId,
        source: "fake",
        externalInvoiceId: "credit-memo-1",
        status: "open",
        totalMinor: 50_000,
        paidMinor: 0,
        currency: "USD",
        documentType: "credit-memo",
        verifiedAt: EXECUTED_AT,
        recordedBy: managerId,
      });

      const view = await getContractBilling(db, manager, changeOrderContractId);
      const credit = view.milestones.find((m) => m.id === creditMilestoneId);
      expect(credit?.accounting).toMatchObject({
        status: "verified",
        discrepancy: null,
        receipt: { documentType: "credit-memo" },
      });
    });

    it("returns 422 for schema-invalid billing input", async () => {
      expect(
        await rejectionStatus(
          createBillingSchedule(db, manager, contractId, {
            idempotencyKey: "",
            terms: [],
          }),
        ),
      ).toBe(422);
      const view = await getContractBilling(db, manager, contractId);
      const deposit = requireMilestone(view.milestones, "deposit");
      expect(
        await rejectionStatus(
          billingMilestoneAction(db, manager, deposit.id, {
            action: "not-an-action",
          }),
        ),
      ).toBe(422);
    });

    it("refuses billing mutations for a member", async () => {
      const view = await getContractBilling(db, member, contractId);
      const deposit = requireMilestone(view.milestones, "deposit");
      expect(
        await rejectionStatus(
          billingMilestoneAction(db, member, deposit.id, {
            action: "request-invoice",
            idempotencyKey: "invoice-member",
          }),
        ),
      ).toBe(403);
      expect(
        await rejectionStatus(
          createBillingSchedule(db, member, contractId, {
            idempotencyKey: "schedule-member",
            terms,
          }),
        ),
      ).toBe(403);
    });
  },
);
