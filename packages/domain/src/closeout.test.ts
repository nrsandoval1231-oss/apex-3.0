import { describe, expect, it } from "vitest";
import {
  canMarkProjectComplete,
  confirmCloseout,
  evaluateCloseoutReadiness,
  projectAccess,
  type CloseoutInput,
  type CloseoutMilestone,
} from "./closeout.js";
import { UNRECONCILED, type BillingMilestone } from "./billing.js";

const milestone = (
  id: string,
  over: Partial<CloseoutMilestone> = {},
): CloseoutMilestone => ({
  id,
  name: `Milestone ${id}`,
  required: true,
  status: "complete",
  evidenceSatisfied: true,
  ...over,
});
const billing = (
  id: string,
  amountCents: number,
  status: BillingMilestone["reconciliation"]["status"] = "reconciled",
): BillingMilestone => ({
  id,
  constructionMilestoneId: `m-${id}`,
  label: `Draw ${id}`,
  amountCents,
  eligibility: "eligible",
  eligibilityBasis: { completionId: "c", at: "2026-11-26T00:00:00.000Z" },
  invoiceReference: {
    state: "referenced",
    reference: "INV",
    recordedBy: "u",
    recordedAt: "t",
  },
  paymentReference: {
    state: "referenced",
    reference: "PAY",
    recordedBy: "u",
    recordedAt: "t",
  },
  reconciliation: { ...UNRECONCILED, status },
});
const ready = (): CloseoutInput => ({
  projectStatus: "complete",
  milestones: [milestone("1"), milestone("2")],
  // 3,000,000 + 7,000,000 = 10,000,000 cents.
  billing: [billing("1", 3_000_000), billing("2", 7_000_000)],
  contractTotalCents: 10_000_000,
  openChangeOrderIds: [],
});
const codes = (input: CloseoutInput) =>
  evaluateCloseoutReadiness(input).blockers.map((b) => b.code);

describe("closeout readiness", () => {
  it("is ready only when everything is complete, reconciled and settled", () => {
    expect(evaluateCloseoutReadiness(ready())).toEqual({
      ready: true,
      blockers: [],
    });
  });
  it("blocks on every missing condition with a specific reason", () => {
    expect(codes({ ...ready(), projectStatus: "active" })).toEqual([
      "project_not_complete",
    ]);
    expect(
      codes({
        ...ready(),
        milestones: [milestone("1"), milestone("2", { status: "planned" })],
      }),
    ).toEqual(["milestone_incomplete"]);
    expect(
      codes({
        ...ready(),
        milestones: [milestone("1", { evidenceSatisfied: false })],
      }),
    ).toEqual(["milestone_evidence_missing"]);
    expect(codes({ ...ready(), milestones: [] })).toEqual(["no_milestones"]);
    expect(codes({ ...ready(), billing: [] })).toEqual(["no_billing_schedule"]);
    expect(codes({ ...ready(), openChangeOrderIds: ["co1", "co2"] })).toEqual([
      "open_change_order",
      "open_change_order",
    ]);
  });
  it("requires an explicit reconciliation status on every billing milestone", () => {
    expect(
      codes({
        ...ready(),
        billing: [
          billing("1", 3_000_000),
          billing("2", 7_000_000, "unreconciled"),
        ],
      }),
    ).toEqual(["billing_unreconciled"]);
    expect(
      codes({
        ...ready(),
        billing: [
          billing("1", 3_000_000),
          billing("2", 7_000_000, "discrepancy"),
        ],
      }),
    ).toEqual(["billing_discrepancy"]);
    expect(
      codes({
        ...ready(),
        billing: [
          billing("1", 3_000_000),
          billing("2", 7_000_000, "not_applicable"),
        ],
      }),
    ).toEqual([]);
  });
  it("blocks when the schedule does not equal the contract total to the cent", () => {
    expect(codes({ ...ready(), contractTotalCents: 10_000_001 })).toEqual([
      "schedule_total_mismatch",
    ]);
    expect(codes({ ...ready(), contractTotalCents: null })).toEqual([
      "schedule_total_mismatch",
    ]);
  });
  it("ignores milestones not marked required", () => {
    expect(
      codes({
        ...ready(),
        milestones: [
          milestone("1"),
          milestone("x", { required: false, status: "planned" }),
        ],
      }),
    ).toEqual([]);
  });
});

describe("closeout confirmation", () => {
  const confirm = (over: Partial<Parameters<typeof confirmCloseout>[0]> = {}) =>
    confirmCloseout({
      ...ready(),
      role: "admin",
      actorId: "owner",
      at: "2026-12-01T09:00:00.000Z",
      note: "Reconciled with accounting",
      ...over,
    });
  it("lets only an administrator close a ready project, producing the closed status", () => {
    expect(confirm()).toEqual({
      ok: true,
      nextStatus: "closed",
      confirmation: {
        confirmedBy: "owner",
        confirmedAt: "2026-12-01T09:00:00.000Z",
        note: "Reconciled with accounting",
      },
    });
    expect(confirm({ role: "manager" })).toMatchObject({
      ok: false,
      code: "forbidden",
    });
    expect(confirm({ role: "member" })).toMatchObject({
      ok: false,
      code: "forbidden",
    });
  });
  it("refuses a project that is not ready and surfaces the blockers", () => {
    const r = confirm({ openChangeOrderIds: ["co1"] });
    expect(r).toMatchObject({ ok: false, code: "not_ready" });
    if (!r.ok)
      expect(r.blockers.map((b) => b.code)).toEqual(["open_change_order"]);
  });
  it("requires a confirmation note", () => {
    expect(confirm({ note: " " })).toMatchObject({
      ok: false,
      code: "note_required",
    });
  });
});

describe("completion and closure are distinct states", () => {
  it("keeps construction writable only before completion and financial records writable until closure", () => {
    expect(projectAccess("active")).toEqual({
      construction: true,
      financial: true,
      readOnly: false,
    });
    expect(projectAccess("complete")).toEqual({
      construction: false,
      financial: true,
      readOnly: false,
    });
    expect(projectAccess("closed")).toEqual({
      construction: false,
      financial: false,
      readOnly: true,
    });
    expect(projectAccess("cancelled")).toEqual({
      construction: false,
      financial: false,
      readOnly: true,
    });
  });
  it("allows marking complete only when every required milestone is done with evidence", () => {
    expect(canMarkProjectComplete([milestone("1"), milestone("2")])).toEqual({
      ok: true,
      incomplete: [],
    });
    expect(
      canMarkProjectComplete([
        milestone("1"),
        milestone("2", { status: "planned" }),
        milestone("3", { evidenceSatisfied: false }),
      ]),
    ).toEqual({
      ok: false,
      incomplete: ["2", "3"],
    });
    expect(
      canMarkProjectComplete([
        milestone("x", { required: false, status: "planned" }),
      ]).ok,
    ).toBe(true);
  });
});
