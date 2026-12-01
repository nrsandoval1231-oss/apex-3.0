import { describe, expect, it } from "vitest";
import {
  assessEstimateCompleteness,
  emptyEstimateDraft,
  emptyEstimateLine,
  ESTIMATE_LIMITS,
  EstimateDraftError,
  describeEstimateMoneyText,
  estimateConfirmationCoverage,
  estimateDraftTotals,
  estimateLineAmount,
  estimateToProposalInputs,
  formatEstimateMoneyText,
  formatEstimatePercentText,
  parseEstimateDraft,
  parseEstimateMoneyText,
  parseEstimatePercentText,
  type EstimateDraft,
  type EstimateDraftLine,
} from "./estimate-draft";
import { assessProposalReadiness, type ProposalSnapshot } from "./proposal";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const ALL_EVIDENCE = {
  measurements: { by: "user-x", at: "2026-11-30T09:00:00.000Z" },
  quantities: { by: "user-x", at: "2026-11-30T09:00:00.000Z" },
  prices: { by: "user-x", at: "2026-11-30T09:00:00.000Z" },
  terms: { by: "user-x", at: "2026-11-30T09:00:00.000Z" },
  materials: { by: "user-x", at: "2026-11-30T09:00:00.000Z" },
};
const ctx0 = {
  estimateId: "11111111-1111-4111-8111-111111111111",
  version: 3,
  now: NOW,
  evidence: ALL_EVIDENCE,
};
function line(over: Partial<EstimateDraftLine> & { id: string }) {
  return {
    ...emptyEstimateLine(over.id),
    description: "Fictional work",
    quantity: "1",
    unit: "each",
    unitPriceMinor: 100,
    priceSource: "Fictional quote Q-1",
    effectiveFrom: "2026-01-01",
    effectiveTo: "2027-01-01",
    ...over,
  } satisfies EstimateDraftLine;
}
function complete(): EstimateDraft {
  return {
    ...emptyEstimateDraft(),
    design: {
      title: "Fictional rectangle",
      description: "A fictional rectangular pool",
      unit: "ft",
      length: "20",
      width: "10",
      profile: [
        { length: "12", startDepth: "3", endDepth: "4" },
        { length: "8", startDepth: "4", endDepth: "6" },
      ],
    },
    lines: [
      line({ id: "a", kind: "direct", quantity: "10", unitPriceMinor: 12345 }),
      line({
        id: "b",
        kind: "allowance",
        quantity: "1",
        unitPriceMinor: 20000,
        qualification: "Covers tile only",
      }),
      line({ id: "c", kind: "tax", quantity: "1", unitPriceMinor: 5000 }),
      line({
        id: "d",
        kind: "excluded",
        quantity: "1",
        unitPriceMinor: 99900,
        reimbursable: false,
      }),
    ],
    fee: {
      kind: "percentage",
      rateBps: 1500,
      basisCategories: ["direct", "allowance"],
    },
    terms: {
      id: "terms-1",
      revision: "1",
      sourceReference: "Fictional fee agreement",
      disclosure: "summary",
    },
    inclusions: ["Excavation"],
    exclusions: ["Permits"],
    materials: [
      {
        id: "m1",
        name: "Fictional tile",
        category: "tile",
        manufacturer: "Fictional maker",
        sku: "T-1",
        description: "Test tile",
      },
    ],
    quantitySource: "Fictional site sketch",
    confirmations: {
      measurements: true,
      quantities: true,
      prices: true,
      terms: true,
      materials: true,
    },
  };
}

describe("exact line arithmetic", () => {
  it.each([
    // [quantity, unit price in cents, expected cents]; each worked by hand.
    ["1.005", 100, 101], // 100.5 cents rounds half up
    ["1.004", 100, 100], // 100.4
    ["0.0001", 5000, 1], // 0.5 cent rounds up
    ["0.0001", 4999, 0], // 0.4999 cent rounds down
    ["3", 333, 999],
    ["2.5", 1, 3], // 2.5 cents
    ["0", 100, 0],
    ["10", 0, 0],
    ["999999999.9999", 2147483647, null], // exceeds the line cap
    ["1000", 1000000, 1000000000],
    ["1", 2147483647, 2147483647], // exactly the int4 cap
    ["2", 1073741824, null], // 2147483648: one cent over
    ["2", 1073741823, 2147483646],
  ] as const)("%s x %i cents", (quantity, price, expected) => {
    const result = estimateLineAmount({ quantity, unitPriceMinor: price });
    if (expected === null) expect(result.ok).toBe(false);
    else expect(result).toEqual({ ok: true, totalMinor: expected });
  });
  it("refuses unfinished or malformed quantities and prices", () => {
    for (const quantity of ["", "abc", "1.00001", "-1", "1e3", ".5", "1,5"])
      expect(estimateLineAmount({ quantity, unitPriceMinor: 1 }).ok).toBe(
        false,
      );
    expect(estimateLineAmount({ quantity: "1", unitPriceMinor: null }).ok).toBe(
      false,
    );
    expect(estimateLineAmount({ quantity: "1", unitPriceMinor: -1 }).ok).toBe(
      false,
    );
    expect(estimateLineAmount({ quantity: "1", unitPriceMinor: 1.5 }).ok).toBe(
      false,
    );
  });
});

describe("money and percent text", () => {
  it("parses dollars exactly", () => {
    expect(parseEstimateMoneyText("1250.50")).toBe(125050);
    expect(parseEstimateMoneyText("$1,250.5")).toBe(125050);
    expect(parseEstimateMoneyText("0.07")).toBe(7);
    expect(parseEstimateMoneyText("12")).toBe(1200);
    for (const bad of [
      "",
      "1.234",
      "-1",
      "1,25",
      "abc",
      "1e3",
      "99999999999999.99",
    ])
      expect(parseEstimateMoneyText(bad)).toBeNull();
    expect(formatEstimateMoneyText(125050)).toBe("1250.50");
    expect(formatEstimateMoneyText(5)).toBe("0.05");
  });
  it("parses percentages to basis points", () => {
    expect(parseEstimatePercentText("15")).toBe(1500);
    expect(parseEstimatePercentText("12.5")).toBe(1250);
    expect(parseEstimatePercentText("100")).toBe(10000);
    expect(parseEstimatePercentText("100.01")).toBeNull();
    expect(parseEstimatePercentText("1.234")).toBeNull();
    expect(formatEstimatePercentText(1250)).toBe("12.5");
    expect(formatEstimatePercentText(1500)).toBe("15");
    expect(formatEstimatePercentText(5)).toBe("0.05");
  });
});

describe("dollar text messages", () => {
  it("says when an amount is too large, and when it is not an amount", () => {
    expect(describeEstimateMoneyText("")).toBeNull();
    expect(describeEstimateMoneyText("12.3")).toBeNull();
    expect(describeEstimateMoneyText("21474836.47")).toBeNull();
    expect(describeEstimateMoneyText("21474836.48")).toContain("too large");
    expect(describeEstimateMoneyText("$99,999,999,999.00")).toContain(
      "too large",
    );
    expect(describeEstimateMoneyText("abc")).toContain("Enter dollars");
    expect(describeEstimateMoneyText("1.234")).toContain("Enter dollars");
    expect(
      estimateLineAmount({ quantity: "1", unitPriceMinor: 2147483648 }),
    ).toMatchObject({ ok: false, problem: "Price per unit is too large." });
  });
});

describe("totals", () => {
  it("matches an independently worked total", () => {
    const totals = estimateDraftTotals(complete());
    // a: 10 x 12345 = 123450; b: 20000; c: 5000; d: 99900 (excluded).
    expect(totals.lineTotals).toEqual({
      a: 123450,
      b: 20000,
      c: 5000,
      d: 99900,
    });
    const b = totals.breakdown!;
    expect(b.estimatedDirectCosts.amountMinor).toBe(123450);
    expect(b.allowances.amountMinor).toBe(20000);
    expect(b.exclusions.amountMinor).toBe(99900);
    // fee = 15% of (123450 + 20000) = 21517.5 -> 21518 (half up)
    expect(b.builderFee.amountMinor).toBe(21518);
    // total = 143450 + 21518 + 5000 tax; the excluded line never counts.
    expect(b.estimatedCustomerTotal.amountMinor).toBe(169968);
    expect(totals.feeCounted).toBe(true);
    expect(totals.unpricedLines).toBe(0);
  });
  it("supports a fixed fee and previews an unfinished draft", () => {
    const draft = complete();
    draft.fee = { kind: "fixed", amountMinor: 1000 };
    expect(
      estimateDraftTotals(draft).breakdown!.estimatedCustomerTotal.amountMinor,
    ).toBe(123450 + 20000 + 5000 + 1000);
    draft.lines.push(line({ id: "e", quantity: "", unitPriceMinor: null }));
    draft.fee = { kind: "percentage", rateBps: null, basisCategories: [] };
    const preview = estimateDraftTotals(draft);
    expect(preview.unpricedLines).toBe(1);
    expect(preview.feeCounted).toBe(false);
    expect(preview.lineTotals.e).toBeNull();
    expect(preview.breakdown!.builderFee.amountMinor).toBe(0);
  });
  it("has no breakdown without a priceable line", () => {
    expect(estimateDraftTotals(emptyEstimateDraft()).breakdown).toBeNull();
  });
  it("caps the customer total at the contractable amount (int4), to the cent", () => {
    const draft = complete();
    draft.lines = [
      line({ id: "big", quantity: "1", unitPriceMinor: 2147483600 }),
    ];
    draft.fee = { kind: "fixed", amountMinor: 47 };
    const atCap = estimateDraftTotals(draft);
    expect(atCap.breakdown!.estimatedCustomerTotal.amountMinor).toBe(
      2147483647,
    );
    expect(atCap.problem).toBeNull();
    expect(() => parseEstimateDraft(draft)).not.toThrow();
    draft.fee = { kind: "fixed", amountMinor: 48 };
    const over = estimateDraftTotals(draft);
    expect(over.breakdown!.estimatedCustomerTotal.amountMinor).toBe(2147483648);
    expect(over.problem).toContain("largest amount");
    expect(() => parseEstimateDraft(draft)).toThrow(EstimateDraftError);
    expect(
      assessEstimateCompleteness(draft).some((i) => i.message === over.problem),
    ).toBe(true);
    expect(estimateToProposalInputs(draft, ctx0).financial.status).toBe(
      "unavailable",
    );
    // A percentage fee can push a total over the cap even when every line is under it.
    const pct = complete();
    pct.lines = [line({ id: "p", quantity: "1", unitPriceMinor: 2000000000 })];
    pct.fee = {
      kind: "percentage",
      rateBps: 1000,
      basisCategories: ["direct"],
    };
    expect(() => parseEstimateDraft(pct)).toThrow(/largest amount/);
    // A single price or fixed fee above the cap is refused at the shape check.
    const price = complete();
    price.lines[0].unitPriceMinor = 2147483648;
    expect(() => parseEstimateDraft(price)).toThrow(EstimateDraftError);
    const fixed = complete();
    fixed.fee = { kind: "fixed", amountMinor: 2147483648 };
    expect(() => parseEstimateDraft(fixed)).toThrow(EstimateDraftError);
  });
  it("zero lines cost nothing", () => {
    const draft = complete();
    draft.lines = [line({ id: "z", quantity: "0", unitPriceMinor: 500 })];
    expect(
      estimateDraftTotals(draft).breakdown!.estimatedCustomerTotal.amountMinor,
    ).toBe(0);
  });
});

describe("draft shape validation", () => {
  it("round-trips a complete and an empty draft", () => {
    expect(parseEstimateDraft(complete())).toEqual(complete());
    expect(parseEstimateDraft(emptyEstimateDraft())).toEqual(
      emptyEstimateDraft(),
    );
  });
  it("forces an excluded line to be non-reimbursable", () => {
    const draft = complete();
    draft.lines[3].reimbursable = true;
    expect(parseEstimateDraft(draft).lines[3].reimbursable).toBe(false);
  });
  it.each([
    ["unknown key", (d: Record<string, unknown>) => ({ ...d, extra: 1 })],
    [
      "missing key",
      (d: Record<string, unknown>) => {
        const { terms, ...rest } = d;
        expect(terms).toBeDefined();
        return rest;
      },
    ],
    [
      "undefined key",
      (d: Record<string, unknown>) => ({ ...d, terms: undefined }),
    ],
    [
      "missing confirmation",
      (d: Record<string, unknown>) => ({
        ...d,
        confirmations: { measurements: true, quantities: true, prices: true },
      }),
    ],
    [
      "bad version",
      (d: Record<string, unknown>) => ({ ...d, schemaVersion: 2 }),
    ],
    [
      "bad currency",
      (d: Record<string, unknown>) => ({ ...d, currency: "JPY" }),
    ],
    ["array root", () => []],
    ["string root", () => "x"],
  ])("rejects %s", (_name, mutate) => {
    expect(() =>
      parseEstimateDraft(
        mutate(complete() as unknown as Record<string, unknown>),
      ),
    ).toThrow(EstimateDraftError);
  });
  it("rejects oversized, malformed and duplicate content", () => {
    const edit = (fn: (d: EstimateDraft) => void) => {
      const d = complete();
      fn(d);
      expect(() => parseEstimateDraft(d)).toThrow(EstimateDraftError);
    };
    edit((d) => (d.lines[0].description = "x".repeat(301)));
    edit((d) => (d.lines[0].quantity = "1.23456"));
    edit((d) => (d.lines[0].unitPriceMinor = 1.5));
    edit((d) => (d.lines[0].unitPriceMinor = ESTIMATE_LIMITS.maxMinor + 1));
    edit((d) => (d.lines[0].effectiveFrom = "2026-02-30"));
    edit((d) => (d.lines[1].id = "a"));
    edit((d) => (d.lines[0].id = "bad id"));
    edit((d) => (d.lines[0].id = "__proto__"));
    edit(
      (d) =>
        (d.lines = Array.from({ length: 101 }, (_, i) =>
          line({ id: `x${i}` }),
        )),
    );
    edit((d) => (d.inclusions = Array(51).fill("x")));
    edit((d) => (d.design.length = "ten"));
    edit(
      (d) =>
        (d.fee = { kind: "percentage", rateBps: 10001, basisCategories: [] }),
    );
    edit(
      (d) =>
        (d.fee = {
          kind: "percentage",
          rateBps: 1,
          basisCategories: ["direct", "direct"],
        }),
    );
    edit((d) => (d.materials[0].id = ""));
    edit(
      (d) =>
        ((d.confirmations as unknown as Record<string, unknown>).prices =
          "yes"),
    );
  });
  it("worst-case draft fits the request body limit with multi-byte text", () => {
    const L = ESTIMATE_LIMITS;
    const big = (n: number) => "€".repeat(n); // 3 bytes in UTF-8
    const d = emptyEstimateDraft();
    d.design.title = big(L.designTitle);
    d.design.description = big(L.designDescription);
    d.design.profile = Array.from({ length: L.profileSegments }, () => ({
      length: "1",
      startDepth: "1",
      endDepth: "1",
    }));
    d.lines = Array.from({ length: L.lines }, (_, i) =>
      line({
        id: `l${i}`,
        description: big(L.lineDescription),
        unit: big(L.lineUnit),
        priceSource: big(L.linePriceSource),
        qualification: big(L.lineQualification),
      }),
    );
    d.terms = {
      id: big(L.termsId),
      revision: big(L.termsRevision),
      sourceReference: big(L.termsSource),
      disclosure: "summary",
    };
    d.inclusions = Array(L.listEntries).fill(big(L.listEntry));
    d.exclusions = Array(L.listEntries).fill(big(L.listEntry));
    d.materials = Array.from({ length: L.materials }, (_, i) => ({
      id: `m${i}`,
      name: big(L.materialName),
      category: big(L.materialCategory),
      manufacturer: big(L.materialManufacturer),
      sku: big(L.materialSku),
      description: big(L.materialDescription),
    }));
    d.quantitySource = big(L.quantitySource);
    expect(parseEstimateDraft(d)).toBeTruthy();
    const json = JSON.stringify(d);
    const bytes = json.length + (json.split("€").length - 1) * 2;
    expect(bytes).toBeLessThan(1048576);
  });
});

describe("completeness", () => {
  const paths = (d: EstimateDraft) =>
    assessEstimateCompleteness(d, { asOf: NOW.toISOString() }).map(
      (i) => i.path,
    );
  it("a complete draft has no issues", () => {
    expect(paths(complete())).toEqual([]);
  });
  it("an empty draft lists what is missing in plain words", () => {
    const issues = assessEstimateCompleteness(emptyEstimateDraft());
    const text = issues.map((i) => i.message).join(" | ");
    for (const phrase of [
      "Give the pool a title",
      "Add at least one cost line",
      "builder fee percentage",
      "fee agreement ID",
      "List what the proposal includes",
      "List the materials",
      "Say where the quantities came from",
      "Confirm the prices",
    ])
      expect(text).toContain(phrase);
    expect(issues.every((i) => i.path && i.message && i.area)).toBe(true);
  });
  const cases: [string, (d: EstimateDraft) => void, string][] = [
    ["title", (d) => (d.design.title = " "), "design.title"],
    ["description", (d) => (d.design.description = ""), "design.description"],
    ["length", (d) => (d.design.length = ""), "design.length"],
    ["width", (d) => (d.design.width = "0"), "design.width"],
    [
      "profile sum",
      (d) => (d.design.profile[1].length = "9"),
      "design.profile",
    ],
    [
      "profile continuity",
      (d) => (d.design.profile[1].startDepth = "5"),
      "design.profile.1.startDepth",
    ],
    [
      "line description",
      (d) => (d.lines[0].description = ""),
      "lines.a.description",
    ],
    ["line quantity", (d) => (d.lines[0].quantity = ""), "lines.a.quantity"],
    [
      "line zero quantity",
      (d) => (d.lines[0].quantity = "0"),
      "lines.a.quantity",
    ],
    [
      "line price",
      (d) => (d.lines[0].unitPriceMinor = null),
      "lines.a.unitPriceMinor",
    ],
    ["line unit", (d) => (d.lines[0].unit = ""), "lines.a.unit"],
    [
      "price source",
      (d) => (d.lines[0].priceSource = ""),
      "lines.a.priceSource",
    ],
    [
      "price date",
      (d) => (d.lines[0].effectiveFrom = ""),
      "lines.a.effectiveFrom",
    ],
    [
      "future price",
      (d) => {
        d.lines[0].effectiveFrom = "2030-01-01";
        d.lines[0].effectiveTo = "";
      },
      "lines.a.effectiveFrom",
    ],
    [
      "expired price",
      (d) => (d.lines[0].effectiveTo = "2026-06-01"),
      "lines.a.effectiveTo",
    ],
    [
      "inverted dates",
      (d) => (d.lines[0].effectiveTo = "2025-01-01"),
      "lines.a.effectiveTo",
    ],
    [
      "allowance note",
      (d) => (d.lines[1].qualification = ""),
      "lines.b.qualification",
    ],
    [
      "tax not counted",
      (d) => (d.lines[2].reimbursable = false),
      "lines.c.reimbursable",
    ],
    [
      "fee rate",
      (d) =>
        (d.fee = {
          kind: "percentage",
          rateBps: null,
          basisCategories: ["direct"],
        }),
      "fee.rateBps",
    ],
    [
      "fee basis",
      (d) => (d.fee = { kind: "percentage", rateBps: 1, basisCategories: [] }),
      "fee.basisCategories",
    ],
    [
      "fixed fee",
      (d) => (d.fee = { kind: "fixed", amountMinor: null }),
      "fee.amountMinor",
    ],
    ["terms id", (d) => (d.terms.id = ""), "terms.id"],
    ["terms revision", (d) => (d.terms.revision = ""), "terms.revision"],
    [
      "terms source",
      (d) => (d.terms.sourceReference = ""),
      "terms.sourceReference",
    ],
    ["inclusions", (d) => (d.inclusions = []), "inclusions"],
    ["blank inclusion", (d) => d.inclusions.push(" "), "inclusions.1"],
    ["blank exclusion", (d) => d.exclusions.push(""), "exclusions.1"],
    ["materials missing", (d) => (d.materials = []), "materials"],
    ["material field", (d) => (d.materials[0].sku = ""), "materials.m1.sku"],
    [
      "materials conflict",
      (d) => (d.materialsNotApplicable = true),
      "materials",
    ],
    ["quantity source", (d) => (d.quantitySource = ""), "quantitySource"],
    [
      "measurements confirmation",
      (d) => (d.confirmations.measurements = false),
      "confirmations.measurements",
    ],
    [
      "quantities confirmation",
      (d) => (d.confirmations.quantities = false),
      "confirmations.quantities",
    ],
    [
      "terms confirmation",
      (d) => (d.confirmations.terms = false),
      "confirmations.terms",
    ],
    [
      "materials confirmation",
      (d) => (d.confirmations.materials = false),
      "confirmations.materials",
    ],
    [
      "uncounted allowance",
      (d) => (d.lines[1].reimbursable = false),
      "lines.b.reimbursable",
    ],
    [
      "counted line priced zero",
      (d) => (d.lines[0].unitPriceMinor = 0),
      "lines.a.unitPriceMinor",
    ],
    [
      "prices confirmation",
      (d) => (d.confirmations.prices = false),
      "confirmations.prices",
    ],
    ["past expiry", (d) => (d.expiresAt = "2026-01-01"), "expiresAt"],
  ];
  it.each(cases)("flags %s", (_name, mutate, path) => {
    const d = complete();
    mutate(d);
    expect(paths(d)).toContain(path);
  });
  it("accepts not-applicable materials and nothing counted is flagged", () => {
    const d = complete();
    d.materials = [];
    d.materialsNotApplicable = true;
    expect(paths(d)).toEqual([]);
    for (const l of d.lines) l.reimbursable = false;
    expect(paths(d)).toContain("lines");
  });
});

describe("derivation of proposal inputs", () => {
  const ctx = ctx0;
  function snapshot(
    draft: EstimateDraft,
    over: Partial<ProposalSnapshot> = {},
  ): ProposalSnapshot {
    const inputs = estimateToProposalInputs(draft, ctx);
    return {
      schemaVersion: 1,
      createdAt: NOW.toISOString(),
      customer: { id: "c", name: "Fictional customer" },
      opportunity: { id: "o", title: "Fictional pool" },
      site: { propertyId: "p", label: "", address: "1 Fictional Way" },
      design: inputs.design,
      takeoff: inputs.takeoff,
      bom: inputs.bom,
      materials: inputs.materials,
      pricing: inputs.pricing,
      financial: inputs.financial,
      scope: inputs.scope,
      assets: {
        rendererVersion: "test",
        logo: { path: "logo", sha256: "a".repeat(64) },
        fonts: [{ path: "font", sha256: "b".repeat(64) }],
      },
      expiresAt: inputs.expiresAt,
      ...over,
    };
  }
  it("a complete draft is Ready contract-ready and totals match the preview", () => {
    const draft = complete();
    const snap = snapshot(draft);
    const receipt = assessProposalReadiness(snap, "contract-ready", true);
    expect(receipt.issues).toEqual([]);
    expect(receipt.state).toBe("Ready");
    expect(snap.scope.allowances).toEqual([
      {
        id: "allowance-b",
        description: "Fictional work",
        financialLineId: "b",
        qualification: "Covers tile only",
      },
    ]);
    const financial = snap.financial;
    expect(financial.status === "available" && financial.verified).toBe(true);
    if (snap.design.status !== "available") throw new Error("design");
    expect(snap.design.reference.revision).toBe("3");
    expect(snap.design.value.measurementsVerified).toBe(true);
    if (snap.takeoff.status !== "available") throw new Error("takeoff");
    const q = (
      snap.takeoff.value.quantities as {
        formula: string;
        validationStatus: string;
      }[]
    )[0];
    expect(q.formula).toContain("entered by the estimator");
    expect(q.formula).toContain("Fictional site sketch");
    expect(q.validationStatus).toBe("validated");
    expect(snap.takeoff.value.quantities).toHaveLength(2); // tax and excluded lines are not quantities
  });
  it("is truthful: no confirmation, no verification", () => {
    const draft = complete();
    draft.confirmations = {
      measurements: false,
      quantities: false,
      prices: false,
      terms: false,
      materials: false,
    };
    const snap = snapshot(draft);
    for (const key of [
      "design",
      "takeoff",
      "bom",
      "pricing",
      "financial",
      "materials",
    ] as const) {
      const source = snap[key];
      expect(source.status === "available" && source.verified).toBe(false);
    }
    if (snap.design.status !== "available") throw new Error("design");
    expect(snap.design.value.measurementsVerified).toBe(false);
    if (snap.takeoff.status !== "available") throw new Error("takeoff");
    expect(
      (snap.takeoff.value.quantities as { validationStatus: string }[])[0]
        .validationStatus,
    ).toBe("unvalidated");
    const receipt = assessProposalReadiness(snap, "contract-ready", true);
    expect(receipt.state).toBe("Blocked");
    expect(assessProposalReadiness(snap, "preliminary", true).state).toBe(
      "Preliminary",
    );
  });
  it("never freezes an excluded line: it can neither add to nor remove the total", () => {
    const draft = complete();
    draft.lines[3].reimbursable = true; // bypasses parse, which would normalize it
    draft.lines[3].effectiveFrom = "2030-01-01"; // a lapsed or future excluded price
    draft.lines[3].effectiveTo = "2020-01-01";
    draft.lines[3].priceSource = "";
    const inputs = estimateToProposalInputs(draft, ctx);
    if (inputs.financial.status !== "available") throw new Error("financial");
    expect(inputs.financial.value.lines.map((l) => l.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(inputs.financial.verified).toBe(true);
    expect(inputs.pricing.status).toBe("available");
    if (inputs.pricing.status === "available")
      expect(
        (inputs.pricing.value.records as { id: string }[]).map((r) => r.id),
      ).toEqual(["a", "b", "c"]);
    expect(
      estimateDraftTotals(draft).breakdown!.estimatedCustomerTotal.amountMinor,
    ).toBe(169968);
    // Contract-ready completeness does not flag the excluded line's dates or source either.
    const flagged = assessEstimateCompleteness(draft, {
      asOf: NOW.toISOString(),
    }).filter((i) => i.path.startsWith("lines.d."));
    expect(flagged).toEqual([]);
  });
  it("omits an open-ended price window instead of inventing one", () => {
    const draft = complete();
    draft.lines[0].effectiveTo = "";
    const snap = snapshot(draft);
    if (snap.financial.status !== "available") throw new Error("financial");
    const source = snap.financial.value.lines[0].source;
    expect(source.effectiveFrom).toBe("2026-01-01");
    expect("effectiveTo" in source).toBe(false);
  });
  it("freezes only neutral reasons for the customer", () => {
    const drafts = [emptyEstimateDraft(), complete(), complete(), complete()];
    drafts[1].lines[0].quantity = "";
    drafts[1].design.title = "";
    drafts[1].materials = [];
    drafts[2].lines[1].effectiveTo = "2020-06-01";
    drafts[3].fee = { kind: "fixed", amountMinor: null };
    for (const draft of drafts) {
      const inputs = estimateToProposalInputs(draft, ctx);
      for (const key of [
        "design",
        "takeoff",
        "bom",
        "materials",
        "pricing",
        "financial",
      ] as const) {
        const source = inputs[key];
        if (source.status === "unavailable")
          expect(source.reason, key).toMatch(
            /^The [a-z ]+ (is|are) not complete yet\.$/,
          );
      }
    }
  });
  it("verifies a source only for a confirmation that has matching evidence", () => {
    const { prices, ...withoutPrices } = ALL_EVIDENCE;
    expect(prices).toBeDefined();
    const inputs = estimateToProposalInputs(complete(), {
      ...ctx,
      evidence: withoutPrices,
    });
    for (const key of ["pricing", "financial"] as const) {
      const source = inputs[key];
      expect(source.status === "available" && source.verified, key).toBe(false);
    }
    expect(inputs.design.status === "available" && inputs.design.verified).toBe(
      true,
    );
    const flagged = assessEstimateCompleteness(complete(), {
      asOf: NOW.toISOString(),
      evidence: withoutPrices,
    }).map((i) => i.path);
    expect(flagged).toEqual(["confirmations.prices"]);
  });
  it("verification needs the right confirmations", () => {
    const verified = (draft: EstimateDraft) => {
      const inputs = estimateToProposalInputs(draft, ctx);
      return Object.fromEntries(
        (
          [
            "design",
            "takeoff",
            "bom",
            "materials",
            "pricing",
            "financial",
          ] as const
        ).map((key) => {
          const source = inputs[key];
          return [key, source.status === "available" && source.verified];
        }),
      );
    };
    expect(verified(complete())).toEqual({
      design: true,
      takeoff: true,
      bom: true,
      materials: true,
      pricing: true,
      financial: true,
    });
    const without = (key: keyof EstimateDraft["confirmations"]) => {
      const d = complete();
      d.confirmations[key] = false;
      return verified(d);
    };
    expect(without("measurements")).toMatchObject({
      design: false,
      financial: true,
    });
    expect(without("quantities")).toMatchObject({
      takeoff: false,
      bom: false,
      financial: false,
      pricing: true,
    });
    expect(without("prices")).toMatchObject({
      pricing: false,
      financial: false,
      takeoff: true,
    });
    expect(without("terms")).toMatchObject({ financial: false, pricing: true });
    expect(without("materials")).toMatchObject({
      materials: false,
      financial: true,
    });
    const na = complete();
    na.materials = [];
    na.materialsNotApplicable = true;
    na.confirmations.materials = false;
    expect(verified(na).materials).toBe(false);
  });
  it("freezes who confirmed what, only for confirmations that are set", () => {
    const evidence = {
      measurements: { by: "user-a", at: "2026-11-30T10:00:00.000Z" },
      prices: { by: "user-b", at: "2026-11-30T11:00:00.000Z" },
      terms: { by: "user-b", at: "2026-11-30T11:30:00.000Z" },
      quantities: { by: "user-c", at: "2026-11-30T12:00:00.000Z" },
    };
    const d = complete();
    d.confirmations.quantities = false;
    const inputs = estimateToProposalInputs(d, { ...ctx, evidence });
    const provenance = (s: {
      status: string;
      reference?: { provenance: string };
    }) => (s.status === "available" ? s.reference!.provenance : "");
    expect(provenance(inputs.design)).toContain(
      "measurements confirmed by user-a at 2026-11-30T10:00:00.000Z",
    );
    expect(provenance(inputs.pricing)).toContain("user-b");
    expect(provenance(inputs.financial)).toContain("terms confirmed by user-b");
    expect(provenance(inputs.financial)).not.toContain("quantities confirmed");
    expect(provenance(inputs.takeoff)).not.toContain("user-c");
  });
  it("makes financial and pricing unavailable, naming the line, for dates outside their window", () => {
    const cases: [string, (l: EstimateDraftLine) => void, string][] = [
      ["expired", (l) => (l.effectiveTo = "2026-06-01"), "stopped applying"],
      [
        "future",
        (l) => ((l.effectiveFrom = "2030-01-01"), (l.effectiveTo = "")),
        "does not start",
      ],
      [
        "inverted",
        (l) => (
          (l.effectiveFrom = "2026-05-01"),
          (l.effectiveTo = "2026-04-01")
        ),
        "before its start",
      ],
    ];
    for (const [, edit, text] of cases) {
      const d = complete();
      edit(d.lines[1]);
      const inputs = estimateToProposalInputs(d, ctx);
      for (const key of ["financial", "pricing"] as const) {
        const source = inputs[key];
        expect(source.status).toBe("unavailable");
        if (source.status === "unavailable") {
          // What is frozen for the customer is neutral; the detail is staff-only.
          expect(source.reason).not.toContain("Cost line");
          expect(source.reason).toMatch(/not complete yet\.$/);
        }
      }
      expect(inputs.financialDetails.join(" ")).toContain("Cost line 2");
      expect(inputs.financialDetails.join(" ")).toContain(text);
      const snap = snapshot(d);
      const receipt = assessProposalReadiness(snap, "preliminary", true);
      expect(receipt.issues.some((i) => i.critical)).toBe(false);
      expect(
        assessEstimateCompleteness(d, { asOf: NOW.toISOString() }).some(
          (i) =>
            i.message.startsWith("Cost line 2:") && i.message.includes(text),
        ),
      ).toBe(true);
    }
  });
  it("an incomplete draft yields a Preliminary snapshot without critical issues", () => {
    const drafts: EstimateDraft[] = [emptyEstimateDraft()];
    const a = complete();
    a.lines[0].quantity = "";
    drafts.push(a);
    const b = complete();
    b.design.title = "";
    b.fee = { kind: "fixed", amountMinor: null };
    b.materials = [];
    b.inclusions = [];
    drafts.push(b);
    const c = complete();
    c.lines.forEach((l) => (l.reimbursable = false));
    drafts.push(c);
    const e = complete();
    e.design.profile = [];
    e.lines[1].qualification = "";
    drafts.push(e);
    for (const draft of drafts) {
      const snap = snapshot(draft);
      const receipt = assessProposalReadiness(snap, "preliminary", true);
      expect(receipt.state, JSON.stringify(receipt.issues)).toBe("Preliminary");
      expect(receipt.issues.some((i) => i.critical)).toBe(false);
    }
    const inputs = estimateToProposalInputs(a, ctx);
    expect(inputs.financial.status).toBe("unavailable");
    expect(inputs.takeoff.status).toBe("available"); // what is valid is kept
    expect(
      estimateToProposalInputs(emptyEstimateDraft(), ctx).design.status,
    ).toBe("unavailable");
  });
  it("a missing allowance qualification gets a truthful placeholder", () => {
    const d = complete();
    d.lines[1].qualification = "";
    expect(
      estimateToProposalInputs(d, ctx).scope.allowances[0].qualification,
    ).toContain("has not been entered");
  });
  it("records not-applicable materials explicitly", () => {
    const d = complete();
    d.materials = [];
    d.materialsNotApplicable = true;
    const m = estimateToProposalInputs(d, ctx).materials;
    expect(m.status === "available" && m.value[0].id).toBe("not-applicable");
    expect(m.status === "available" && m.verified).toBe(true);
  });
  it("keeps a valid expiration only when it is in the future", () => {
    const d = complete();
    d.expiresAt = "2027-01-01";
    expect(estimateToProposalInputs(d, ctx).expiresAt).toBe("2027-01-01");
    d.expiresAt = "2026-01-01";
    expect(estimateToProposalInputs(d, ctx).expiresAt).toBeNull();
  });
  it("is deterministic for the same draft and version", () => {
    expect(JSON.stringify(estimateToProposalInputs(complete(), ctx))).toBe(
      JSON.stringify(estimateToProposalInputs(complete(), ctx)),
    );
  });
});

describe("what each confirmation covers", () => {
  type Key = "measurements" | "quantities" | "prices" | "terms" | "materials";
  const edits: [string, (d: EstimateDraft) => void, Key[]][] = [
    ["unit price", (d) => (d.lines[0].unitPriceMinor = 1), ["prices"]],
    ["price source", (d) => (d.lines[0].priceSource = "other"), ["prices"]],
    [
      "price start date",
      (d) => (d.lines[0].effectiveFrom = "2021-01-01"),
      ["prices"],
    ],
    [
      "price end date",
      (d) => (d.lines[0].effectiveTo = "2098-01-01"),
      ["prices"],
    ],
    ["counted flag", (d) => (d.lines[0].reimbursable = false), ["prices"]],
    ["line kind", (d) => (d.lines[0].kind = "tax"), ["quantities", "prices"]],
    ["quantity", (d) => (d.lines[0].quantity = "11"), ["quantities"]],
    ["unit", (d) => (d.lines[0].unit = "ft"), ["quantities"]],
    ["quantity source", (d) => (d.quantitySource = "other"), ["quantities"]],
    [
      "add a line",
      (d) => d.lines.push(line({ id: "n" })),
      ["quantities", "prices"],
    ],
    ["remove a line", (d) => d.lines.pop(), ["quantities", "prices"]],
    ["pool length", (d) => (d.design.length = "21"), ["measurements"]],
    ["pool width", (d) => (d.design.width = "11"), ["measurements"]],
    ["depth", (d) => (d.design.profile[0].endDepth = "5"), ["measurements"]],
    [
      "add a depth section",
      (d) =>
        d.design.profile.push({ length: "1", startDepth: "6", endDepth: "6" }),
      ["measurements"],
    ],
    ["feet or meters", (d) => (d.design.unit = "m"), ["measurements"]],
    ["currency", (d) => (d.currency = "CAD"), ["prices", "terms"]],
    [
      "fee rate",
      (d) =>
        (d.fee = {
          kind: "percentage",
          rateBps: 1,
          basisCategories: ["direct"],
        }),
      ["terms"],
    ],
    ["fee type", (d) => (d.fee = { kind: "fixed", amountMinor: 5 }), ["terms"]],
    ["terms id", (d) => (d.terms.id = "x"), ["terms"]],
    ["disclosure", (d) => (d.terms.disclosure = "total-only"), ["terms"]],
    ["material", (d) => (d.materials[0].sku = "Z"), ["materials"]],
    [
      "no selections apply",
      (d) => (d.materialsNotApplicable = true),
      ["materials"],
    ],
    [
      "line description",
      (d) => (d.lines[0].description = "Other work"),
      ["quantities", "prices"],
    ],
    [
      "allowance qualification",
      (d) => (d.lines[1].qualification = "Covers more"),
      ["prices"],
    ],
    ["title only", (d) => (d.design.title = "New title"), []],
    ["inclusions only", (d) => d.inclusions.push("More"), []],
  ];
  it.each(edits)(
    "editing %s changes exactly its confirmations",
    (_n, edit, keys) => {
      const before = estimateConfirmationCoverage(complete());
      const d = complete();
      edit(d);
      const after = estimateConfirmationCoverage(d);
      const changed = (Object.keys(before) as Key[]).filter(
        (k) => before[k] !== after[k],
      );
      expect(changed.sort()).toEqual([...keys].sort());
    },
  );
});
