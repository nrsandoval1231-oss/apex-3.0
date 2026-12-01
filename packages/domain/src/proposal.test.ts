import { describe, expect, it } from "vitest";
import {
  calculateProposalFinancials,
  ALLOWANCE_QUALIFICATION_PLACEHOLDER,
  assessProposalReadiness,
  createProposalSnapshot,
  customerProposalView,
  canonicalProposalJson,
  assertProposalTransition,
  assertProposalShareReissue,
  isProposalDate,
  proposalExpiryTime,
  ProposalInputError,
  type ProposalFinancialInput,
  type ProposalSnapshot,
  type ProposalSourceReference,
} from "./proposal";
const ref: ProposalSourceReference = {
  module: "manual-verified",
  recordId: "quote-1",
  revision: "1",
  provenance: "Fictional independent test quote",
  effectiveFrom: "2026-01-01",
  effectiveTo: "2026-12-31",
};
const usd = (amountMinor: number) => ({
  currency: "USD" as const,
  amountMinor,
});
function finance(): ProposalFinancialInput {
  return {
    currency: "USD",
    lines: [
      {
        id: "direct",
        scopeId: "shell",
        description: "Fictional shell quote",
        kind: "direct",
        amount: usd(100000),
        reimbursable: true,
        source: ref,
      },
      {
        id: "allowance",
        scopeId: "finish",
        description: "Documented finish allowance",
        kind: "allowance",
        amount: usd(20000),
        reimbursable: true,
        source: ref,
      },
      {
        id: "tax",
        scopeId: "tax",
        description: "Provided tax amount",
        kind: "tax",
        amount: usd(6000),
        reimbursable: true,
        source: ref,
      },
    ],
    terms: {
      id: "contract-a",
      revision: "3",
      sourceReference: "Fictional contract test fixture",
      fee: {
        kind: "percentage",
        basisCategories: ["direct", "allowance"],
        rateBps: 1250,
      },
      disclosure: "summary",
    },
    committed: usd(80000),
    actual: usd(40000),
    forecast: usd(125000),
  };
}
function available<T>(value: T) {
  return {
    status: "available" as const,
    value,
    reference: ref,
    verified: true,
  };
}
function snapshot(): ProposalSnapshot {
  return {
    schemaVersion: 1,
    createdAt: "2026-06-01T00:00:00.000Z",
    customer: { id: "customer-1", name: "Fictional homeowner" },
    opportunity: { id: "opportunity-1", title: "Fictional pool" },
    site: {
      propertyId: "property-1",
      label: "",
      address: "1 Fictional Way, Lubbock, TX 79401",
    },
    design: available({
      id: "design-1",
      revision: "1",
      title: "Measured design",
      description: "Customer supplied narrative",
      sourceReference: "Fixture plan",
      measurementsVerified: true,
      geometry: {
        schemaVersion: 1,
        unit: "ft",
        length: 20,
        width: 10,
        profile: [{ length: 20, startDepth: 4, endDepth: 4 }],
      },
    }),
    takeoff: available({
      revision: "1",
      quantities: [
        {
          code: "water-volume",
          quantity: 800,
          unit: "ft³",
          formula: "20×10×4",
          sourceRevision: "1",
          validationStatus: "validated",
        },
      ],
    }),
    bom: available({
      revision: "1",
      lines: [
        {
          id: "shell",
          description: "Specified shell fixture",
          quantity: 1,
          unit: "assembly",
          assemblyVersion: "shell-v1",
          sourceRevision: "1",
        },
      ],
    }),
    materials: available([
      {
        id: "finish",
        name: "Verified finish fixture",
        category: "interior",
        manufacturer: "Fixture supplier",
        sku: "PRIVATE-SKU",
        description: "Specified texture",
        assemblyReference: "finish-v1",
      },
    ]),
    pricing: available({
      records: [{ id: "private-price", amount: usd(100000), source: ref }],
      internalMargin: 5000,
    }),
    financial: available(finance()),
    scope: {
      inclusions: ["Specified shell"],
      exclusions: ["Landscaping"],
      allowances: [
        {
          id: "finish",
          description: "Finish allowance",
          financialLineId: "allowance",
          qualification: "Reconciled to actual selection",
        },
      ],
    },
    assets: {
      rendererVersion: "proposal-v1",
      logo: { path: "/brand/approved-logo", sha256: "a".repeat(64) },
      fonts: [{ path: "/fonts/montserrat", sha256: "b".repeat(64) }],
    },
    expiresAt: "2026-12-01T00:00:00.000Z",
  };
}

describe("proposal financial references", () => {
  it("independently totals $1,000 direct + $200 allowance + $150 fee + $60 tax = $1,410 without double counting operational costs", () => {
    const r = calculateProposalFinancials(finance());
    expect(r.estimatedCustomerTotal).toEqual(usd(141000));
    expect(r.builderFee).toEqual(usd(15000));
    expect(r.customerReimbursables).toEqual(usd(120000));
    expect(r.committed).toEqual(usd(80000));
    expect(r.actual).toEqual(usd(40000));
    expect(r.forecast).toEqual(usd(125000));
  });
  it("uses explicit contractual basis rather than a universal markup", () => {
    const f = finance();
    f.terms.fee = {
      kind: "percentage",
      basisCategories: ["direct"],
      rateBps: 1000,
    };
    expect(
      calculateProposalFinancials(f).estimatedCustomerTotal.amountMinor,
    ).toBe(136000);
    f.terms.fee = { kind: "fixed", amount: usd(12345) };
    expect(
      calculateProposalFinancials(f).estimatedCustomerTotal.amountMinor,
    ).toBe(138345);
  });
  it("rounds 0.5 minor unit half up with integer arithmetic", () => {
    const f = finance();
    f.lines = f.lines.slice(0, 1);
    f.lines[0].amount = usd(1);
    f.terms.fee = {
      kind: "percentage",
      basisCategories: ["direct"],
      rateBps: 5000,
    };
    expect(calculateProposalFinancials(f).builderFee.amountMinor).toBe(1);
  });
  it("does not charge exclusions or nonreimbursable internal costs and includes signed change credits", () => {
    const f = finance();
    f.lines.push(
      {
        id: "internal",
        scopeId: "internal",
        description: "Internal cost",
        kind: "direct",
        amount: usd(10000),
        reimbursable: false,
        source: ref,
      },
      {
        id: "excluded",
        scopeId: "excluded",
        description: "Excluded item",
        kind: "excluded",
        amount: usd(99999),
        reimbursable: false,
        source: ref,
      },
      {
        id: "credit",
        scopeId: "credit",
        description: "Approved scope credit",
        kind: "change-order",
        amount: usd(-10000),
        reimbursable: true,
        source: ref,
      },
    );
    f.terms.fee = {
      kind: "percentage",
      basisCategories: ["direct", "allowance", "change-order"],
      rateBps: 1250,
    };
    const r = calculateProposalFinancials(f);
    expect(r.estimatedCustomerTotal.amountMinor).toBe(129750);
    expect(r.exclusions.amountMinor).toBe(99999);
    expect(r.changeOrders.amountMinor).toBe(-10000);
  });
  it.each([NaN, Infinity, 0.1, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid minor units %s",
    (amount) => {
      const f = finance();
      f.lines[0].amount = usd(amount);
      expect(() => calculateProposalFinancials(f)).toThrow();
    },
  );
  it("rejects mixed currency, unknown currency, duplicate scopes/allowances and unsafe totals", () => {
    const f = finance();
    f.lines[0].amount.currency = "EUR";
    expect(() => calculateProposalFinancials(f)).toThrow();
    f.lines[0].amount.currency = "USD";
    f.lines[1].scopeId = "shell";
    expect(() => calculateProposalFinancials(f)).toThrow();
    f.lines[1].scopeId = "finish";
    f.lines[0].amount.amountMinor = Number.MAX_SAFE_INTEGER;
    expect(() => calculateProposalFinancials(f)).toThrow();
    expect(() =>
      calculateProposalFinancials({ ...f, currency: "JPY" as never }),
    ).toThrow();
  });
});
describe("proposal readiness and immutable evidence", () => {
  it("does not accept empty verified source objects as completed upstream engineering", () => {
    const s = snapshot();
    s.takeoff = available({});
    s.bom = available({});
    s.pricing = available({});
    expect(assessProposalReadiness(s, "preliminary", true).state).toBe(
      "Preliminary",
    );
    expect(assessProposalReadiness(s, "contract-ready", true).state).toBe(
      "Blocked",
    );
  });
  it("customer summary does not reveal nonreimbursable internal cost amounts", () => {
    const s = snapshot();
    if (s.financial.status === "available")
      s.financial.value.lines.push({
        id: "private",
        scopeId: "private",
        description: "Internal negotiation",
        kind: "direct",
        amount: usd(77777),
        reimbursable: false,
        source: ref,
      });
    const view = customerProposalView(s);
    expect(view.investment?.summary?.estimatedDirectCosts.amountMinor).toBe(
      100000,
    );
    expect(JSON.stringify(view)).not.toContain("77777");
  });

  it("rejects malformed measured geometry rather than labeling it valid", () => {
    const s = snapshot();
    if (s.design.status === "available" && s.design.value.geometry)
      s.design.value.geometry.length = -20;
    expect(assessProposalReadiness(s, "preliminary", true).state).toBe(
      "Blocked",
    );
  });
  it("retains safe integer precision when the intermediate bps product exceeds Number range", () => {
    const f = finance();
    f.lines = f.lines.slice(0, 1);
    f.lines[0].amount = usd(4000000000000001);
    f.terms.fee = {
      kind: "percentage",
      basisCategories: ["direct"],
      rateBps: 3333,
    };
    expect(calculateProposalFinancials(f).builderFee.amountMinor).toBe(
      1333200000000000,
    );
  });
  it("uses effective-date inclusive boundaries and rejects malformed calendar dates", () => {
    const s = snapshot();
    if (s.pricing.status === "available")
      s.pricing.reference = { ...ref, effectiveTo: "2026-06-01" };
    s.createdAt = "2026-06-01T23:59:59.999Z";
    expect(assessProposalReadiness(s, "contract-ready", true).state).toBe(
      "Ready",
    );
    s.createdAt = "2026-02-30T00:00:00.000Z";
    expect(assessProposalReadiness(s, "preliminary", true).state).toBe(
      "Blocked",
    );
  });
  it("blocks stale takeoff evidence after the selected design revision changes", () => {
    const proposal = snapshot();
    if (proposal.design.status !== "available")
      throw new Error("Fixture design unavailable");
    proposal.design.value.revision = "2";
    proposal.design.reference = { ...proposal.design.reference, revision: "2" };
    proposal.design.value.geometry = {
      schemaVersion: 1,
      unit: "ft",
      length: 40,
      width: 10,
      profile: [{ length: 40, startDepth: 4, endDepth: 4 }],
    };
    for (const requested of ["preliminary", "contract-ready"] as const) {
      const receipt = assessProposalReadiness(proposal, requested, true);
      expect(receipt.state).toBe("Blocked");
      expect(
        receipt.issues.some(
          (issue) =>
            issue.code === "source-evidence-invalid" &&
            issue.critical &&
            issue.message.includes("design revision"),
        ),
      ).toBe(true);
    }
  });
  it("blocks a design value/reference revision mismatch and stale BOM-to-takeoff lineage", () => {
    const designMismatch = snapshot();
    if (designMismatch.design.status === "available")
      designMismatch.design.reference = {
        ...designMismatch.design.reference,
        revision: "old-design",
      };
    expect(
      assessProposalReadiness(designMismatch, "preliminary", true).state,
    ).toBe("Blocked");
    const staleBom = snapshot();
    if (staleBom.takeoff.status === "available")
      staleBom.takeoff.value.revision = "takeoff-v2";
    expect(assessProposalReadiness(staleBom, "preliminary", true).state).toBe(
      "Blocked",
    );
  });
  it("accepts consistent independent design, takeoff and BOM revision chains", () => {
    const proposal = snapshot();
    if (
      proposal.design.status !== "available" ||
      proposal.takeoff.status !== "available" ||
      proposal.bom.status !== "available"
    )
      throw new Error("Fixture sources unavailable");
    proposal.design.value.revision = "design-v2";
    proposal.design.reference = {
      ...proposal.design.reference,
      revision: "design-v2",
    };
    proposal.takeoff.value = {
      revision: "takeoff-v3",
      quantities: [
        {
          code: "water-volume",
          quantity: 800,
          unit: "ft3",
          formula: "20×10×4",
          sourceRevision: "design-v2",
          validationStatus: "validated",
        },
      ],
    };
    proposal.bom.value = {
      revision: "bom-v4",
      lines: [
        {
          id: "shell",
          description: "Specified shell",
          quantity: 1,
          unit: "assembly",
          assemblyVersion: "shell-v1",
          sourceRevision: "takeoff-v3",
        },
      ],
    };
    expect(
      assessProposalReadiness(proposal, "contract-ready", true).state,
    ).toBe("Ready");
  });
  it("classifies complete pinned verified data as Ready", () =>
    expect(
      assessProposalReadiness(snapshot(), "contract-ready", true).state,
    ).toBe("Ready"));
  it("permits disclosed preliminary proposals but blocks requested contract-ready when upstream data is unavailable", () => {
    const s = snapshot();
    s.bom = { status: "unavailable", reason: "Assembly engine is unavailable" };
    expect(assessProposalReadiness(s, "preliminary", true)).toMatchObject({
      state: "Preliminary",
    });
    expect(assessProposalReadiness(s, "contract-ready", true).state).toBe(
      "Blocked",
    );
  });
  it("blocks missing authorization, inconsistent scope, stale prices and invalid financial calculations even for preliminary generation", () => {
    expect(
      assessProposalReadiness(snapshot(), "preliminary", false).state,
    ).toBe("Blocked");
    const s = snapshot();
    if (s.financial.status === "available")
      s.financial.value.lines[0].amount.amountMinor = NaN;
    expect(assessProposalReadiness(s, "preliminary", true).state).toBe(
      "Blocked",
    );
    const mismatch = snapshot();
    mismatch.scope.allowances[0].financialLineId = "direct";
    expect(assessProposalReadiness(mismatch, "preliminary", true).state).toBe(
      "Blocked",
    );
    const stale = snapshot();
    if (stale.pricing.status === "available")
      stale.pricing.reference = { ...ref, effectiveTo: "2026-01-02" };
    expect(assessProposalReadiness(stale, "preliminary", true).state).toBe(
      "Blocked",
    );
  });
  it("does not treat unverified design measurements as contract-ready", () => {
    const s = snapshot();
    if (s.design.status === "available")
      s.design.value.measurementsVerified = false;
    expect(assessProposalReadiness(s, "preliminary", true).state).toBe(
      "Preliminary",
    );
    expect(assessProposalReadiness(s, "contract-ready", true).state).toBe(
      "Blocked",
    );
  });
  it("snapshots detatched pinned inputs, hashes canonical data and preserves approved history across repricing/material changes", async () => {
    const input = snapshot();
    const first = await createProposalSnapshot(input, {
      requested: "preliminary",
      authorized: true,
    });
    if (input.financial.status === "available")
      input.financial.value.lines[0].amount.amountMinor = 200000;
    if (input.materials.status === "available")
      input.materials.value[0].name = "Changed selection";
    const second = await createProposalSnapshot(input, {
      requested: "preliminary",
      authorized: true,
    });
    expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.contentHash).not.toBe(second.contentHash);
    if (first.snapshot.financial.status === "available")
      expect(first.snapshot.financial.value.lines[0].amount.amountMinor).toBe(
        100000,
      );
    expect(Object.isFrozen(first.snapshot)).toBe(true);
    expect(
      (
        await createProposalSnapshot(snapshot(), {
          requested: "preliminary",
          authorized: true,
        })
      ).contentHash,
    ).toBe(first.contentHash);
  });
  it("canonical serialization sorts nested keys and rejects unsupported numeric/data types", () => {
    expect(canonicalProposalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      '{"a":{"c":3,"d":2},"b":1}',
    );
    expect(() => canonicalProposalJson({ bad: NaN })).toThrow();
    expect(() => canonicalProposalJson({ bad: undefined })).toThrow();
  });
  it("customer projection excludes raw prices/SKUs/operational accounting and follows contractual disclosure", () => {
    const s = snapshot();
    const view = customerProposalView(s);
    const text = JSON.stringify(view);
    expect(text).not.toContain("PRIVATE-SKU");
    expect(text).not.toContain("private-price");
    expect(text).not.toContain("internalMargin");
    expect(text).not.toContain('"committed"');
    expect(text).not.toContain('"actual"');
    expect(text).toContain("141000");
    if (s.financial.status === "available")
      s.financial.value.terms.disclosure = "total-only";
    const total = JSON.stringify(customerProposalView(s));
    expect(total).toContain("141000");
    expect(total).not.toContain("builderFee");
  });
});
describe("proposal exact-version approval boundaries", () => {
  const context = {
    role: "manager" as const,
    currentVersionId: "version-2",
    expectedVersionId: "version-2",
    customerAuthorized: false,
    readiness: "Ready" as const,
    expiresAt: "2026-12-01",
    now: "2026-06-01",
  };
  it("requires staged explicit staff transitions and denies member/automatic send", () => {
    expect(() =>
      assertProposalTransition("draft", "internal-review", context),
    ).not.toThrow();
    expect(() =>
      assertProposalTransition("draft", "shared", context),
    ).toThrow();
    expect(() =>
      assertProposalTransition("internal-review", "approved", {
        ...context,
        role: "member",
      }),
    ).toThrow();
    expect(() =>
      assertProposalTransition("approved", "shared", context),
    ).not.toThrow();
  });
  it("allows explicit manager revocation before expiry, including links without an expiration", () => {
    for (const from of ["approved", "shared", "customer-review"] as const) {
      expect(() =>
        assertProposalTransition(from, "expired", context),
      ).not.toThrow();
      expect(() =>
        assertProposalTransition(from, "expired", {
          ...context,
          expiresAt: null,
        }),
      ).not.toThrow();
      expect(() =>
        assertProposalTransition(from, "expired", {
          ...context,
          now: "2027-01-01",
        }),
      ).not.toThrow();
      expect(() =>
        assertProposalTransition(from, "expired", {
          ...context,
          role: "member",
          expiresAt: null,
        }),
      ).toThrow();
      expect(() =>
        assertProposalTransition(from, "expired", {
          ...context,
          role: "customer",
          customerAuthorized: true,
          expiresAt: null,
        }),
      ).toThrow();
    }
    for (const from of [
      "draft",
      "internal-review",
      "accepted",
      "declined",
      "revision-requested",
      "superseded",
      "expired",
    ] as const) {
      expect(() =>
        assertProposalTransition(from, "expired", {
          ...context,
          expiresAt: null,
        }),
      ).toThrow();
    }
    expect(() =>
      assertProposalTransition("shared", "expired", {
        ...context,
        expectedVersionId: "version-1",
        expiresAt: null,
      }),
    ).toThrow();
  });
  it("requires exact version and authorized customer acknowledgment, never contract execution", () => {
    expect(() =>
      assertProposalTransition("customer-review", "accepted", {
        ...context,
        role: "customer",
        customerAuthorized: true,
      }),
    ).not.toThrow();
    expect(() =>
      assertProposalTransition("customer-review", "accepted", {
        ...context,
        role: "customer",
        customerAuthorized: false,
      }),
    ).toThrow();
    expect(() =>
      assertProposalTransition("customer-review", "accepted", {
        ...context,
        role: "customer",
        customerAuthorized: true,
        expectedVersionId: "version-1",
      }),
    ).toThrow();
    expect(() =>
      assertProposalTransition("shared", "customer-review", {
        ...context,
        role: "customer",
        customerAuthorized: true,
        now: "2027-01-01",
      }),
    ).toThrow();
  });
});
describe("proposal audit corrections", () => {
  const context = {
    role: "manager" as const,
    currentVersionId: "version-2",
    expectedVersionId: "version-2",
    customerAuthorized: false,
    readiness: "Preliminary" as const,
    expiresAt: "2026-12-01",
    now: "2026-06-01",
  };
  it("throws the dedicated customer-safe error class for intentional validation failures", () => {
    const f = finance();
    f.lines[0].amount = usd(-1);
    expect(() => calculateProposalFinancials(f)).toThrow(ProposalInputError);
    expect(() => calculateProposalFinancials(f)).toThrow(RangeError);
    expect(() =>
      assertProposalTransition("draft", "approved", context),
    ).toThrow(ProposalInputError);
  });
  it("caps the percentage fee at 10000 basis points (100%), like commercial.ts", () => {
    const f = finance();
    f.terms.fee = {
      kind: "percentage",
      basisCategories: ["direct"],
      rateBps: 10000,
    };
    expect(calculateProposalFinancials(f).builderFee.amountMinor).toBe(100000);
    f.terms.fee.rateBps = 10001;
    expect(() => calculateProposalFinancials(f)).toThrow(/0 through 10000/);
  });
  it("blocks a zero customer estimate and warns when tax is excluded from it, without changing the math", () => {
    const zero = snapshot();
    if (zero.financial.status !== "available") throw new Error("fixture");
    for (const line of zero.financial.value.lines) line.reimbursable = false;
    const blocked = assessProposalReadiness(zero, "preliminary", true);
    expect(blocked.state).toBe("Blocked");
    expect(blocked.issues).toContainEqual(
      expect.objectContaining({ code: "financial-zero-total", critical: true }),
    );
    const untaxed = snapshot();
    if (untaxed.financial.status !== "available") throw new Error("fixture");
    untaxed.financial.value.lines[2].reimbursable = false;
    expect(
      calculateProposalFinancials(untaxed.financial.value)
        .estimatedCustomerTotal.amountMinor,
    ).toBe(135000);
    const preliminary = assessProposalReadiness(untaxed, "preliminary", true);
    expect(preliminary.state).toBe("Preliminary");
    expect(preliminary.issues).toEqual([
      expect.objectContaining({
        code: "tax-not-reimbursable",
        critical: false,
      }),
    ]);
    expect(assessProposalReadiness(untaxed, "contract-ready", true).state).toBe(
      "Blocked",
    );
    expect(
      assessProposalReadiness(snapshot(), "contract-ready", true).state,
    ).toBe("Ready");
  });
  it("treats a date-only expiration as lasting through that UTC day", () => {
    expect(proposalExpiryTime("2026-12-01")).toBe(
      Date.parse("2026-12-01T23:59:59.999Z"),
    );
    expect(proposalExpiryTime("2026-12-01T10:00:00.000Z")).toBe(
      Date.parse("2026-12-01T10:00:00.000Z"),
    );
    expect(isProposalDate("2026-12-01")).toBe(true);
    expect(isProposalDate("2026-12-01T10:00:00.1234Z")).toBe(false);
    expect(isProposalDate("2026-02-30")).toBe(false);
    const sameDay = snapshot();
    sameDay.expiresAt = sameDay.createdAt.slice(0, 10);
    expect(assessProposalReadiness(sameDay, "contract-ready", true).state).toBe(
      "Ready",
    );
  });
  it("lets staff replace a revoked link only for the current version during open customer review", () => {
    for (const state of ["shared", "customer-review"] as const)
      expect(() => assertProposalShareReissue(state, context)).not.toThrow();
    for (const state of [
      "draft",
      "approved",
      "accepted",
      "declined",
      "revision-requested",
      "expired",
      "superseded",
    ] as const)
      expect(() => assertProposalShareReissue(state, context)).toThrow(
        ProposalInputError,
      );
    for (const denied of [
      { ...context, role: "member" as const },
      { ...context, role: "customer" as const, customerAuthorized: true },
      { ...context, expectedVersionId: "version-1" },
      { ...context, readiness: "Blocked" as const },
      { ...context, now: "2026-12-02" },
    ])
      expect(() => assertProposalShareReissue("shared", denied)).toThrow();
    expect(() =>
      assertProposalShareReissue("shared", {
        ...context,
        now: "2026-12-01T23:59:59.000Z",
      }),
    ).not.toThrow();
  });
  it("separates the reviewer from the submitter and the version creator", () => {
    const approval = {
      ...context,
      actorId: "staff-manager",
      submittedBy: "staff-manager",
      createdBy: "staff-manager",
    };
    expect(() =>
      assertProposalTransition("internal-review", "approved", approval),
    ).toThrow("A different reviewer must approve this proposal");
    // An administrator may approve a version they created and submitted (owner decision).
    for (const own of [
      {},
      { submittedBy: "staff-member" },
      { createdBy: "staff-creator" },
    ])
      expect(() =>
        assertProposalTransition("internal-review", "approved", {
          ...approval,
          ...own,
          role: "admin",
        }),
      ).not.toThrow();
    // Administrators are still bound by the other transition rules.
    expect(() =>
      assertProposalTransition("draft", "approved", {
        ...approval,
        role: "admin",
      }),
    ).toThrow(ProposalInputError);
    // Submitted by someone else but created by the approver: still denied.
    expect(() =>
      assertProposalTransition("internal-review", "approved", {
        ...approval,
        createdBy: "staff-manager",
        submittedBy: "staff-member",
      }),
    ).toThrow("A different reviewer must approve this proposal");
    // Created by someone else but submitted by the approver: still denied.
    expect(() =>
      assertProposalTransition("internal-review", "approved", {
        ...approval,
        createdBy: "staff-creator",
        submittedBy: "staff-manager",
      }),
    ).toThrow("A different reviewer must approve this proposal");
    // A different manager may approve.
    expect(() =>
      assertProposalTransition("internal-review", "approved", {
        ...approval,
        actorId: "staff-reviewer",
      }),
    ).not.toThrow();
    // Absent submitter/creator evidence (legacy rows) leaves the prior checks intact.
    expect(() =>
      assertProposalTransition("internal-review", "approved", {
        ...context,
        actorId: "staff-manager",
        submittedBy: null,
        createdBy: null,
      }),
    ).not.toThrow();
    // The rule only governs approval; submitting your own version remains allowed.
    expect(() =>
      assertProposalTransition("draft", "internal-review", approval),
    ).not.toThrow();
  });
});

describe("allowance readiness", () => {
  it("keeps a fully documented proposal ready", () => {
    expect(
      assessProposalReadiness(snapshot(), "contract-ready", true).state,
    ).toBe("Ready");
  });
  it("makes a proposal preliminary, and blocks contract-ready, while an allowance has no qualification", () => {
    // A truly blank note is not a valid snapshot at all (it is refused), so only the
    // placeholder an estimate writes can reach this check.
    for (const qualification of [ALLOWANCE_QUALIFICATION_PLACEHOLDER]) {
      const open = snapshot();
      open.scope.allowances[0].qualification = qualification;
      const asked = assessProposalReadiness(open, "preliminary", true);
      expect(asked.state).toBe("Preliminary");
      expect(asked.issues.map((issue) => issue.code)).toContain(
        "allowance-qualification",
      );
      expect(asked.issues.every((issue) => !issue.critical)).toBe(true);
      expect(assessProposalReadiness(open, "contract-ready", true).state).toBe(
        "Blocked",
      );
    }
  });
  it("makes a proposal preliminary, and blocks contract-ready, while an allowance is not counted", () => {
    const uncounted = snapshot();
    if (uncounted.financial.status !== "available") throw new Error("fixture");
    uncounted.financial.value.lines.find(
      (line) => line.kind === "allowance",
    )!.reimbursable = false;
    const asked = assessProposalReadiness(uncounted, "preliminary", true);
    expect(asked.state).toBe("Preliminary");
    expect(asked.issues.map((issue) => issue.code)).toContain(
      "allowance-not-reimbursable",
    );
    expect(
      assessProposalReadiness(uncounted, "contract-ready", true).state,
    ).toBe("Blocked");
  });
});
