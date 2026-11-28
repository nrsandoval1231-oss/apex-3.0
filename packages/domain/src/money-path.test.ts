import { describe, expect, it } from "vitest";

import type { AccountingPort, InvoiceRequest } from "./accounting-port.js";
import {
  AccountingError,
  FakeAccountingAdapter,
  buildInvoiceRequest,
} from "./accounting-port.js";
import type {
  BillingAccountingState,
  BillingFacts,
  BillingMilestone,
  BillingTerm,
} from "./billing.js";
import {
  applyAccountingReceipt,
  buildBillingSchedule,
  changeOrderMilestone,
  summarizeBilling,
} from "./billing.js";
import type { ChangeOrder } from "./change-order.js";
import {
  calculateChangeOrderDelta,
  changeOrderContentHash,
  revisedContractTotal,
  transitionChangeOrder,
} from "./change-order.js";
import type { Contract, ContractState, SignerEvidence } from "./contract.js";
import { createContractFromProposal, executeContract } from "./contract.js";
import { estimateTotals, parseEstimatePricing } from "./estimate.js";
import { planJobFromContract } from "./job.js";
import {
  MoneyPathError,
  contractTotalWithChangeOrders,
  planInvoiceActions,
  syncInvoices,
} from "./money-path.js";
import type {
  InvoicePlanningItem,
  SyncableInvoiceAction,
} from "./money-path.js";

const HASH_CONTRACT = "a".repeat(64);
const HASH_EVIDENCE = "b".repeat(64);

const BASE_FACTS: BillingFacts = {
  contractExecuted: true,
  completedProjectMilestoneIds: [],
  substantialCompletion: false,
  acceptedChangeOrderIds: [],
};

function makeMilestone(
  overrides: Partial<BillingMilestone> & { amountMinor?: number } = {},
): BillingMilestone {
  const { amountMinor, ...rest } = overrides;
  return {
    id: "ms-1",
    sequence: 1,
    kind: "deposit",
    label: "Deposit",
    amount: { currency: "USD", amountMinor: amountMinor ?? 100_000 },
    trigger: { type: "contract-executed" },
    ...rest,
  };
}

function makeReceipt(
  status: "open" | "paid" | "void",
  overrides: { totalMinor?: number; paidMinor?: number } = {},
) {
  return {
    source: "quickbooks" as const,
    externalInvoiceId: "qb-inv-1",
    status,
    totalMinor: overrides.totalMinor ?? 100_000,
    paidMinor: overrides.paidMinor ?? 0,
    currency: "USD" as const,
    verifiedAt: "2026-01-04T00:00:00Z",
  };
}

function verifiedState(
  status: "open" | "paid" | "void",
  totalMinor = 100_000,
): BillingAccountingState {
  return {
    status: "verified",
    receipt: makeReceipt(status, {
      totalMinor,
      paidMinor: status === "paid" ? totalMinor : 0,
    }),
    discrepancy: null,
  };
}

function makeContract(state: ContractState): Contract {
  return {
    id: "contract-1",
    tenantId: "tenant-1",
    customerId: "customer-1",
    propertyId: null,
    proposalId: "proposal-1",
    versionId: "proposal-version-1",
    contentHash: HASH_CONTRACT,
    total: { currency: "USD", amountMinor: 1_170_000 },
    termsRevision: "terms-v1",
    state,
    createdBy: "user-office",
    createdAt: "2026-01-02T00:00:00Z",
    signer: null,
    executedAt: state === "executed" ? "2026-01-03T00:00:00Z" : null,
    voidedAt: null,
    voidReason: null,
  };
}

function makeChangeOrder(
  state: ChangeOrder["state"],
  lines: ChangeOrder["lines"],
  sequence = 1,
): ChangeOrder {
  return {
    id: `co-${sequence}`,
    contractId: "contract-1",
    contractContentHash: HASH_CONTRACT,
    sequence,
    state,
    reason: "Add waterfall feature and credit unused allowance",
    lines,
    createdBy: "user-estimator",
    approvedBy: state === "customer-accepted" ? "user-manager" : null,
    customerAcceptance:
      state === "customer-accepted"
        ? {
            signerName: "Dana Customer",
            acceptedAt: "2026-01-05T00:00:00Z",
            contentHash: "d".repeat(64),
          }
        : null,
  };
}

function invoiceRequestFor(milestone: BillingMilestone): InvoiceRequest {
  return buildInvoiceRequest({
    tenantId: "tenant-1",
    milestoneId: milestone.id,
    contractId: "contract-1",
    sequence: milestone.sequence,
    label: milestone.label,
    amount: milestone.amount,
    customer: {
      apexCustomerId: "customer-1",
      externalId: null,
      displayName: "Dana Customer",
    },
    contractReference: "contract-1",
  });
}

describe("planInvoiceActions", () => {
  it("requests an invoice for an eligible milestone with no request yet", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: { status: "not-requested" },
          externalInvoiceId: null,
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action).toEqual({
      milestoneId: "ms-1",
      action: "request-invoice",
      reason: "eligible for invoicing and no invoice requested yet",
    });
  });

  it("refreshes a requested milestone that carries an external invoice id", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: { status: "requested" },
          externalInvoiceId: "qb-inv-1",
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action?.action).toBe("refresh-status");
  });

  it("waits for the accounting id when requested without one", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: { status: "requested" },
          externalInvoiceId: null,
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action).toEqual({
      milestoneId: "ms-1",
      action: "none",
      reason: "awaiting accounting id",
    });
  });

  it("refreshes an unknown milestone that carries an external invoice id", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: { status: "unknown" },
          externalInvoiceId: "qb-inv-1",
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action?.action).toBe("refresh-status");
  });

  it("never re-requests a verified paid invoice", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: verifiedState("paid"),
          externalInvoiceId: "qb-inv-1",
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action).toEqual({
      milestoneId: "ms-1",
      action: "none",
      reason: "invoice verified paid",
    });
  });

  it("refreshes a verified open invoice", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: verifiedState("open"),
          externalInvoiceId: "qb-inv-1",
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action).toEqual({
      milestoneId: "ms-1",
      action: "refresh-status",
      reason: "invoice verified open; outcome not yet final",
    });
  });

  it("takes no action on a verified void invoice", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: verifiedState("void"),
          externalInvoiceId: "qb-inv-1",
        },
      ],
      facts: BASE_FACTS,
    });
    expect(action).toEqual({
      milestoneId: "ms-1",
      action: "none",
      reason: "invoice verified void",
    });
  });

  it("takes no action on an ineligible milestone", () => {
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: makeMilestone(),
          state: { status: "not-requested" },
          externalInvoiceId: null,
        },
      ],
      facts: { ...BASE_FACTS, contractExecuted: false },
    });
    expect(action).toEqual({
      milestoneId: "ms-1",
      action: "none",
      reason: "milestone is not eligible for invoicing",
    });
  });

  it("treats negative change-order milestones as accounting credit memos", () => {
    const credit = changeOrderMilestone({
      id: "ms-credit",
      sequence: 4,
      changeOrderId: "co-1",
      label: "Allowance credit",
      delta: { currency: "USD", amountMinor: -25_000 },
    });
    const [action] = planInvoiceActions({
      items: [
        {
          milestone: credit,
          state: { status: "not-requested" },
          externalInvoiceId: null,
        },
      ],
      facts: { ...BASE_FACTS, acceptedChangeOrderIds: ["co-1"] },
    });
    expect(action).toEqual({
      milestoneId: "ms-credit",
      action: "none",
      reason: "credit memo handled in accounting",
    });
  });

  it("rejects malformed input with MoneyPathError", () => {
    expect(() =>
      planInvoiceActions({
        items: "nope" as unknown as InvoicePlanningItem[],
        facts: BASE_FACTS,
      }),
    ).toThrow(MoneyPathError);
    expect(() =>
      planInvoiceActions({
        items: [
          {
            milestone: makeMilestone(),
            state: { status: "bogus" } as unknown as BillingAccountingState,
            externalInvoiceId: null,
          },
        ],
        facts: BASE_FACTS,
      }),
    ).toThrow(MoneyPathError);
    expect(() =>
      planInvoiceActions({
        items: [
          {
            milestone: makeMilestone({ amountMinor: 10.5 }),
            state: { status: "not-requested" },
            externalInvoiceId: null,
          },
        ],
        facts: BASE_FACTS,
      }),
    ).toThrow(MoneyPathError);
    expect(() =>
      planInvoiceActions({
        items: [
          {
            milestone: makeMilestone(),
            state: { status: "not-requested" },
            externalInvoiceId: 7 as unknown as string,
          },
        ],
        facts: BASE_FACTS,
      }),
    ).toThrow(MoneyPathError);
    expect(() =>
      planInvoiceActions({
        items: [],
        facts: { contractExecuted: "yes" } as unknown as BillingFacts,
      }),
    ).toThrow(MoneyPathError);
  });
});

describe("contractTotalWithChangeOrders", () => {
  const lines: ChangeOrder["lines"] = [
    {
      id: "co-l1",
      description: "Add waterfall",
      kind: "add",
      amount: { currency: "USD", amountMinor: 50_000 },
    },
    {
      id: "co-l2",
      description: "Unused allowance credit",
      kind: "credit",
      amount: { currency: "USD", amountMinor: 10_000 },
    },
  ];

  it("requires an executed contract", () => {
    expect(() =>
      contractTotalWithChangeOrders(makeContract("pending-signature"), []),
    ).toThrow(MoneyPathError);
    expect(() =>
      contractTotalWithChangeOrders(makeContract("voided"), []),
    ).toThrow(MoneyPathError);
  });

  it("adds only customer-accepted change orders", () => {
    const contract = makeContract("executed");
    const accepted = makeChangeOrder("customer-accepted", lines);
    const draft = makeChangeOrder("draft", lines, 2);
    expect(contractTotalWithChangeOrders(contract, [accepted, draft])).toEqual({
      currency: "USD",
      amountMinor: 1_210_000,
    });
    expect(contractTotalWithChangeOrders(contract, [draft])).toEqual(
      contract.total,
    );
  });

  it("wraps change-order errors as MoneyPathError", () => {
    const mismatch = makeChangeOrder("customer-accepted", [
      {
        id: "co-l1",
        description: "Add waterfall",
        kind: "add",
        amount: { currency: "CAD", amountMinor: 50_000 },
      },
    ]);
    expect(() =>
      contractTotalWithChangeOrders(makeContract("executed"), [mismatch]),
    ).toThrow(MoneyPathError);
  });
});

describe("syncInvoices", () => {
  it("maps provider errors per item and keeps going", async () => {
    const milestone = makeMilestone();
    const plan: SyncableInvoiceAction[] = [
      {
        milestoneId: milestone.id,
        action: "request-invoice",
        reason: "test",
      },
      { milestoneId: "ms-2", action: "none", reason: "test" },
    ];
    const port: AccountingPort = {
      async createInvoice() {
        throw new AccountingError("transient", "provider hiccup");
      },
      async fetchInvoice() {
        throw new AccountingError("not-found", "missing");
      },
    };
    const results = await syncInvoices(port, plan, () =>
      invoiceRequestFor(milestone),
    );
    expect(results).toEqual([
      { milestoneId: "ms-1", error: "transient" },
      { milestoneId: "ms-2" },
    ]);

    const conflictPort: AccountingPort = {
      async createInvoice() {
        throw new AccountingError("conflict", "idempotency conflict");
      },
      async fetchInvoice() {
        throw new AccountingError("not-found", "missing");
      },
    };
    const [conflict] = await syncInvoices(
      conflictPort,
      [plan[0] as SyncableInvoiceAction],
      () => invoiceRequestFor(milestone),
    );
    expect(conflict).toEqual({ milestoneId: "ms-1", error: "conflict" });
  });

  it("reports validation when a refresh has no external invoice id", async () => {
    let called = false;
    const port: AccountingPort = {
      async createInvoice() {
        called = true;
        throw new AccountingError("transient", "unused");
      },
      async fetchInvoice() {
        called = true;
        throw new AccountingError("transient", "unused");
      },
    };
    const [result] = await syncInvoices(
      port,
      [{ milestoneId: "ms-1", action: "refresh-status", reason: "test" }],
      () => {
        throw new Error("lookup must not run");
      },
    );
    expect(result).toEqual({ milestoneId: "ms-1", error: "validation" });
    expect(called).toBe(false);
  });
});

describe("money path end-to-end", () => {
  it("runs estimate → contract → job → change order → invoicing → payment", async () => {
    // 1. Estimate pricing.
    const parsed = parseEstimatePricing({
      currency: "USD",
      lines: [
        {
          id: "line-direct",
          scopeId: "scope-1",
          description: "Excavation and shell",
          kind: "direct",
          quantity: 1,
          unit: "job",
          unitPriceMinor: 1_000_000,
          amount: { currency: "USD", amountMinor: 1_000_000 },
          reimbursable: false,
          source: {
            module: "estimate",
            recordId: "est-1",
            revision: "1",
            provenance: "rate-library",
          },
        },
        {
          id: "line-allowance",
          scopeId: "scope-1",
          description: "Tile allowance",
          kind: "allowance",
          quantity: 2,
          unit: "ea",
          unitPriceMinor: 50_000,
          amount: { currency: "USD", amountMinor: 100_000 },
          reimbursable: false,
          source: {
            module: "estimate",
            recordId: "est-1",
            revision: "1",
            provenance: "rate-library",
          },
        },
        {
          id: "line-tax",
          scopeId: "scope-1",
          description: "Sales tax",
          kind: "tax",
          quantity: 1,
          unit: "job",
          unitPriceMinor: 20_000,
          amount: { currency: "USD", amountMinor: 20_000 },
          reimbursable: false,
          source: {
            module: "estimate",
            recordId: "est-1",
            revision: "1",
            provenance: "jurisdiction",
          },
        },
      ],
      feeRateBps: 500,
      basis: {
        rateLibraryRevision: "rates-1",
        approvedBy: "user-estimator",
        approvedAt: "2026-01-01T00:00:00Z",
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("estimate parsing failed");
    const totals = estimateTotals(parsed.value);
    expect(totals.totalMinor).toBe(1_170_000);

    // 2. Contract from the accepted proposal, then execution.
    const pending = createContractFromProposal({
      id: "contract-1",
      tenantId: "tenant-1",
      customerId: "customer-1",
      propertyId: null,
      createdBy: "user-office",
      createdAt: "2026-01-02T00:00:00Z",
      termsRevision: "terms-v1",
      proposalState: "accepted",
      version: {
        id: "proposal-version-1",
        proposalId: "proposal-1",
        contentHash: HASH_CONTRACT,
        total: { currency: "USD", amountMinor: totals.totalMinor },
      },
      approval: {
        versionId: "proposal-version-1",
        contentHash: HASH_CONTRACT,
        actorId: "user-owner",
        approvedAt: "2026-01-01T12:00:00Z",
      },
    });
    const evidence: SignerEvidence = {
      signerName: "Dana Customer",
      signerEmail: "dana@example.com",
      method: "e-sign",
      acceptedAt: "2026-01-03T00:00:00Z",
      contentHash: HASH_CONTRACT,
      evidenceSha256: HASH_EVIDENCE,
      ipAddress: null,
    };
    const contract = executeContract(pending, evidence, "2026-01-03T00:00:00Z");
    expect(contract.state).toBe("executed");

    // 3. Billing schedule: 30 / 40 / 30.
    const terms: BillingTerm[] = [
      {
        id: "ms-deposit",
        kind: "deposit",
        label: "Deposit",
        basis: { type: "percent", bps: 3_000 },
        trigger: { type: "contract-executed" },
      },
      {
        id: "ms-progress",
        kind: "progress",
        label: "Progress",
        basis: { type: "percent", bps: 4_000 },
        trigger: {
          type: "milestone-complete",
          projectMilestoneId: "pm-phase-2",
        },
      },
      {
        id: "ms-final",
        kind: "final",
        label: "Final",
        basis: { type: "percent", bps: 3_000 },
        trigger: { type: "substantial-completion" },
      },
    ];
    const schedule = buildBillingSchedule(contract.total, terms);
    const scheduleTotal = schedule.reduce(
      (sum, milestone) => sum + milestone.amount.amountMinor,
      0,
    );
    expect(scheduleTotal).toBe(contract.total.amountMinor);
    expect(schedule.map((milestone) => milestone.amount.amountMinor)).toEqual([
      351_000, 468_000, 351_000,
    ]);

    // 4. Job plan, including the idempotent retry.
    const jobInput = {
      tenantId: "tenant-1",
      jobId: "job-1",
      projectId: "project-1",
      createdBy: "user-office",
      createdAt: "2026-01-03T00:00:00Z",
      contract: {
        ...contract,
        customerId: "customer-1",
        propertyId: "property-1",
      },
    };
    const created = planJobFromContract({ ...jobInput, existing: null });
    expect(created.action).toBe("create");
    const retried = planJobFromContract({
      ...jobInput,
      existing: { id: "job-1", contractId: contract.id },
    });
    expect(retried).toEqual({ action: "existing", jobId: "job-1" });

    // 5. Change order draft → internal-review → approved → customer-accepted.
    const currency = contract.total.currency;
    const draft = makeChangeOrder("draft", [
      {
        id: "co-l1",
        description: "Add waterfall",
        kind: "add",
        amount: { currency, amountMinor: 50_000 },
      },
      {
        id: "co-l2",
        description: "Unused allowance credit",
        kind: "credit",
        amount: { currency, amountMinor: 10_000 },
      },
    ]);
    const inReview = transitionChangeOrder(draft, "internal-review", {
      actorId: "user-estimator",
      actorRole: "estimator",
      now: "2026-01-05T00:00:00Z",
    });
    const approved = transitionChangeOrder(inReview, "approved", {
      actorId: "user-owner",
      actorRole: "owner",
      now: "2026-01-05T01:00:00Z",
    });
    expect(approved.approvedBy).toBe("user-owner");
    const contentHash = await changeOrderContentHash(approved);
    const accepted = transitionChangeOrder(approved, "customer-accepted", {
      actorId: "customer-1",
      actorRole: "customer",
      now: "2026-01-06T00:00:00Z",
      computedContentHash: contentHash,
      customerAcceptance: {
        signerName: "Dana Customer",
        acceptedAt: "2026-01-06T00:00:00Z",
        contentHash,
      },
    });
    const delta = calculateChangeOrderDelta(accepted.lines, currency);
    expect(delta.amountMinor).toBe(40_000);

    // 6. Change-order milestone and revised total.
    const coMilestone = changeOrderMilestone({
      id: "ms-change-order",
      sequence: 4,
      changeOrderId: accepted.id,
      label: "Change order 1",
      delta,
    });
    const revised = contractTotalWithChangeOrders(contract, [accepted]);
    expect(revised).toEqual({
      currency,
      amountMinor: contract.total.amountMinor + delta.amountMinor,
    });
    expect(revisedContractTotal(contract.total, [accepted])).toEqual(revised);

    // 7. Plan the initial invoice requests.
    const facts: BillingFacts = {
      contractExecuted: true,
      completedProjectMilestoneIds: ["pm-phase-2"],
      substantialCompletion: true,
      acceptedChangeOrderIds: [accepted.id],
    };
    const milestones = [...schedule, coMilestone];
    let planningItems: InvoicePlanningItem[] = milestones.map((milestone) => ({
      milestone,
      state: { status: "not-requested" },
      externalInvoiceId: null,
    }));
    const initialPlan = planInvoiceActions({ items: planningItems, facts });
    expect(initialPlan.map((entry) => entry.action)).toEqual([
      "request-invoice",
      "request-invoice",
      "request-invoice",
      "request-invoice",
    ]);

    // 8. Accounting sync with a deterministic clock.
    const clock = () => "2026-01-07T00:00:00Z";
    const adapter = new FakeAccountingAdapter({ clock });
    const lookup = (milestoneId: string): InvoiceRequest => {
      const milestone = milestones.find((entry) => entry.id === milestoneId);
      if (milestone === undefined)
        throw new Error(`Unknown milestone ${milestoneId}`);
      return invoiceRequestFor(milestone);
    };
    const withIds = (plan: ReturnType<typeof planInvoiceActions>) =>
      plan.map((entry) => ({
        ...entry,
        externalInvoiceId:
          planningItems.find((item) => item.milestone.id === entry.milestoneId)
            ?.externalInvoiceId ?? null,
      }));

    const synced = await syncInvoices(adapter, withIds(initialPlan), lookup);
    expect(synced.every((result) => result.receipt !== undefined)).toBe(true);
    const externalIds = synced.map(
      (result) => result.receipt?.externalInvoiceId,
    );
    expect(externalIds).toEqual([
      "fake-inv-1",
      "fake-inv-2",
      "fake-inv-3",
      "fake-inv-4",
    ]);

    // Idempotent re-sync returns the same external invoice ids.
    const resynced = await syncInvoices(adapter, withIds(initialPlan), lookup);
    expect(resynced.map((result) => result.receipt?.externalInvoiceId)).toEqual(
      externalIds,
    );

    const states = new Map<string, BillingAccountingState>();
    for (const result of synced) {
      const milestone = milestones.find(
        (entry) => entry.id === result.milestoneId,
      );
      if (milestone === undefined || result.receipt === undefined)
        throw new Error("missing sync evidence");
      states.set(
        result.milestoneId,
        applyAccountingReceipt(milestone, result.receipt),
      );
    }
    const receiptOf = (milestoneId: string) => {
      const state = states.get(milestoneId);
      if (state === undefined || state.status !== "verified")
        throw new Error(`milestone ${milestoneId} is not verified`);
      return state.receipt;
    };

    // 9. A transient failure affects exactly one refresh, not the batch.
    planningItems = milestones.map((milestone) => ({
      milestone,
      state: states.get(milestone.id) as BillingAccountingState,
      externalInvoiceId: receiptOf(milestone.id).externalInvoiceId,
    }));
    const refreshPlan = planInvoiceActions({
      items: planningItems.slice(1),
      facts,
    });
    expect(
      refreshPlan.every((entry) => entry.action === "refresh-status"),
    ).toBe(true);
    adapter.failNext("transient");
    const partial = await syncInvoices(adapter, withIds(refreshPlan), lookup);
    expect(
      partial.filter((result) => result.error === "transient"),
    ).toHaveLength(1);
    expect(
      partial.filter((result) => result.receipt !== undefined),
    ).toHaveLength(2);

    // 10. Provider-reported deposit payment, then refresh all statuses.
    const deposit = milestones[0] as BillingMilestone;
    adapter.recordPayment(
      receiptOf(deposit.id).externalInvoiceId,
      deposit.amount.amountMinor,
    );
    const afterPaymentPlan = planInvoiceActions({
      items: planningItems,
      facts,
    });
    expect(
      afterPaymentPlan.every((entry) => entry.action === "refresh-status"),
    ).toBe(true);
    const refreshed = await syncInvoices(
      adapter,
      withIds(afterPaymentPlan),
      lookup,
    );
    for (const result of refreshed) {
      const milestone = milestones.find(
        (entry) => entry.id === result.milestoneId,
      );
      if (milestone === undefined || result.receipt === undefined)
        throw new Error("missing refresh evidence");
      states.set(
        result.milestoneId,
        applyAccountingReceipt(milestone, result.receipt),
      );
    }
    const depositReceipt = receiptOf(deposit.id);
    expect(depositReceipt.status).toBe("paid");
    expect(depositReceipt.paidMinor).toBe(deposit.amount.amountMinor);

    // 11. Summary: every milestone is verified, only the deposit is paid.
    const summary = summarizeBilling(
      milestones.map((milestone) => ({
        milestone,
        state: states.get(milestone.id) as BillingAccountingState,
      })),
    );
    expect(summary.scheduledMinor).toBe(revised.amountMinor);
    expect(summary.verifiedInvoicedMinor).toBe(revised.amountMinor);
    expect(summary.verifiedPaidMinor).toBe(deposit.amount.amountMinor);
    expect(summary.unverifiedMinor).toBe(0);
    expect(summary.outstandingVerifiedMinor).toBe(
      revised.amountMinor - deposit.amount.amountMinor,
    );
  });
});
