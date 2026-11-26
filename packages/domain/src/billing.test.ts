import { describe, expect, it } from "vitest";
import {
  UNKNOWN_REFERENCE,
  checkSchedule,
  grantEligibility,
  hasExternalReference,
  newBillingMilestone,
  recordReconciliation,
  recordReference,
  reopenBlockedByReferences,
  revokeEligibility,
  validateReferenceText,
  type BillingMilestone,
  type CompletionEvidence,
} from "./billing.js";

function make(overrides: Partial<BillingMilestone> = {}): BillingMilestone {
  const created = newBillingMilestone({
    id: "b1",
    constructionMilestoneId: "m1",
    label: "Structure draw",
    amountCents: 1_500_000,
  });
  if (!created.ok) throw new Error("fixture");
  return { ...created.milestone, ...overrides };
}
const completion: CompletionEvidence = {
  milestoneId: "m1",
  milestoneStatus: "complete",
  completionId: "c1",
  completedAt: "2026-11-26T10:00:00.000Z",
  completedByRole: "manager",
  gatesSatisfied: true,
};
const eligible = () => {
  const r = grantEligibility(make(), completion, "active");
  if (!r.ok) throw new Error("fixture");
  return r.milestone;
};
const staff = {
  role: "manager" as const,
  actorId: "u1",
  at: "2026-11-27T10:00:00.000Z",
  projectStatus: "active",
};

describe("schedule arithmetic in integer cents", () => {
  const item = (id: string, link: string, amountCents: number) => ({
    id,
    constructionMilestoneId: link,
    amountCents,
  });
  it("sums by hand: 2,500,000 + 3,750,050 + 1,249,950 = 7,500,000", () => {
    const check = checkSchedule(
      [
        item("a", "m1", 2_500_000),
        item("b", "m2", 3_750_050),
        item("c", "m3", 1_249_950),
      ],
      7_500_000,
    );
    expect(check).toMatchObject({
      sumCents: 7_500_000,
      differenceCents: 0,
      status: "matches",
    });
  });
  it("reports under and over by the exact cent difference", () => {
    expect(checkSchedule([item("a", "m1", 99_999)], 100_000)).toMatchObject({
      status: "under",
      differenceCents: -1,
    });
    expect(
      checkSchedule(
        [item("a", "m1", 60_001), item("b", "m2", 40_000)],
        100_000,
      ),
    ).toMatchObject({
      status: "over",
      differenceCents: 1,
    });
  });
  it("avoids float drift: three thirds of 1,000,001 cents are not assumed to sum", () => {
    // 333,333 + 333,333 + 333,335 = 1,000,001 exactly; 3 * 333,334 = 1,000,002 is over by one.
    expect(
      checkSchedule(
        [
          item("a", "m1", 333_333),
          item("b", "m2", 333_333),
          item("c", "m3", 333_335),
        ],
        1_000_001,
      ).status,
    ).toBe("matches");
    expect(
      checkSchedule(
        [
          item("a", "m1", 333_334),
          item("b", "m2", 333_334),
          item("c", "m3", 333_334),
        ],
        1_000_001,
      ),
    ).toMatchObject({ status: "over", differenceCents: 1 });
  });
  it("is invalid for non-integer, non-positive, repeated and double-linked entries", () => {
    expect(checkSchedule([item("a", "m1", 10.5)], 100).status).toBe("invalid");
    expect(checkSchedule([item("a", "m1", 0)], 100).status).toBe("invalid");
    expect(
      checkSchedule([item("a", "m1", 50), item("b", "m1", 50)], 100).status,
    ).toBe("invalid");
    expect(
      checkSchedule([item("a", "m1", 50), item("a", "m2", 50)], 100).status,
    ).toBe("invalid");
    expect(checkSchedule([item("a", "m1", 100)], 0).status).toBe("invalid");
    expect(
      checkSchedule(
        [item("a", "m1", Number.MAX_SAFE_INTEGER), item("b", "m2", 1)],
        100,
      ).status,
    ).toBe("invalid");
  });
  it("rejects invalid milestones at creation", () => {
    for (const amountCents of [
      0,
      -5,
      1.5,
      Number.NaN,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(
        newBillingMilestone({
          id: "x",
          constructionMilestoneId: "m",
          label: "L",
          amountCents,
        }).ok,
      ).toBe(false);
  });
});

describe("eligibility state machine", () => {
  it("starts not eligible with every reference unknown", () => {
    const b = make();
    expect(b.eligibility).toBe("not_eligible");
    expect(b.invoiceReference.state).toBe("unknown");
    expect(b.paymentReference.state).toBe("unknown");
    expect(b.reconciliation.status).toBe("unreconciled");
  });
  it("becomes eligible only through the linked milestone completed by a manager with evidence", () => {
    const r = grantEligibility(make(), completion, "active");
    expect(r).toMatchObject({ ok: true, changed: true });
    if (!r.ok) return;
    expect(r.milestone.eligibility).toBe("eligible");
    expect(r.milestone.eligibilityBasis).toEqual({
      completionId: "c1",
      at: completion.completedAt,
    });
    // Eligibility alone proves neither an invoice nor a payment.
    expect(r.milestone.invoiceReference.state).toBe("unknown");
    expect(r.milestone.paymentReference.state).toBe("unknown");
  });
  it("refuses a different milestone, an incomplete one, unauthorized or evidence-less completion", () => {
    expect(
      grantEligibility(make(), { ...completion, milestoneId: "m2" }, "active"),
    ).toMatchObject({ code: "wrong_milestone" });
    expect(
      grantEligibility(
        make(),
        { ...completion, milestoneStatus: "planned" },
        "active",
      ),
    ).toMatchObject({ code: "not_complete" });
    expect(
      grantEligibility(
        make(),
        { ...completion, completedByRole: "member" },
        "active",
      ),
    ).toMatchObject({ code: "unauthorized_completion" });
    expect(
      grantEligibility(
        make(),
        { ...completion, gatesSatisfied: false },
        "active",
      ),
    ).toMatchObject({ code: "gates_unmet" });
    expect(grantEligibility(make(), completion, "closed")).toMatchObject({
      code: "project_read_only",
    });
  });
  it("is idempotent for the same completion", () => {
    const first = eligible();
    expect(grantEligibility(first, completion, "active")).toMatchObject({
      ok: true,
      changed: false,
    });
  });
  it("revokes only with a reason, authority and no external reference", () => {
    const r = revokeEligibility(eligible(), {
      role: "admin",
      reason: "Milestone reopened",
      projectStatus: "active",
    });
    expect(r).toMatchObject({ ok: true });
    if (r.ok)
      expect(r.milestone).toMatchObject({
        eligibility: "not_eligible",
        eligibilityBasis: null,
      });
    expect(
      revokeEligibility(eligible(), {
        role: "member",
        reason: "Milestone reopened",
        projectStatus: "active",
      }),
    ).toMatchObject({ code: "forbidden" });
    expect(
      revokeEligibility(eligible(), {
        role: "admin",
        reason: "",
        projectStatus: "active",
      }),
    ).toMatchObject({ code: "reason_required" });
    expect(
      revokeEligibility(make(), {
        role: "admin",
        reason: "Milestone reopened",
        projectStatus: "active",
      }),
    ).toMatchObject({ code: "not_eligible" });
  });
  it("cannot revoke once an external reference exists, and reopen is blocked by it", () => {
    const referenced = recordReference(eligible(), "invoice", {
      ...staff,
      reference: "INV-1042",
    });
    if (!referenced.ok) throw new Error("fixture");
    expect(
      revokeEligibility(referenced.milestone, {
        role: "admin",
        reason: "Milestone reopened",
        projectStatus: "active",
      }),
    ).toMatchObject({
      code: "external_reference_exists",
    });
    expect(reopenBlockedByReferences("m1", [referenced.milestone])).toBe(true);
    expect(reopenBlockedByReferences("m1", [eligible()])).toBe(false);
    expect(reopenBlockedByReferences("other", [referenced.milestone])).toBe(
      false,
    );
  });
});

describe("external references stay unverified and unknown stays unknown", () => {
  it("records a reference only on an eligible billing milestone, as referenced and never verified", () => {
    expect(
      recordReference(make(), "invoice", { ...staff, reference: "INV-1" }),
    ).toMatchObject({ code: "not_eligible" });
    const r = recordReference(eligible(), "payment", {
      ...staff,
      reference: "  DEP-77  ",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.milestone.paymentReference).toEqual({
      state: "referenced",
      reference: "DEP-77",
      recordedBy: "u1",
      recordedAt: staff.at,
    });
    // Recording one reference leaves the other unknown.
    expect(r.milestone.invoiceReference).toEqual(UNKNOWN_REFERENCE);
  });
  it("denies members and closed projects, and rejects links and empty text", () => {
    expect(
      recordReference(eligible(), "invoice", {
        ...staff,
        role: "member",
        reference: "INV-1",
      }),
    ).toMatchObject({ code: "forbidden" });
    expect(
      recordReference(eligible(), "invoice", {
        ...staff,
        projectStatus: "closed",
        reference: "INV-1",
      }),
    ).toMatchObject({ code: "project_read_only" });
    for (const bad of [
      "",
      "   ",
      "https://qbo.example/invoice/1",
      "www.example.com",
      "javascript:alert(1)",
      "a\nb",
      "x".repeat(201),
    ])
      expect(
        recordReference(eligible(), "invoice", { ...staff, reference: bad }),
      ).toMatchObject({ code: "invalid_reference" });
    expect(validateReferenceText("INV-2026-0042")).toBe("INV-2026-0042");
  });
  it("can never produce a verified state, whatever the input", () => {
    const hostile = [
      "verified",
      "paid",
      { state: "verified" },
      "INV-1",
    ] as unknown as string[];
    let m = eligible();
    const seen = new Set<string>();
    for (const reference of hostile) {
      for (const kind of ["invoice", "payment"] as const) {
        const r = recordReference(m, kind, { ...staff, reference });
        if (r.ok) m = r.milestone;
        seen.add(m.invoiceReference.state);
        seen.add(m.paymentReference.state);
      }
    }
    for (const status of [
      "reconciled",
      "discrepancy",
      "not_applicable",
      "unreconciled",
    ] as const) {
      const r = recordReconciliation(m, {
        ...staff,
        status,
        note: "checked against ledger",
      });
      if (r.ok) {
        seen.add(r.milestone.invoiceReference.state);
        seen.add(r.milestone.paymentReference.state);
      }
    }
    expect(seen.has("verified")).toBe(false);
    expect([...seen].every((s) => s === "unknown" || s === "referenced")).toBe(
      true,
    );
  });
  it("keeps unknown unknown through eligibility, revocation and every reconciliation outcome", () => {
    let m = make();
    const states = () => [m.invoiceReference.state, m.paymentReference.state];
    expect(states()).toEqual(["unknown", "unknown"]);
    const granted = grantEligibility(m, completion, "active");
    if (!granted.ok) throw new Error("fixture");
    m = granted.milestone;
    expect(states()).toEqual(["unknown", "unknown"]);
    for (const status of [
      "discrepancy",
      "not_applicable",
      "unreconciled",
    ] as const) {
      const r = recordReconciliation(m, {
        ...staff,
        status,
        note: "explicit status recorded",
      });
      expect(r.ok).toBe(true);
      if (r.ok) m = r.milestone;
      expect(states()).toEqual(["unknown", "unknown"]);
    }
    const revoked = revokeEligibility(m, {
      role: "admin",
      reason: "Milestone reopened",
      projectStatus: "active",
    });
    if (!revoked.ok) throw new Error("fixture");
    m = revoked.milestone;
    expect(states()).toEqual(["unknown", "unknown"]);
    expect(hasExternalReference(m)).toBe(false);
  });
});

describe("reconciliation", () => {
  it("cannot be confirmed while either reference is unknown", () => {
    expect(
      recordReconciliation(eligible(), {
        ...staff,
        status: "reconciled",
        note: "matches ledger",
      }),
    ).toMatchObject({
      code: "references_unknown",
    });
    const invoice = recordReference(eligible(), "invoice", {
      ...staff,
      reference: "INV-9",
    });
    if (!invoice.ok) throw new Error("fixture");
    expect(
      recordReconciliation(invoice.milestone, {
        ...staff,
        status: "reconciled",
        note: "matches ledger",
      }),
    ).toMatchObject({
      code: "references_unknown",
    });
  });
  it("is confirmed with both references, a note and authority", () => {
    let m = eligible();
    for (const kind of ["invoice", "payment"] as const) {
      const r = recordReference(m, kind, { ...staff, reference: `${kind}-1` });
      if (!r.ok) throw new Error("fixture");
      m = r.milestone;
    }
    const r = recordReconciliation(m, {
      ...staff,
      status: "reconciled",
      note: "matches ledger",
    });
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.milestone.reconciliation).toEqual({
        status: "reconciled",
        note: "matches ledger",
        recordedBy: "u1",
        recordedAt: staff.at,
      });
    expect(
      recordReconciliation(m, {
        ...staff,
        role: "member",
        status: "reconciled",
        note: "matches ledger",
      }),
    ).toMatchObject({ code: "forbidden" });
    expect(
      recordReconciliation(m, { ...staff, status: "reconciled", note: "" }),
    ).toMatchObject({ code: "note_required" });
  });
  it("cannot reconcile a milestone that never became eligible, but can mark it not applicable", () => {
    expect(
      recordReconciliation(make(), {
        ...staff,
        status: "reconciled",
        note: "matches ledger",
      }),
    ).toMatchObject({ code: "not_eligible" });
    expect(
      recordReconciliation(make(), {
        ...staff,
        status: "not_applicable",
        note: "Removed by change order",
      }).ok,
    ).toBe(true);
  });
  it("is accepted on a completed project and refused once closed", () => {
    expect(
      recordReconciliation(make(), {
        ...staff,
        projectStatus: "complete",
        status: "discrepancy",
        note: "amount differs",
      }).ok,
    ).toBe(true);
    expect(
      recordReconciliation(make(), {
        ...staff,
        projectStatus: "closed",
        status: "discrepancy",
        note: "amount differs",
      }),
    ).toMatchObject({ code: "project_read_only" });
  });
});
