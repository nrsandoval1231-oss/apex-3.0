import { describe, expect, it } from "vitest";
import {
  BillingError,
  applyAccountingReceipt,
  billingEligibility,
  buildBillingSchedule,
  changeOrderMilestone,
  summarizeBilling,
  type AccountingInvoiceReceipt,
  type BillingAccountingState,
  type BillingFacts,
  type BillingMilestone,
  type BillingTerm,
} from "./billing.js";

const USD = { currency: "USD" as const };

const EXECUTED: BillingFacts = {
  contractExecuted: true,
  completedProjectMilestoneIds: [],
  substantialCompletion: false,
  acceptedChangeOrderIds: [],
};

function term(
  overrides: Partial<BillingTerm> & Pick<BillingTerm, "id">,
): BillingTerm {
  return {
    kind: "progress",
    label: `Term ${overrides.id}`,
    basis: { type: "percent", bps: 5000 },
    trigger: { type: "contract-executed" },
    ...overrides,
  } as BillingTerm;
}

function receipt(
  overrides: Partial<AccountingInvoiceReceipt> = {},
): AccountingInvoiceReceipt {
  return {
    source: "quickbooks",
    externalInvoiceId: "QB-1001",
    status: "open",
    totalMinor: 50_000,
    paidMinor: 0,
    currency: "USD",
    verifiedAt: "2026-11-01T12:00:00Z",
    ...overrides,
  };
}

function milestone(
  overrides: Partial<BillingMilestone> = {},
): BillingMilestone {
  return {
    id: "m1",
    sequence: 1,
    kind: "progress",
    label: "Milestone",
    amount: { currency: "USD", amountMinor: 50_000 },
    trigger: { type: "contract-executed" },
    ...overrides,
  };
}

function state(
  overrides: Partial<BillingAccountingState> = {},
): BillingAccountingState {
  return { status: "not-requested", ...overrides } as BillingAccountingState;
}

describe("buildBillingSchedule", () => {
  it("allocates percentages of the contract total exactly", () => {
    const schedule = buildBillingSchedule({ ...USD, amountMinor: 1_000_000 }, [
      term({
        id: "deposit",
        kind: "deposit",
        basis: { type: "percent", bps: 3000 },
      }),
      term({ id: "progress-1", basis: { type: "percent", bps: 4000 } }),
      term({
        id: "final",
        kind: "final",
        basis: { type: "percent", bps: 3000 },
        trigger: { type: "substantial-completion" },
      }),
    ]);

    expect(schedule.map((item) => item.amount.amountMinor)).toEqual([
      300_000, 400_000, 300_000,
    ]);
    expect(schedule.map((item) => item.sequence)).toEqual([1, 2, 3]);
    expect(schedule.map((item) => item.id)).toEqual([
      "deposit",
      "progress-1",
      "final",
    ]);
    expect(schedule[2]?.amount.currency).toBe("USD");
    expect(schedule[2]?.kind).toBe("final");
  });

  it("distributes leftover cents by descending fractional remainder", () => {
    // 100 cents split 3333/3333/3334 bps: 33.33, 33.33, 33.34 -> leftover 0.
    // 100 cents split 1000/1000/8000: 10, 10, 80 exactly.
    // Use 10 cents at 3333/3333/3334 -> 3.333, 3.333, 3.334: floors 3+3+3=9,
    // leftover 1 goes to the largest remainder (3334 term).
    const schedule = buildBillingSchedule({ ...USD, amountMinor: 10 }, [
      term({ id: "a", basis: { type: "percent", bps: 3333 } }),
      term({ id: "b", basis: { type: "percent", bps: 3333 } }),
      term({
        id: "c",
        kind: "final",
        basis: { type: "percent", bps: 3334 },
      }),
    ]);
    expect(schedule.map((item) => item.amount.amountMinor)).toEqual([3, 3, 4]);
  });

  it("breaks fractional-remainder ties by term order", () => {
    // 100 cents at 2500/2500/2500/2500 is exact; use 2 cents at 1/1/1 bps...
    // 100 cents, three equal 3333-ish is covered above. Here: 100 at
    // 1666/1666/1667/1667/1667/1667 sums to 9999 -> invalid, so use 101 cents
    // with 2500/2500/2500/2500 -> 25.25 each: floors 25*4=100, leftover 1 to
    // the first tied term.
    const schedule = buildBillingSchedule({ ...USD, amountMinor: 101 }, [
      term({ id: "a", basis: { type: "percent", bps: 2500 } }),
      term({ id: "b", basis: { type: "percent", bps: 2500 } }),
      term({ id: "c", basis: { type: "percent", bps: 2500 } }),
      term({
        id: "d",
        kind: "final",
        basis: { type: "percent", bps: 2500 },
      }),
    ]);
    expect(schedule.map((item) => item.amount.amountMinor)).toEqual([
      26, 25, 25, 25,
    ]);
  });

  it("takes fixed amounts first and splits the remainder by percent", () => {
    const schedule = buildBillingSchedule({ ...USD, amountMinor: 1_000_000 }, [
      term({
        id: "deposit",
        kind: "deposit",
        basis: { type: "fixed", amountMinor: 100_000 },
      }),
      term({ id: "progress", basis: { type: "percent", bps: 5000 } }),
      term({
        id: "final",
        kind: "final",
        basis: { type: "percent", bps: 5000 },
      }),
    ]);
    expect(schedule.map((item) => item.amount.amountMinor)).toEqual([
      100_000, 450_000, 450_000,
    ]);
  });

  it("accepts an all-fixed schedule that sums to the total", () => {
    const schedule = buildBillingSchedule({ ...USD, amountMinor: 900 }, [
      term({ id: "a", basis: { type: "fixed", amountMinor: 400 } }),
      term({
        id: "b",
        kind: "final",
        basis: { type: "fixed", amountMinor: 500 },
      }),
    ]);
    expect(schedule.map((item) => item.amount.amountMinor)).toEqual([400, 500]);
  });

  it("accepts a single 100% final term and preserves the currency", () => {
    const schedule = buildBillingSchedule(
      { currency: "CAD", amountMinor: 12_345 },
      [
        term({
          id: "final",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ],
    );
    expect(schedule).toHaveLength(1);
    expect(schedule[0]?.amount).toEqual({
      currency: "CAD",
      amountMinor: 12_345,
    });
  });

  it("allows a zero-bps term without losing cents", () => {
    const schedule = buildBillingSchedule({ ...USD, amountMinor: 3 }, [
      term({ id: "a", basis: { type: "percent", bps: 0 } }),
      term({ id: "b", kind: "final", basis: { type: "percent", bps: 10_000 } }),
    ]);
    expect(schedule.map((item) => item.amount.amountMinor)).toEqual([0, 3]);
  });

  it("handles large totals without floating-point drift", () => {
    const total = Number.MAX_SAFE_INTEGER - 1;
    const schedule = buildBillingSchedule({ ...USD, amountMinor: total }, [
      term({ id: "a", basis: { type: "percent", bps: 3333 } }),
      term({ id: "b", basis: { type: "percent", bps: 3333 } }),
      term({ id: "c", kind: "final", basis: { type: "percent", bps: 3334 } }),
    ]);
    const sum = schedule.reduce(
      (acc, item) => acc + item.amount.amountMinor,
      0,
    );
    expect(sum).toBe(total);
    schedule.forEach((item) =>
      expect(Number.isSafeInteger(item.amount.amountMinor)).toBe(true),
    );
  });

  it("is deterministic across repeated calls", () => {
    const terms = [
      term({ id: "a", basis: { type: "percent", bps: 3333 } }),
      term({ id: "b", kind: "final", basis: { type: "percent", bps: 6667 } }),
    ];
    const first = buildBillingSchedule(
      { ...USD, amountMinor: 1_000_000 },
      terms,
    );
    const second = buildBillingSchedule(
      { ...USD, amountMinor: 1_000_000 },
      terms,
    );
    expect(second).toEqual(first);
  });

  it("rejects a non-positive, non-integer or unsafe contract total", () => {
    const terms = [
      term({
        id: "final",
        kind: "final",
        basis: { type: "percent", bps: 10_000 },
      }),
    ];
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 0 }, terms),
    ).toThrow(BillingError);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: -1 }, terms),
    ).toThrow(/positive integer/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 10.5 }, terms),
    ).toThrow(BillingError);
    expect(() =>
      buildBillingSchedule(
        { ...USD, amountMinor: Number.MAX_SAFE_INTEGER + 1 },
        terms,
      ),
    ).toThrow(BillingError);
  });

  it("rejects an unknown currency", () => {
    expect(() =>
      buildBillingSchedule({ currency: "JPY" as never, amountMinor: 100 }, [
        term({
          id: "final",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ]),
    ).toThrow(BillingError);
  });

  it("rejects empty and oversized term lists", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, []),
    ).toThrow(/at least one term/);
    const many: BillingTerm[] = Array.from({ length: 21 }, (_, index) =>
      term({
        id: `t${index}`,
        kind: index === 20 ? "final" : "progress",
        basis: { type: "percent", bps: index === 20 ? 0 : 0 },
      }),
    );
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, many),
    ).toThrow(/may not exceed 20/);
  });

  it("rejects duplicate ids and blank labels", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "dup", basis: { type: "percent", bps: 5000 } }),
        term({
          id: "dup",
          kind: "final",
          basis: { type: "percent", bps: 5000 },
        }),
      ]),
    ).toThrow(/Duplicate/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", label: "   ", basis: { type: "percent", bps: 5000 } }),
        term({ id: "b", kind: "final", basis: { type: "percent", bps: 5000 } }),
      ]),
    ).toThrow(/label/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "", basis: { type: "percent", bps: 5000 } }),
        term({ id: "b", kind: "final", basis: { type: "percent", bps: 5000 } }),
      ]),
    ).toThrow(/non-empty/);
  });

  it("rejects change-order terms", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({
          id: "co",
          kind: "change-order",
          basis: { type: "percent", bps: 5000 },
        }),
        term({ id: "b", kind: "final", basis: { type: "percent", bps: 5000 } }),
      ]),
    ).toThrow(/Change-order/);
  });

  it("enforces deposit first, single final and final last", () => {
    const percent = (bps: number) => ({ type: "percent" as const, bps });
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: percent(5000) }),
        term({ id: "d", kind: "deposit", basis: percent(0) }),
        term({ id: "f", kind: "final", basis: percent(5000) }),
      ]),
    ).toThrow(/deposit/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", kind: "final", basis: percent(5000) }),
        term({ id: "b", kind: "final", basis: percent(5000) }),
      ]),
    ).toThrow(/exactly one final/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: percent(5000) }),
        term({ id: "b", basis: percent(5000) }),
      ]),
    ).toThrow(/exactly one final/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "f", kind: "final", basis: percent(5000) }),
        term({ id: "a", basis: percent(5000) }),
      ]),
    ).toThrow(/final term must be last/);
  });

  it("rejects more than one deposit term", () => {
    const percent = (bps: number) => ({ type: "percent" as const, bps });
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "d1", kind: "deposit", basis: percent(0) }),
        term({ id: "d2", kind: "deposit", basis: percent(5000) }),
        term({ id: "f", kind: "final", basis: percent(5000) }),
      ]),
    ).toThrow(/at most one deposit/);
  });

  it("rejects invalid percent bases", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "percent", bps: -1 } }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 10_001 },
        }),
      ]),
    ).toThrow(/basis points/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "percent", bps: 10.5 } }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 9989.5 },
        }),
      ]),
    ).toThrow(/basis points/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "percent", bps: 4000 } }),
        term({ id: "b", kind: "final", basis: { type: "percent", bps: 5000 } }),
      ]),
    ).toThrow(/exactly 10000/);
  });

  it("rejects invalid fixed bases and fixed amounts above the total", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "fixed", amountMinor: -5 } }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "fixed", amountMinor: 105 },
        }),
      ]),
    ).toThrow(/non-negative/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "fixed", amountMinor: 60 } }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "fixed", amountMinor: 60 },
        }),
      ]),
    ).toThrow(/exceed the contract total/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "fixed", amountMinor: 1.5 } }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "fixed", amountMinor: 98.5 },
        }),
      ]),
    ).toThrow(/safe integer/);
  });

  it("rejects an all-fixed schedule that does not use the whole total", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "fixed", amountMinor: 40 } }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "fixed", amountMinor: 50 },
        }),
      ]),
    ).toThrow(/full contract total/);
  });

  it("rejects unknown basis and trigger shapes", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", basis: { type: "rates" } as never }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ]),
    ).toThrow(/percent.*fixed|fixed.*percent/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", trigger: { type: "nope" } as never }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ]),
    ).toThrow(/trigger/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({
          id: "a",
          trigger: { type: "milestone-complete", projectMilestoneId: " " },
        }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ]),
    ).toThrow(/projectMilestoneId/);
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({
          id: "a",
          trigger: { type: "change-order-accepted", changeOrderId: "" },
        }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ]),
    ).toThrow(/changeOrderId/);
  });

  it("rejects an unknown milestone kind", () => {
    expect(() =>
      buildBillingSchedule({ ...USD, amountMinor: 100 }, [
        term({ id: "a", kind: "retention" as never }),
        term({
          id: "b",
          kind: "final",
          basis: { type: "percent", bps: 10_000 },
        }),
      ]),
    ).toThrow(/kind/);
  });
});

describe("billingEligibility", () => {
  it("never reports eligible before the contract is executed", () => {
    const m = milestone({ trigger: { type: "contract-executed" } });
    expect(
      billingEligibility(m, {
        ...EXECUTED,
        contractExecuted: false,
        substantialCompletion: true,
        completedProjectMilestoneIds: ["pm-1"],
        acceptedChangeOrderIds: ["co-1"],
      }),
    ).toBe("not-eligible");
  });

  it("is eligible on an executed contract for a contract-executed trigger", () => {
    expect(billingEligibility(milestone(), EXECUTED)).toBe("eligible");
  });

  it("requires the named project milestone to be complete", () => {
    const m = milestone({
      trigger: { type: "milestone-complete", projectMilestoneId: "pm-7" },
    });
    expect(billingEligibility(m, EXECUTED)).toBe("not-eligible");
    expect(
      billingEligibility(m, {
        ...EXECUTED,
        completedProjectMilestoneIds: ["pm-6"],
      }),
    ).toBe("not-eligible");
    expect(
      billingEligibility(m, {
        ...EXECUTED,
        completedProjectMilestoneIds: ["pm-6", "pm-7"],
      }),
    ).toBe("eligible");
  });

  it("requires substantial completion", () => {
    const m = milestone({ trigger: { type: "substantial-completion" } });
    expect(billingEligibility(m, EXECUTED)).toBe("not-eligible");
    expect(
      billingEligibility(m, { ...EXECUTED, substantialCompletion: true }),
    ).toBe("eligible");
  });

  it("requires the named change order to be accepted", () => {
    const m = milestone({
      trigger: { type: "change-order-accepted", changeOrderId: "co-3" },
    });
    expect(billingEligibility(m, EXECUTED)).toBe("not-eligible");
    expect(
      billingEligibility(m, { ...EXECUTED, acceptedChangeOrderIds: ["co-3"] }),
    ).toBe("eligible");
  });

  it("rejects missing inputs", () => {
    expect(() => billingEligibility(null as never, EXECUTED)).toThrow(
      BillingError,
    );
    expect(() => billingEligibility(milestone(), null as never)).toThrow(
      BillingError,
    );
  });
});

describe("applyAccountingReceipt", () => {
  it("returns a verified state with no discrepancy on an exact match", () => {
    const result = applyAccountingReceipt(milestone(), receipt());
    expect(result).toEqual({
      status: "verified",
      receipt: receipt(),
      discrepancy: null,
    });
  });

  it("flags amount, currency and overpaid discrepancies", () => {
    expect(
      applyAccountingReceipt(milestone(), receipt({ totalMinor: 49_999 })),
    ).toMatchObject({ discrepancy: "amount-mismatch" });
    expect(
      applyAccountingReceipt(milestone(), receipt({ currency: "EUR" })),
    ).toMatchObject({ discrepancy: "currency-mismatch" });
    expect(
      applyAccountingReceipt(
        milestone(),
        receipt({ status: "paid", paidMinor: 50_001 }),
      ),
    ).toMatchObject({ discrepancy: "overpaid" });
  });

  it("ranks currency mismatch above the shared amount/overpayment tier, overpayment above amount mismatch", () => {
    expect(
      applyAccountingReceipt(
        milestone(),
        receipt({ currency: "GBP", totalMinor: 1, paidMinor: 2 }),
      ),
    ).toMatchObject({ discrepancy: "currency-mismatch" });
    expect(
      applyAccountingReceipt(
        milestone(),
        receipt({ totalMinor: 1, paidMinor: 2 }),
      ),
    ).toMatchObject({ discrepancy: "overpaid" });
    expect(
      applyAccountingReceipt(
        milestone(),
        receipt({ totalMinor: 50_000, paidMinor: 49_999 }),
      ),
    ).toMatchObject({ discrepancy: null });
    expect(
      applyAccountingReceipt(
        milestone(),
        receipt({ totalMinor: 49_999, paidMinor: 49_999 }),
      ),
    ).toMatchObject({ discrepancy: "amount-mismatch" });
  });

  it("keeps void receipts verified so callers can treat them as uninvoiced", () => {
    expect(
      applyAccountingReceipt(milestone(), receipt({ status: "void" })),
    ).toMatchObject({ status: "verified", receipt: { status: "void" } });
  });

  it("validates the receipt", () => {
    const bad: AccountingInvoiceReceipt[] = [
      receipt({ source: "xero" as never }),
      receipt({ externalInvoiceId: "  " }),
      receipt({ status: "draft" as never }),
      receipt({ totalMinor: 1.5 }),
      receipt({ totalMinor: -1 }),
      receipt({ paidMinor: -1 }),
      receipt({ currency: "JPY" as never }),
      receipt({ verifiedAt: "2026-11-01T12:00:00" }),
      receipt({ verifiedAt: "2026-11-01 12:00:00Z" }),
      receipt({ verifiedAt: "not-a-date" }),
      receipt({ totalMinor: Number.MAX_SAFE_INTEGER + 1 }),
    ];
    for (const value of bad) {
      expect(() => applyAccountingReceipt(milestone(), value)).toThrow(
        BillingError,
      );
    }
    expect(() => applyAccountingReceipt(null as never, receipt())).toThrow(
      BillingError,
    );
    expect(() => applyAccountingReceipt(milestone(), null as never)).toThrow(
      BillingError,
    );
  });

  it("accepts fractional-second ISO instants", () => {
    expect(() =>
      applyAccountingReceipt(
        milestone(),
        receipt({ verifiedAt: "2026-11-01T12:00:00.250Z" }),
      ),
    ).not.toThrow();
  });

  it("requires a credit-memo document for a negative milestone and compares the absolute value", () => {
    const credit = milestone({
      amount: { currency: "USD", amountMinor: -5_000 },
    });
    expect(
      applyAccountingReceipt(
        credit,
        receipt({ totalMinor: 5_000, documentType: "credit-memo" }),
      ),
    ).toMatchObject({ discrepancy: null });
    expect(
      applyAccountingReceipt(credit, receipt({ totalMinor: 5_000 })),
    ).toMatchObject({ discrepancy: "amount-mismatch" });
    expect(
      applyAccountingReceipt(
        credit,
        receipt({ totalMinor: 5_000, documentType: "invoice" }),
      ),
    ).toMatchObject({ discrepancy: "amount-mismatch" });
    expect(
      applyAccountingReceipt(
        credit,
        receipt({ totalMinor: 4_999, documentType: "credit-memo" }),
      ),
    ).toMatchObject({ discrepancy: "amount-mismatch" });
  });

  it("rejects a credit-memo document on a positive milestone", () => {
    expect(
      applyAccountingReceipt(
        milestone(),
        receipt({ documentType: "credit-memo" }),
      ),
    ).toMatchObject({ discrepancy: "amount-mismatch" });
    expect(
      applyAccountingReceipt(milestone(), receipt({ documentType: "invoice" })),
    ).toMatchObject({ discrepancy: null });
  });

  it("rejects an unknown document type", () => {
    expect(() =>
      applyAccountingReceipt(
        milestone(),
        receipt({ documentType: "receipt" as never }),
      ),
    ).toThrow(BillingError);
  });
});

describe("changeOrderMilestone", () => {
  it("builds a change-order milestone with a positive delta", () => {
    const m = changeOrderMilestone({
      id: "co-m1",
      sequence: 4,
      changeOrderId: "co-9",
      label: "Added spa",
      delta: { currency: "USD", amountMinor: 250_000 },
    });
    expect(m).toEqual({
      id: "co-m1",
      sequence: 4,
      kind: "change-order",
      label: "Added spa",
      amount: { currency: "USD", amountMinor: 250_000 },
      trigger: { type: "change-order-accepted", changeOrderId: "co-9" },
    });
  });

  it("accepts a negative credit delta", () => {
    const m = changeOrderMilestone({
      id: "co-m2",
      sequence: 5,
      changeOrderId: "co-10",
      label: "Deleted deck section",
      delta: { currency: "CAD", amountMinor: -75_000 },
    });
    expect(m.amount.amountMinor).toBe(-75_000);
    expect(m.amount.currency).toBe("CAD");
  });

  it("rejects a zero delta and invalid inputs", () => {
    const base = {
      id: "co-m3",
      sequence: 6,
      changeOrderId: "co-11",
      label: "Change",
      delta: { currency: "USD" as const, amountMinor: 100 },
    };
    expect(() =>
      changeOrderMilestone({
        ...base,
        delta: { currency: "USD", amountMinor: 0 },
      }),
    ).toThrow(/non-zero/);
    expect(() =>
      changeOrderMilestone({
        ...base,
        delta: { currency: "USD", amountMinor: 1.5 },
      }),
    ).toThrow(/safe integer/);
    expect(() =>
      changeOrderMilestone({
        ...base,
        delta: { currency: "JPY" as never, amountMinor: 1 },
      }),
    ).toThrow(BillingError);
    expect(() => changeOrderMilestone({ ...base, id: "" })).toThrow(
      /non-empty/,
    );
    expect(() => changeOrderMilestone({ ...base, label: " " })).toThrow(
      /non-empty/,
    );
    expect(() => changeOrderMilestone({ ...base, changeOrderId: "" })).toThrow(
      /non-empty/,
    );
    expect(() => changeOrderMilestone({ ...base, sequence: 0 })).toThrow(
      /positive integer/,
    );
    expect(() => changeOrderMilestone({ ...base, sequence: 1.5 })).toThrow(
      /positive integer/,
    );
    expect(() => changeOrderMilestone(null as never)).toThrow(BillingError);
  });
});

describe("summarizeBilling", () => {
  const contract = milestone({
    id: "a",
    amount: { currency: "USD", amountMinor: 60_000 },
  });
  const final = milestone({
    id: "b",
    sequence: 2,
    kind: "final",
    amount: { currency: "USD", amountMinor: 40_000 },
  });

  it("separates scheduled, verified invoiced, paid and unverified money", () => {
    const summary = summarizeBilling([
      {
        milestone: contract,
        state: applyAccountingReceipt(
          contract,
          receipt({ totalMinor: 60_000, paidMinor: 25_000 }),
        ),
      },
      { milestone: final, state: state({ status: "requested" }) },
    ]);
    expect(summary).toEqual({
      currency: "USD",
      scheduledMinor: 100_000,
      verifiedInvoicedMinor: 60_000,
      verifiedPaidMinor: 25_000,
      unverifiedMinor: 40_000,
      outstandingVerifiedMinor: 35_000,
    });
  });

  it("treats void receipts as not invoiced", () => {
    const voided = applyAccountingReceipt(
      contract,
      receipt({ status: "void", totalMinor: 60_000, paidMinor: 0 }),
    );
    const summary = summarizeBilling([{ milestone: contract, state: voided }]);
    expect(summary.verifiedInvoicedMinor).toBe(0);
    expect(summary.verifiedPaidMinor).toBe(0);
    expect(summary.unverifiedMinor).toBe(60_000);
    expect(summary.outstandingVerifiedMinor).toBe(0);
  });

  it("counts local-only states as unverified and includes change orders in the schedule", () => {
    const credit = changeOrderMilestone({
      id: "co-m1",
      sequence: 3,
      changeOrderId: "co-1",
      label: "Credit",
      delta: { currency: "USD", amountMinor: -5_000 },
    });
    const summary = summarizeBilling([
      { milestone: contract, state: { status: "unknown" } },
      { milestone: final, state: { status: "not-requested" } },
      { milestone: credit, state: { status: "not-requested" } },
    ]);
    expect(summary.scheduledMinor).toBe(95_000);
    expect(summary.unverifiedMinor).toBe(95_000);
    expect(summary.verifiedInvoicedMinor).toBe(0);
    expect(summary.outstandingVerifiedMinor).toBe(0);
  });

  it("rejects mixed currencies, bad amounts and empty input", () => {
    expect(() =>
      summarizeBilling([
        { milestone: contract, state: { status: "not-requested" } },
        {
          milestone: {
            ...final,
            amount: { currency: "EUR", amountMinor: 40_000 },
          },
          state: { status: "not-requested" },
        },
      ]),
    ).toThrow(/mix currencies/);
    expect(() =>
      summarizeBilling([
        {
          milestone: contract,
          state: {
            status: "verified",
            receipt: receipt({ currency: "EUR", totalMinor: 60_000 }),
            discrepancy: "currency-mismatch",
          },
        },
      ]),
    ).toThrow(/mix currencies/);
    expect(() => summarizeBilling([])).toThrow(/at least one/);
    expect(() =>
      summarizeBilling([
        {
          milestone: {
            ...contract,
            amount: { currency: "USD", amountMinor: 1.5 },
          },
          state: { status: "not-requested" },
        },
      ]),
    ).toThrow(/safe integer/);
    expect(() =>
      summarizeBilling([
        {
          milestone: contract,
          state: {
            status: "verified",
            receipt: receipt({ totalMinor: 1.5 }),
            discrepancy: "amount-mismatch",
          },
        },
      ]),
    ).toThrow(/safe integer/);
  });

  it("re-validates hand-built verified receipts", () => {
    const handBuilt: AccountingInvoiceReceipt = receipt({
      externalInvoiceId: "",
      verifiedAt: "garbage",
      totalMinor: 60_000,
      paidMinor: 60_001,
    });
    expect(() =>
      summarizeBilling([
        {
          milestone: contract,
          state: {
            status: "verified",
            receipt: handBuilt,
            discrepancy: null,
          },
        },
      ]),
    ).toThrow(BillingError);
    expect(() =>
      summarizeBilling([
        {
          milestone: contract,
          state: {
            status: "verified",
            receipt: receipt({ totalMinor: 60_000, paidMinor: 70_000 }),
            discrepancy: "overpaid",
          },
        },
      ]),
    ).not.toThrow();
  });
});
