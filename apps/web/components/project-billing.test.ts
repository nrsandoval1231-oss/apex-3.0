import { describe, expect, it } from "vitest";
import {
  dollarsToMinor,
  mapAccountingStatus,
  mapBillingResponse,
  mapChangeOrdersResponse,
  parseJobResponse,
  ProjectBillingError,
  type BillingAccountingResponse,
  type BillingResponse,
  type ChangeOrdersResponse,
} from "./project-billing";

function billingPayload(): BillingResponse {
  return {
    milestones: [
      {
        id: "milestone-1",
        sequence: 1,
        kind: "deposit",
        label: "Deposit",
        amountMinor: 250000,
        currency: "USD",
        eligibility: "eligible",
        accounting: {
          status: "verified",
          receipt: {
            externalInvoiceId: "QB-1001",
            status: "paid",
            verifiedAt: "2026-11-20T12:00:00Z",
          },
          discrepancy: null,
        },
      },
      {
        id: "milestone-2",
        sequence: 2,
        kind: "progress",
        label: "Progress",
        amountMinor: 750000,
        currency: "USD",
        eligibility: "not-eligible",
        accounting: {
          status: "not-requested",
          discrepancy: "Awaiting inspection",
        },
      },
    ],
    summary: {
      currency: "USD",
      scheduledMinor: 1000000,
      verifiedInvoicedMinor: 250000,
      verifiedPaidMinor: 250000,
      unverifiedMinor: 750000,
      outstandingVerifiedMinor: 0,
    },
    accountingConnected: true,
  };
}

function changeOrdersPayload(): ChangeOrdersResponse {
  return {
    changeOrders: [
      {
        id: "co-1",
        sequence: 1,
        state: "approved",
        reason: "Added spa",
        delta: { currency: "USD", amountMinor: 125000 },
        createdBy: "user-1",
        approvedBy: "user-2",
        lockVersion: 3,
        contentHash: "a".repeat(64),
      },
    ],
    revisedTotal: { currency: "USD", amountMinor: 1125000 },
  };
}

describe("dollarsToMinor", () => {
  it("converts a two-decimal dollar amount to cents", () => {
    expect(dollarsToMinor("12.34")).toBe(1234);
  });

  it("pads a single decimal place to cents", () => {
    expect(dollarsToMinor("0.1")).toBe(10);
    expect(dollarsToMinor("12.3")).toBe(1230);
  });

  it("accepts grouping commas", () => {
    expect(dollarsToMinor("1,000.00")).toBe(100000);
    expect(dollarsToMinor("1,234,567.89")).toBe(123456789);
  });

  it("accepts whole dollars and trims surrounding whitespace", () => {
    expect(dollarsToMinor("10")).toBe(1000);
    expect(dollarsToMinor(" 12.34 ")).toBe(1234);
  });

  it("converts one cent without losing precision", () => {
    expect(dollarsToMinor("0.01")).toBe(1);
  });

  it("rejects negatives", () => {
    expect(() => dollarsToMinor("-1")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("-0.01")).toThrow(ProjectBillingError);
  });

  it("rejects more than two decimal places", () => {
    expect(() => dollarsToMinor("1.234")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("0.001")).toThrow(ProjectBillingError);
  });

  it("rejects non-numeric text", () => {
    expect(() => dollarsToMinor("abc")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("   ")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("1.")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("+1")).toThrow(ProjectBillingError);
  });

  it("rejects malformed grouping", () => {
    expect(() => dollarsToMinor("1,00")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("1,0.00")).toThrow(ProjectBillingError);
  });

  it("rejects zero", () => {
    expect(() => dollarsToMinor("0")).toThrow(ProjectBillingError);
    expect(() => dollarsToMinor("0.00")).toThrow(ProjectBillingError);
  });

  it("rejects amounts beyond safe integer cents", () => {
    expect(() => dollarsToMinor("90071992547409.92")).toThrow(
      ProjectBillingError,
    );
  });
});

describe("parseJobResponse", () => {
  it("returns null when the project has no job", () => {
    expect(parseJobResponse({ job: null })).toBeNull();
  });

  it("maps a job", () => {
    expect(
      parseJobResponse({
        job: { id: "job-1", contractId: "contract-1", status: "active" },
      }),
    ).toEqual({ id: "job-1", contractId: "contract-1", status: "active" });
  });

  it("rejects a job without a contract", () => {
    expect(() => parseJobResponse({ job: { id: "job-1" } })).toThrow(
      ProjectBillingError,
    );
  });

  it("rejects a non-object body", () => {
    expect(() => parseJobResponse("nope")).toThrow(ProjectBillingError);
  });
});

describe("mapAccountingStatus", () => {
  const base = (status: BillingAccountingResponse["status"]) => ({
    status,
    discrepancy: null,
  });

  it("maps unverified workflow states", () => {
    expect(mapAccountingStatus(base("not-requested"))).toBe("not-requested");
    expect(mapAccountingStatus(base("requested"))).toBe("requested");
    expect(mapAccountingStatus(base("unknown"))).toBe("unknown");
  });

  it("maps a verified receipt by its status", () => {
    expect(
      mapAccountingStatus({
        ...base("verified"),
        receipt: {
          externalInvoiceId: "QB-1",
          status: "open",
          verifiedAt: "2026-11-20T12:00:00Z",
        },
      }),
    ).toBe("verified-open");
    expect(
      mapAccountingStatus({
        ...base("verified"),
        receipt: {
          externalInvoiceId: "QB-1",
          status: "paid",
          verifiedAt: "2026-11-20T12:00:00Z",
        },
      }),
    ).toBe("verified-paid");
    expect(
      mapAccountingStatus({
        ...base("verified"),
        receipt: {
          externalInvoiceId: "QB-1",
          status: "void",
          verifiedAt: "2026-11-20T12:00:00Z",
        },
      }),
    ).toBe("verified-void");
  });

  it("never claims verification without a receipt", () => {
    expect(mapAccountingStatus(base("verified"))).toBe("unknown");
    expect(mapAccountingStatus({ ...base("verified"), receipt: null })).toBe(
      "unknown",
    );
  });

  it("rejects an undocumented status", () => {
    expect(() =>
      mapAccountingStatus({ status: "bogus" as never, discrepancy: null }),
    ).toThrow(ProjectBillingError);
  });

  it("rejects an undocumented receipt status", () => {
    expect(() =>
      mapAccountingStatus({
        ...base("verified"),
        receipt: {
          externalInvoiceId: "QB-1",
          status: "bogus" as never,
          verifiedAt: "2026-11-20T12:00:00Z",
        },
      }),
    ).toThrow(ProjectBillingError);
  });
});

describe("mapBillingResponse", () => {
  it("maps milestones, accounting and the summary", () => {
    const view = mapBillingResponse(billingPayload());
    expect(view.currency).toBe("USD");
    expect(view.accountingConnected).toBe(true);
    expect(view.summary).toEqual({
      scheduledMinor: 1000000,
      verifiedInvoicedMinor: 250000,
      verifiedPaidMinor: 250000,
      unverifiedMinor: 750000,
      outstandingVerifiedMinor: 0,
    });
    expect(view.milestones).toHaveLength(2);
    expect(view.milestones[0]).toEqual({
      id: "milestone-1",
      sequence: 1,
      kind: "deposit",
      label: "Deposit",
      amountMinor: 250000,
      eligibility: "eligible",
      accounting: "verified-paid",
      discrepancy: null,
      externalInvoiceId: "QB-1001",
      verifiedAt: "2026-11-20T12:00:00Z",
    });
    expect(view.milestones[1].accounting).toBe("not-requested");
    expect(view.milestones[1].externalInvoiceId).toBeNull();
    expect(view.milestones[1].verifiedAt).toBeNull();
    expect(view.milestones[1].discrepancy).toBe("Awaiting inspection");
  });

  it("reflects a disconnected accounting integration", () => {
    expect(
      mapBillingResponse({ ...billingPayload(), accountingConnected: false })
        .accountingConnected,
    ).toBe(false);
  });

  it("rejects an unsupported currency", () => {
    const payload = billingPayload();
    expect(() =>
      mapBillingResponse({
        ...payload,
        summary: { ...payload.summary, currency: "JPY" as never },
      }),
    ).toThrow(ProjectBillingError);
  });

  it("rejects non-integer money", () => {
    const payload = billingPayload();
    expect(() =>
      mapBillingResponse({
        ...payload,
        summary: { ...payload.summary, scheduledMinor: 1000.5 },
      }),
    ).toThrow(ProjectBillingError);
  });

  it("rejects a milestone currency that differs from the summary", () => {
    const payload = billingPayload();
    const milestones = payload.milestones.map((milestone, index) =>
      index === 0 ? { ...milestone, currency: "CAD" as const } : milestone,
    );
    expect(() => mapBillingResponse({ ...payload, milestones })).toThrow(
      ProjectBillingError,
    );
  });

  it("rejects an undocumented milestone kind", () => {
    const payload = billingPayload();
    const milestones = payload.milestones.map((milestone, index) =>
      index === 0 ? { ...milestone, kind: "bonus" as never } : milestone,
    );
    expect(() => mapBillingResponse({ ...payload, milestones })).toThrow(
      ProjectBillingError,
    );
  });

  it("rejects a non-boolean accountingConnected flag", () => {
    expect(() =>
      mapBillingResponse({
        ...billingPayload(),
        accountingConnected: "yes" as never,
      }),
    ).toThrow(ProjectBillingError);
  });
});

describe("mapChangeOrdersResponse", () => {
  it("maps change orders and the revised total", () => {
    expect(mapChangeOrdersResponse(changeOrdersPayload())).toEqual({
      changeOrders: [
        {
          id: "co-1",
          sequence: 1,
          state: "approved",
          reason: "Added spa",
          deltaMinor: 125000,
          createdBy: "user-1",
          approvedBy: "user-2",
          createdByName: null,
          approvedByName: null,
          selfApproved: false,
        },
      ],
      controls: { "co-1": { lockVersion: 3, contentHash: "a".repeat(64) } },
      revisedTotal: { currency: "USD", amountMinor: 1125000 },
    });
  });

  it("accepts the flat deltaMinor alternative and requires a lock version", () => {
    const [order] = changeOrdersPayload().changeOrders;
    const flat = { ...order, delta: undefined, deltaMinor: 5000 };
    expect(
      mapChangeOrdersResponse({
        changeOrders: [flat],
        revisedTotal: { currency: "USD", amountMinor: 1 },
      }).changeOrders[0].deltaMinor,
    ).toBe(5000);
    expect(() =>
      mapChangeOrdersResponse({
        changeOrders: [{ ...order, lockVersion: undefined }],
        revisedTotal: { currency: "USD", amountMinor: 1 },
      }),
    ).toThrow(/lockVersion/);
  });

  it("keeps an unapproved change order's approver null", () => {
    const payload = changeOrdersPayload();
    const changeOrders = payload.changeOrders.map((order) => ({
      ...order,
      approvedBy: null,
      state: "draft" as const,
    }));
    expect(
      mapChangeOrdersResponse({ ...payload, changeOrders }).changeOrders[0]
        .approvedBy,
    ).toBeNull();
  });

  it("accepts an empty change-order list", () => {
    const payload = changeOrdersPayload();
    expect(
      mapChangeOrdersResponse({ ...payload, changeOrders: [] }).changeOrders,
    ).toEqual([]);
  });

  it("rejects an undocumented change-order state", () => {
    const payload = changeOrdersPayload();
    const changeOrders = payload.changeOrders.map((order) => ({
      ...order,
      state: "signed" as never,
    }));
    expect(() => mapChangeOrdersResponse({ ...payload, changeOrders })).toThrow(
      ProjectBillingError,
    );
  });

  it("rejects non-integer deltas", () => {
    const payload = changeOrdersPayload();
    const changeOrders = payload.changeOrders.map((order) => ({
      ...order,
      delta: { currency: "USD" as const, amountMinor: 12.5 },
    }));
    expect(() => mapChangeOrdersResponse({ ...payload, changeOrders })).toThrow(
      ProjectBillingError,
    );
  });

  it("rejects a missing revised total", () => {
    expect(() => mapChangeOrdersResponse({ changeOrders: [] })).toThrow(
      ProjectBillingError,
    );
  });
});
