import { describe, expect, it } from "vitest";
import {
  ESTIMATE_LIMITS,
  EstimateBlockedError,
  EstimateInputError,
  approveEstimate,
  assertEstimateIssuable,
  calcLedgerEntryDigest,
  estimateDigest,
  estimateExtendedCents,
  estimateQuantityFact,
  estimateQuantityFromNumber,
  evaluateEstimate,
  newEstimateDraft,
  normalizeEstimateQuantity,
  parseEstimateQuantity,
  proposalSourcesFromEstimate,
  repinEstimateQuantities,
  reviseEstimate,
  updateEstimateDraft,
  verifyApprovedEstimate,
  type EstimateBlockerCode,
  type EstimateContent,
  type EstimateEvaluationContext,
  type EstimateLine,
  type EstimateQuantityFact,
  type EstimateQuantitySourcePin,
} from "./estimate";
import {
  feeOnCostCents,
  marginBpsFromMarkupBps,
  markupBpsFromMarginBps,
} from "./commercial";
import {
  assessProposalReadiness,
  calculateProposalFinancials,
  createProposalSnapshot,
  type ProposalSnapshot,
} from "./proposal";

const hex = (character: string) => character.repeat(64);
/** Independent SHA-256 (platform crypto), not the module under test. */
async function independentSha256(value: string): Promise<string> {
  const platform = globalThis as unknown as {
    TextEncoder: new () => { encode(value: string): Uint8Array };
    crypto: {
      subtle: { digest(a: string, v: Uint8Array): Promise<ArrayBuffer> };
    };
  };
  const digest = await platform.crypto.subtle.digest(
    "SHA-256",
    new platform.TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
/** Rebuild plain JSON with every object's keys in reverse order. */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([k, v]) => [k, reverseKeys(v)]),
    );
  return value;
}
const AS_OF = "2026-11-20T12:00:00.000Z";
const pin: EstimateQuantitySourcePin = {
  designRevisionId: "rev-3",
  designRevision: 3,
  sourceEstimateId: "unpriced-1",
  quantityModelVersion: "designer-quantity-v6",
  quantityPayloadSha256: hex("b"),
};
const basis = (reference = "Fictional supplier quote Q-100") => ({
  reference,
  recordedBy: "estimator-1",
  recordedOn: "2026-11-01",
  validThrough: "2026-12-31",
});
const fact = (
  code: string,
  value: string,
  unit: string,
  overrides: Partial<EstimateQuantityFact> = {},
): EstimateQuantityFact => ({
  code,
  value,
  unit,
  sourceRevisionId: "rev-3",
  calcId: `calc.${code}`,
  calcDigest: hex("a"),
  formula: `formula for ${code}`,
  basis: "geometry-derived",
  ...overrides,
});
const designLine = (
  id: string,
  quantityFact: EstimateQuantityFact,
  unitPriceCents: number,
  extra: Partial<EstimateLine> = {},
): EstimateLine => ({
  id,
  scopeId: `scope-${id}`,
  description: `Scope ${id}`,
  kind: "direct",
  quantity: { source: "design", fact: quantityFact },
  price: {
    kind: "unit",
    unitPriceCents,
    unit: quantityFact.unit,
    basis: basis(),
  },
  ...extra,
});

/** Hand-priced worked example; every figure is derived in the tests below. */
function workedContent(): EstimateContent {
  return {
    schemaVersion: 1,
    estimateId: "estimate-1",
    revision: 1,
    opportunityId: "opportunity-1",
    currency: "USD",
    preparedBy: "estimator-1",
    quantitySource: pin,
    lines: [
      // 111.6667 BCY x 4250 c = 474,583.475 c -> 474,583
      designLine(
        "exc",
        fact("excavation.bank-volume", "111.6667", "BCY"),
        4250,
      ),
      // 23.7522 cy x 78,500 c = 1,864,547.7 c -> 1,864,548
      designLine(
        "gun",
        fact("shell.gunite-ordered-volume", "23.7522", "cy", {
          basis: "construction-assumption",
        }),
        78500,
      ),
      // 1064.863 sf x 975 c = 1,038,241.425 c -> 1,038,241
      designLine(
        "plaster",
        fact("finishes.plaster-ordered-area", "1064.863", "sf"),
        975,
      ),
      {
        id: "permit",
        scopeId: "scope-permit",
        description: "Permit and plan review",
        kind: "direct",
        quantity: null,
        price: {
          kind: "lump-sum",
          amountCents: 85000,
          basis: basis("Fictional fee schedule"),
        },
      },
      {
        id: "lighting",
        scopeId: "scope-lighting",
        description: "Landscape lighting",
        kind: "allowance",
        allowance: {
          customerLabel: "Landscape lighting",
          qualification: "Reconciled to the lighting selection",
        },
        quantity: null,
        price: {
          kind: "lump-sum",
          amountCents: 250000,
          basis: basis("Owner-approved budget"),
        },
      },
      {
        id: "tax",
        scopeId: "scope-tax",
        description: "Sales tax on materials",
        kind: "tax",
        quantity: null,
        price: {
          kind: "lump-sum",
          amountCents: 12345,
          basis: basis("Fictional tax worksheet"),
        },
      },
      {
        id: "coping",
        scopeId: "scope-coping",
        description: "Coping",
        kind: "direct",
        quantity: {
          source: "design",
          fact: fact("finishes.coping-ordered-length", "119.7", "lf"),
        },
        price: {
          kind: "not-applicable",
          reason: "Customer supplies coping",
          decidedBy: "estimator-1",
          decidedOn: "2026-11-02",
        },
      },
    ],
    fee: {
      kind: "percentage",
      rateBps: 1500,
      basisKinds: ["direct", "allowance"],
      reference: "Fictional fee terms FT-1",
    },
    disclosure: "summary",
    supersedes: null,
  };
}
const ctx = { asOf: AS_OF, currentDesignRevisionId: "rev-3" };
const codes = (
  content: EstimateContent,
  context: EstimateEvaluationContext = ctx,
) => evaluateEstimate(content, context).blockers.map((blocker) => blocker.code);
const withLine = (
  content: EstimateContent,
  id: string,
  change: (line: EstimateLine) => EstimateLine,
): EstimateContent => ({
  ...content,
  lines: content.lines.map((line) => (line.id === id ? change(line) : line)),
});
const manager = {
  approvedBy: "manager-1",
  role: "manager" as const,
  approvedAt: AS_OF,
  quantitiesReviewed: true,
};

describe("decimal quantities", () => {
  it("parses exact decimals into ten-thousandths without float error", () => {
    expect(parseEstimateQuantity("0")).toBe(BigInt(0));
    expect(parseEstimateQuantity("0.0001")).toBe(BigInt(1));
    expect(parseEstimateQuantity("111.6667")).toBe(BigInt(1116667));
    expect(parseEstimateQuantity("999999999.9999")).toBe(
      BigInt("9999999999999"),
    );
  });
  it("refuses anything that is not a plain, bounded decimal", () => {
    for (const bad of [
      "",
      " 1",
      "1 ",
      "-1",
      "+1",
      "1e3",
      "1,000",
      ".5",
      "5.",
      "01",
      "1.23456",
      "1000000000",
      "NaN",
      "0x10",
    ])
      expect(() => parseEstimateQuantity(bad), bad).toThrow(EstimateInputError);
    expect(() => parseEstimateQuantity(2.5 as unknown as string)).toThrow(
      EstimateInputError,
    );
  });
  it("normalizes trailing zeros so equal quantities have one form", () => {
    expect(normalizeEstimateQuantity("2.50")).toBe("2.5");
    expect(normalizeEstimateQuantity("10.0000")).toBe("10");
    expect(normalizeEstimateQuantity("0.0100")).toBe("0.01");
  });
  it("converts engine doubles half-up to four decimals from their printed value", () => {
    expect(estimateQuantityFromNumber(111.66666666666667)).toBe("111.6667");
    expect(estimateQuantityFromNumber(15693.917230857143)).toBe("15693.9172");
    expect(estimateQuantityFromNumber(1064.8630367899145)).toBe("1064.863");
    expect(estimateQuantityFromNumber(62.70000000000001)).toBe("62.7");
    expect(estimateQuantityFromNumber(114)).toBe("114");
    expect(estimateQuantityFromNumber(0.00005)).toBe("0.0001");
    expect(estimateQuantityFromNumber(0.00004999)).toBe("0");
    expect(estimateQuantityFromNumber(1.00015)).toBe("1.0002");
    expect(estimateQuantityFromNumber(1e-7)).toBe("0");
    expect(estimateQuantityFromNumber(0.1 + 0.2)).toBe("0.3");
    expect(estimateQuantityFromNumber(123456789.12345)).toBe("123456789.1235");
  });
  it("refuses negative, non-finite and oversized measurements", () => {
    for (const bad of [-1, Number.NaN, Infinity, 1e9, 1e21, 999999999.99996])
      expect(() => estimateQuantityFromNumber(bad), String(bad)).toThrow(
        EstimateInputError,
      );
  });
});

describe("extended amounts", () => {
  it("rounds half-up once per line, with the tie rounding up", () => {
    expect(estimateExtendedCents("2.5", 333)).toBe(833); // 832.5
    expect(estimateExtendedCents("0.0001", 5000)).toBe(1); // 0.5
    expect(estimateExtendedCents("0.0001", 4999)).toBe(0); // 0.4999
    expect(estimateExtendedCents("1.0005", 1000)).toBe(1001); // 1000.5
    expect(estimateExtendedCents("1.0004", 1000)).toBe(1000); // 1000.4
    expect(estimateExtendedCents("111.6667", 4250)).toBe(474583); // 474,583.475
    expect(estimateExtendedCents("23.7522", 78500)).toBe(1864548); // 1,864,547.7
    expect(estimateExtendedCents("1064.863", 975)).toBe(1038241); // 1,038,241.425
  });
  it("is exact where doubles are not: 0.1 x 3 cents is 0.3 cents, not 0.30000000000000004", () => {
    expect(estimateExtendedCents("0.1", 3)).toBe(0);
    expect(estimateExtendedCents("100000", 3)).toBe(300000);
    expect(estimateExtendedCents("3333.3333", 3)).toBe(10000);
  });
  it("refuses overflow and non-integer prices", () => {
    expect(() => estimateExtendedCents("999999999", 100_000_000_000)).toThrow(
      EstimateInputError,
    );
    expect(() => estimateExtendedCents("1", 12.5)).toThrow(EstimateInputError);
    expect(() => estimateExtendedCents("1", -1)).toThrow(EstimateInputError);
  });
});

describe("worked estimate, totals and labelling", () => {
  const evaluation = evaluateEstimate(workedContent(), ctx);
  it("has no blockers and resolves every line to the hand-computed cents", () => {
    expect(evaluation.blockers).toEqual([]);
    expect(evaluation.approvable).toBe(true);
    const amounts = Object.fromEntries(
      evaluation.lines.map((line) => [line.id, line.extendedCents]),
    );
    expect(amounts).toEqual({
      exc: 474583,
      gun: 1864548,
      plaster: 1038241,
      permit: 85000,
      lighting: 250000,
      tax: 12345,
      coping: 0,
    });
    expect(evaluation.lines.find((line) => line.id === "coping")?.status).toBe(
      "not-applicable",
    );
  });
  it("totals direct, allowance and tax, then fees only the chosen base", () => {
    // direct = 474,583 + 1,864,548 + 1,038,241 + 85,000 = 3,462,372
    // base = direct + allowance 250,000 = 3,712,372; 15% = 556,855.8 -> 556,856
    // total = 3,462,372 + 250,000 + 12,345 + 556,856 = 4,281,573
    expect(evaluation.totals).toEqual({
      currency: "USD",
      directCents: 3462372,
      allowanceCents: 250000,
      taxCents: 12345,
      costSubtotalCents: 3724717,
      feeBaseCents: 3712372,
      feeCents: 556856,
      totalCents: 4281573,
      feeKind: "percentage",
      markupBps: 1500,
      impliedMarginBps: 1304,
    });
  });
  it("labels markup and margin separately: 15% markup earns 13.04% margin", () => {
    // 1500 / (10000 + 1500) = 13.0435% -> 1304 bps
    expect(marginBpsFromMarkupBps(1500)).toBe(1304);
    // 3000 bps markup is 2308 bps margin (23.0769%), never 3000
    expect(marginBpsFromMarkupBps(3000)).toBe(2308);
    expect(marginBpsFromMarkupBps(0)).toBe(0);
    expect(marginBpsFromMarkupBps(10000)).toBe(5000);
    // inverse: 2308 bps margin needs 3000.52 -> 3001 bps markup
    expect(markupBpsFromMarginBps(2308)).toBe(3001);
    expect(markupBpsFromMarginBps(5000)).toBe(10000);
    expect(() => markupBpsFromMarginBps(5001)).toThrow(RangeError);
    expect(() => markupBpsFromMarginBps(-1)).toThrow(RangeError);
    expect(() => markupBpsFromMarginBps(12.5)).toThrow(RangeError);
  });
  it("labels allowances and design assumptions in the notices", () => {
    expect(
      evaluation.notices.some((notice) =>
        /not a certified construction approval/.test(notice),
      ),
    ).toBe(true);
    expect(
      evaluation.notices.some((notice) =>
        /budget amounts, not fixed prices/.test(notice),
      ),
    ).toBe(true);
    expect(
      evaluation.notices.some((notice) =>
        /shell\.gunite-ordered-volume/.test(notice),
      ),
    ).toBe(true);
    expect(
      evaluation.lines.find((line) => line.id === "gun")?.quantitySource,
    ).toMatchObject({
      kind: "design",
      code: "shell.gunite-ordered-volume",
      calcId: "calc.shell.gunite-ordered-volume",
      basis: "construction-assumption",
    });
  });
  it("restricts the fee base: excluding allowances moves the fee", () => {
    const content = workedContent();
    const direct = {
      ...content,
      fee: { ...content.fee!, basisKinds: ["direct" as const] },
    };
    // 15% of 3,462,372 = 519,355.8 -> 519,356
    expect(evaluateEstimate(direct, ctx).totals).toMatchObject({
      feeBaseCents: 3462372,
      feeCents: 519356,
      totalCents: 3462372 + 250000 + 12345 + 519356,
    });
  });
  it("supports a fixed fee and a zero-rate fee", () => {
    const content = workedContent();
    const fixed = evaluateEstimate(
      {
        ...content,
        fee: {
          kind: "fixed",
          amountCents: 100000,
          reference: "Fixed fee FT-2",
        },
      },
      ctx,
    );
    expect(fixed.totals).toMatchObject({
      feeCents: 100000,
      totalCents: 3462372 + 250000 + 12345 + 100000,
      markupBps: null,
      impliedMarginBps: null,
    });
    const zero = evaluateEstimate(
      {
        ...content,
        fee: { ...content.fee!, rateBps: 0 } as EstimateContent["fee"],
      },
      ctx,
    );
    expect(zero.totals?.feeCents).toBe(0);
    expect(zero.approvable).toBe(true);
  });
  it("matches an independent bigint half-up fee for tie and near-tie bases", () => {
    const cases: [number, number][] = [
      [5, 1000],
      [1, 5000],
      [101, 1500],
      [3, 1667],
      [3, 1666],
      [999999, 9999],
      [100_000_000_000, 10000],
      [7, 7143],
    ];
    for (const [base, rate] of cases) {
      const expected = Number(
        (BigInt(base) * BigInt(rate) + BigInt(5000)) / BigInt(10000),
      );
      expect(feeOnCostCents(base, rate), `${base}x${rate}`).toBe(expected);
    }
    expect(feeOnCostCents(5, 1000)).toBe(1); // 0.5 rounds up
  });
});

describe("blockers", () => {
  const cases: [
    string,
    (content: EstimateContent) => EstimateContent,
    EstimateBlockerCode,
  ][] = [
    ["no lines", (c) => ({ ...c, lines: [] }), "estimate-empty"],
    [
      "missing price",
      (c) => withLine(c, "exc", (l) => ({ ...l, price: null })),
      "price-missing",
    ],
    [
      "missing price basis",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          price: {
            kind: "unit",
            unitPriceCents: 4250,
            unit: "BCY",
            basis: { ...basis(), reference: "  " },
          },
        })),
      "price-basis-missing",
    ],
    [
      "missing who",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          price: {
            kind: "unit",
            unitPriceCents: 4250,
            unit: "BCY",
            basis: { ...basis(), recordedBy: "" },
          },
        })),
      "price-basis-missing",
    ],
    [
      "bad basis date",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          price: {
            kind: "unit",
            unitPriceCents: 4250,
            unit: "BCY",
            basis: { ...basis(), recordedOn: "11/01/2026" },
          },
        })),
      "price-basis-missing",
    ],
    [
      "not-applicable without a reason",
      (c) =>
        withLine(c, "coping", (l) => ({
          ...l,
          price: {
            kind: "not-applicable",
            reason: " ",
            decidedBy: "x",
            decidedOn: "2026-11-02",
          },
        })),
      "not-applicable-reason-missing",
    ],
    [
      "zero price without a decision",
      (c) =>
        withLine(c, "permit", (l) => ({
          ...l,
          price: { kind: "lump-sum", amountCents: 0, basis: basis() },
        })),
      "price-zero-needs-decision",
    ],
    [
      "negative price",
      (c) =>
        withLine(c, "permit", (l) => ({
          ...l,
          price: { kind: "lump-sum", amountCents: -5, basis: basis() },
        })),
      "price-invalid",
    ],
    [
      "fractional cents",
      (c) =>
        withLine(c, "permit", (l) => ({
          ...l,
          price: { kind: "lump-sum", amountCents: 12.5, basis: basis() },
        })),
      "price-invalid",
    ],
    [
      "zero quantity",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          quantity: {
            source: "design",
            fact: fact("excavation.bank-volume", "0", "BCY"),
          },
        })),
      "quantity-zero",
    ],
    [
      "negative quantity",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          quantity: {
            source: "design",
            fact: fact("excavation.bank-volume", "-3", "BCY"),
          },
        })),
      "quantity-invalid",
    ],
    [
      "float-looking quantity",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          quantity: {
            source: "design",
            fact: fact("excavation.bank-volume", "1e3", "BCY"),
          },
        })),
      "quantity-invalid",
    ],
    [
      "quantity without a unit",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          quantity: {
            source: "design",
            fact: fact("excavation.bank-volume", "5", " "),
          },
        })),
      "quantity-unit-missing",
    ],
    [
      "price per a different unit",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          price: {
            kind: "unit",
            unitPriceCents: 4250,
            unit: "LCY",
            basis: basis(),
          },
        })),
      "price-unit-mismatch",
    ],
    [
      "design line priced as a lump sum",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          price: { kind: "lump-sum", amountCents: 500000, basis: basis() },
        })),
      "design-line-needs-unit-price",
    ],
    [
      "unit price without a quantity",
      (c) =>
        withLine(c, "permit", (l) => ({
          ...l,
          price: {
            kind: "unit",
            unitPriceCents: 100,
            unit: "ea",
            basis: basis(),
          },
        })),
      "price-needs-quantity",
    ],
    [
      "manual quantity without provenance",
      (c) =>
        withLine(c, "permit", (l) => ({
          ...l,
          quantity: {
            source: "manual",
            value: "2",
            unit: "ea",
            provenance: " ",
          },
          price: {
            kind: "unit",
            unitPriceCents: 100,
            unit: "ea",
            basis: basis(),
          },
        })),
      "quantity-provenance-missing",
    ],
    [
      "design fact without a calculation digest",
      (c) =>
        withLine(c, "exc", (l) => ({
          ...l,
          quantity: {
            source: "design",
            fact: fact("excavation.bank-volume", "5", "BCY", {
              calcDigest: "abc",
            }),
          },
        })),
      "quantity-provenance-missing",
    ],
    [
      "allowance without a customer label",
      (c) =>
        withLine(c, "lighting", (l) => ({
          ...l,
          allowance: { customerLabel: "", qualification: "q" },
        })),
      "allowance-label-missing",
    ],
    [
      "allowance without an allowance record",
      (c) => withLine(c, "lighting", ({ allowance: _allowance, ...l }) => l),
      "allowance-label-missing",
    ],
    [
      "duplicate scope",
      (c) => withLine(c, "permit", (l) => ({ ...l, scopeId: "scope-exc" })),
      "line-duplicate-scope",
    ],
    [
      "duplicate line id",
      (c) => withLine(c, "permit", (l) => ({ ...l, id: "exc" })),
      "line-duplicate-id",
    ],
    ["no fee terms", (c) => ({ ...c, fee: null }), "fee-missing"],
    [
      "fee over 100%",
      (c) => ({
        ...c,
        fee: { ...c.fee!, rateBps: 10001 } as EstimateContent["fee"],
      }),
      "fee-invalid",
    ],
    [
      "fractional fee rate",
      (c) => ({
        ...c,
        fee: { ...c.fee!, rateBps: 12.5 } as EstimateContent["fee"],
      }),
      "fee-invalid",
    ],
    [
      "no fee base",
      (c) => ({
        ...c,
        fee: { ...c.fee!, basisKinds: [] } as EstimateContent["fee"],
      }),
      "fee-basis-invalid",
    ],
    [
      "fee base repeats a kind",
      (c) => ({
        ...c,
        fee: {
          ...c.fee!,
          basisKinds: ["direct", "direct"],
        } as EstimateContent["fee"],
      }),
      "fee-basis-invalid",
    ],
    [
      "fee terms without a source",
      (c) => ({
        ...c,
        fee: { ...c.fee!, reference: "" } as EstimateContent["fee"],
      }),
      "fee-reference-missing",
    ],
    [
      "design lines with no pinned source",
      (c) => ({ ...c, quantitySource: null }),
      "quantity-source-unpinned",
    ],
    [
      "unsupported currency",
      (c) => ({ ...c, currency: "CAD" as "USD" }),
      "currency-unsupported",
    ],
  ];
  for (const [name, change, code] of cases)
    it(`blocks: ${name}`, () => {
      const result = evaluateEstimate(change(workedContent()), ctx);
      expect(result.blockers.map((blocker) => blocker.code)).toContain(code);
      expect(result.approvable).toBe(false);
    });
  it("an unpriced line never counts as zero: totals are withheld", () => {
    const result = evaluateEstimate(
      withLine(workedContent(), "exc", (l) => ({ ...l, price: null })),
      ctx,
    );
    expect(result.totals).toBeNull();
    expect(result.lines.find((line) => line.id === "exc")).toMatchObject({
      status: "blocked",
      extendedCents: null,
    });
  });
  it("blocks a quantity that rounds to zero cents", () => {
    const content = withLine(workedContent(), "exc", (l) => ({
      ...l,
      quantity: {
        source: "design",
        fact: fact("excavation.bank-volume", "0.0001", "BCY"),
      },
      price: {
        kind: "unit",
        unitPriceCents: 4999,
        unit: "BCY",
        basis: basis(),
      },
    }));
    expect(codes(content)).toContain("line-amount-rounds-to-zero");
  });
  it("blocks overflow without throwing", () => {
    const huge = withLine(workedContent(), "exc", (l) => ({
      ...l,
      quantity: {
        source: "design",
        fact: fact("excavation.bank-volume", "999999999", "BCY"),
      },
      price: {
        kind: "unit",
        unitPriceCents: ESTIMATE_LIMITS.maxCents,
        unit: "BCY",
        basis: basis(),
      },
    }));
    expect(codes(huge)).toContain("line-amount-overflow");
    const sum = {
      ...workedContent(),
      lines: [
        {
          ...workedContent().lines[3]!,
          price: {
            kind: "lump-sum" as const,
            amountCents: 60_000_000_000,
            basis: basis(),
          },
        },
        {
          ...workedContent().lines[4]!,
          price: {
            kind: "lump-sum" as const,
            amountCents: 60_000_000_000,
            basis: basis(),
          },
        },
      ],
    };
    expect(codes(sum)).toContain("total-overflow");
  });
  it("blocks a zero customer total", () => {
    const content: EstimateContent = {
      ...workedContent(),
      lines: [workedContent().lines.find((line) => line.id === "coping")!],
      fee: { kind: "fixed", amountCents: 0, reference: "Fixed fee FT-3" },
    };
    expect(codes(content)).toContain("total-zero");
  });
  it("blocks stale quantity sources and stale or unchecked design revisions", () => {
    const stale = withLine(workedContent(), "exc", (l) => ({
      ...l,
      quantity: {
        source: "design",
        fact: fact("excavation.bank-volume", "111.6667", "BCY", {
          sourceRevisionId: "rev-2",
        }),
      },
    }));
    expect(codes(stale)).toContain("quantity-source-stale");
    expect(
      codes(workedContent(), { asOf: AS_OF, currentDesignRevisionId: "rev-4" }),
    ).toContain("design-revision-stale");
    expect(codes(workedContent(), { asOf: AS_OF })).toContain(
      "design-currency-unchecked",
    );
    expect(codes(workedContent())).toEqual([]);
  });
  it("blocks expired and future-dated price bases", () => {
    expect(
      codes(workedContent(), {
        asOf: "2027-01-01T00:00:00.000Z",
        currentDesignRevisionId: "rev-3",
      }),
    ).toContain("price-basis-expired");
    // a date-only valid-through lasts through that whole UTC day
    expect(
      codes(workedContent(), {
        asOf: "2026-12-31T23:59:59.000Z",
        currentDesignRevisionId: "rev-3",
      }),
    ).toEqual([]);
    expect(
      codes(workedContent(), {
        asOf: "2026-10-31T00:00:00.000Z",
        currentDesignRevisionId: "rev-3",
      }),
    ).toContain("price-basis-dated-in-future");
  });
  it("refuses to evaluate without an as-of instant", () => {
    expect(() =>
      evaluateEstimate(workedContent(), { asOf: "yesterday" }),
    ).toThrow(EstimateInputError);
  });
  it("survives malformed line data from storage without throwing", () => {
    const garbage = {
      ...workedContent(),
      lines: [null, {}, { id: 5, price: "x" }],
    } as unknown as EstimateContent;
    const result = evaluateEstimate(garbage, ctx);
    expect(result.approvable).toBe(false);
    expect(result.totals).toBeNull();
  });
});

describe("digest", () => {
  it("is deterministic across key order and equivalent quantity spellings", async () => {
    const content = workedContent();
    const reordered = reverseKeys(content) as EstimateContent;
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(content));
    const respelled = withLine(content, "plaster", (l) => ({
      ...l,
      quantity: {
        source: "design",
        fact: fact("finishes.plaster-ordered-area", "1064.8630", "sf"),
      },
    }));
    const base = await estimateDigest(content);
    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(await estimateDigest(reordered)).toBe(base);
    expect(await estimateDigest(respelled)).toBe(base);
    expect(await estimateDigest(workedContent())).toBe(base);
  });
  it("changes when any priced input changes", async () => {
    const base = await estimateDigest(workedContent());
    const edits: EstimateContent[] = [
      withLine(workedContent(), "exc", (l) => ({
        ...l,
        price: {
          kind: "unit",
          unitPriceCents: 4251,
          unit: "BCY",
          basis: basis(),
        },
      })),
      withLine(workedContent(), "exc", (l) => ({
        ...l,
        price: {
          kind: "unit",
          unitPriceCents: 4250,
          unit: "BCY",
          basis: basis("Different quote"),
        },
      })),
      {
        ...workedContent(),
        fee: {
          ...workedContent().fee!,
          rateBps: 1501,
        } as EstimateContent["fee"],
      },
      { ...workedContent(), quantitySource: { ...pin, designRevision: 4 } },
      { ...workedContent(), revision: 2 },
    ];
    const digests = await Promise.all(
      edits.map((edit) => estimateDigest(edit)),
    );
    for (const digest of digests) expect(digest).not.toBe(base);
    expect(new Set(digests).size).toBe(digests.length);
  });
  it("refuses any float, so money can never be digested as one", async () => {
    const bad = withLine(workedContent(), "permit", (l) => ({
      ...l,
      price: { kind: "lump-sum", amountCents: 850.5, basis: basis() },
    }));
    await expect(estimateDigest(bad)).rejects.toThrow(EstimateInputError);
  });
  it("digests a calculation-ledger entry with the SHA-256 of its canonical JSON", async () => {
    const entry = {
      id: "c.1",
      label: "L",
      formula: "V = A x W",
      value: 2.5,
      unit: "cy",
      inputs: [{ symbol: "A", value: 1, unit: "sf" }],
    };
    const canonical =
      '{"formula":"V = A x W","id":"c.1","inputs":[{"symbol":"A","unit":"sf","value":1}],"label":"L","unit":"cy","value":2.5}';
    expect(await calcLedgerEntryDigest(entry)).toBe(
      await independentSha256(canonical),
    );
  });
  it("builds a fact from an engine quantity and ledger entry", async () => {
    const entry = {
      id: "str.gunite.cy",
      formula: "G = V x (1 + p)",
      value: 23.752226495739006,
      unit: "cy",
    };
    const built = await estimateQuantityFact({
      quantity: {
        code: "shell.gunite-ordered-volume",
        value: 23.752226495739006,
        unit: "cy",
        calcId: "str.gunite.cy",
      },
      ledgerEntry: entry,
      sourceRevisionId: "rev-3",
      basis: "construction-assumption",
    });
    expect(built).toMatchObject({
      code: "shell.gunite-ordered-volume",
      value: "23.7522",
      unit: "cy",
      sourceRevisionId: "rev-3",
      calcId: "str.gunite.cy",
      formula: "G = V x (1 + p)",
      basis: "construction-assumption",
    });
    expect(built.calcDigest).toBe(await calcLedgerEntryDigest(entry));
    await expect(
      estimateQuantityFact({
        quantity: { code: "x", value: 1, unit: "cy", calcId: "other" },
        ledgerEntry: entry,
        sourceRevisionId: "rev-3",
        basis: "geometry-derived",
      }),
    ).rejects.toThrow(EstimateInputError);
  });
});

describe("approval workflow", () => {
  it("approves a clean draft, pinning the digest and approval evidence", async () => {
    const draft = newEstimateDraft(workedContent());
    const approved = await approveEstimate(draft, manager, {
      currentDesignRevisionId: "rev-3",
    });
    expect(approved.status).toBe("approved");
    expect(approved.digest).toBe(await estimateDigest(workedContent()));
    expect(approved.approval).toEqual({
      approvedBy: "manager-1",
      role: "manager",
      approvedAt: AS_OF,
      preparedBy: "estimator-1",
      selfApproved: false,
      quantitiesReviewed: true,
      digest: approved.digest,
    });
    expect(approved.totals.totalCents).toBe(4281573);
    expect((await verifyApprovedEstimate(approved)).ok).toBe(true);
  });
  it("enforces separation of duties with one recorded owner exception", async () => {
    const draft = newEstimateDraft(workedContent());
    const c = { currentDesignRevisionId: "rev-3" };
    // the author, as a manager or an admin, cannot approve without the exception
    await expect(
      approveEstimate(draft, { ...manager, approvedBy: "estimator-1" }, c),
    ).rejects.toThrow(/prepared it/);
    await expect(
      approveEstimate(
        draft,
        { ...manager, approvedBy: "estimator-1", ownerException: true },
        c,
      ),
    ).rejects.toThrow(/prepared it/);
    await expect(
      approveEstimate(
        draft,
        { ...manager, approvedBy: "estimator-1", role: "admin" },
        c,
      ),
    ).rejects.toThrow(/prepared it/);
    // the last editor is treated as the author
    await expect(
      approveEstimate(draft, { ...manager, lastEditedBy: "manager-1" }, c),
    ).rejects.toThrow(/prepared it/);
    // an administrator may approve their own work only by saying so
    const owner = await approveEstimate(
      draft,
      {
        ...manager,
        approvedBy: "estimator-1",
        role: "admin",
        ownerException: true,
      },
      c,
    );
    expect(owner.approval.selfApproved).toBe(true);
    // the exception is meaningless on someone else's work
    await expect(
      approveEstimate(
        draft,
        { ...manager, role: "admin", ownerException: true },
        c,
      ),
    ).rejects.toThrow(/own estimate/);
    const other = await approveEstimate(draft, manager, c);
    expect(other.approval.selfApproved).toBe(false);
  });
  it("is deeply immutable once approved", async () => {
    const approved = await approveEstimate(
      newEstimateDraft(workedContent()),
      manager,
      { currentDesignRevisionId: "rev-3" },
    );
    expect(Object.isFrozen(approved)).toBe(true);
    expect(() => {
      (approved.content.lines[0] as { price: unknown }).price = null;
    }).toThrow(TypeError);
    expect(() => {
      (approved.totals as { totalCents: number }).totalCents = 1;
    }).toThrow(TypeError);
    expect(() => {
      (approved.approval as { approvedBy: string }).approvedBy = "someone";
    }).toThrow(TypeError);
  });
  it("detaches approved content from the draft it came from", async () => {
    const draft = newEstimateDraft(workedContent());
    const approved = await approveEstimate(draft, manager, {
      currentDesignRevisionId: "rev-3",
    });
    expect(approved.content).not.toBe(draft.content);
    expect(approved.content.lines).not.toBe(draft.content.lines);
  });
  it("refuses approval while any blocker exists, listing them", async () => {
    const draft = newEstimateDraft(
      withLine(workedContent(), "exc", (l) => ({ ...l, price: null })),
    );
    const error = await approveEstimate(draft, manager, {
      currentDesignRevisionId: "rev-3",
    }).catch((e) => e);
    expect(error).toBeInstanceOf(EstimateBlockedError);
    expect((error as EstimateBlockedError).blockers.map((b) => b.code)).toEqual(
      ["price-missing"],
    );
  });
  it("refuses approval when the design moved on or staleness was not checked", async () => {
    const draft = newEstimateDraft(workedContent());
    await expect(
      approveEstimate(draft, manager, { currentDesignRevisionId: "rev-4" }),
    ).rejects.toBeInstanceOf(EstimateBlockedError);
    await expect(approveEstimate(draft, manager, {})).rejects.toBeInstanceOf(
      EstimateBlockedError,
    );
  });
  it("refuses a member, a bad timestamp and a missing quantity-review answer", async () => {
    const draft = newEstimateDraft(workedContent());
    const c = { currentDesignRevisionId: "rev-3" };
    await expect(
      approveEstimate(draft, { ...manager, role: "member" }, c),
    ).rejects.toThrow(/manager or administrator/);
    await expect(
      approveEstimate(draft, { ...manager, approvedAt: "2026-11-20" }, c),
    ).rejects.toThrow(EstimateInputError);
    await expect(
      approveEstimate(
        draft,
        { ...manager, quantitiesReviewed: undefined as unknown as boolean },
        c,
      ),
    ).rejects.toThrow(EstimateInputError);
    await expect(
      approveEstimate(draft, { ...manager, approvedBy: " " }, c),
    ).rejects.toThrow(EstimateInputError);
  });
  it("cannot approve twice or edit an approved estimate", async () => {
    const approved = await approveEstimate(
      newEstimateDraft(workedContent()),
      manager,
      { currentDesignRevisionId: "rev-3" },
    );
    await expect(
      approveEstimate(approved as never, manager, {
        currentDesignRevisionId: "rev-3",
      }),
    ).rejects.toThrow(/Only a draft/);
    expect(() =>
      updateEstimateDraft(approved as never, workedContent()),
    ).toThrow(/Only a draft/);
  });
  it("edits a draft but never its identity, revision or lineage", () => {
    const draft = newEstimateDraft(workedContent());
    const edited = updateEstimateDraft(
      draft,
      withLine(workedContent(), "permit", (l) => ({
        ...l,
        price: {
          kind: "lump-sum",
          amountCents: 90000,
          basis: basis("Updated fee schedule"),
        },
      })),
    );
    expect(edited.status).toBe("draft");
    expect(
      draft.content.lines.find((l) => l.id === "permit")?.price,
    ).toMatchObject({ amountCents: 85000 });
    expect(() =>
      updateEstimateDraft(draft, { ...workedContent(), revision: 2 }),
    ).toThrow(/new estimate revision/);
    expect(() =>
      updateEstimateDraft(draft, { ...workedContent(), estimateId: "other" }),
    ).toThrow(EstimateInputError);
    expect(() =>
      updateEstimateDraft(draft, {
        ...workedContent(),
        supersedes: { revision: 1, digest: hex("c") },
      }),
    ).toThrow(EstimateInputError);
  });
  it("revises into a new draft that supersedes the approved digest, leaving the original untouched", async () => {
    const approved = await approveEstimate(
      newEstimateDraft(workedContent()),
      manager,
      { currentDesignRevisionId: "rev-3" },
    );
    const revision = await reviseEstimate(approved, "estimator-2");
    expect(revision.status).toBe("draft");
    expect(revision.content.revision).toBe(2);
    expect(revision.content.preparedBy).toBe("estimator-2");
    expect(revision.content.supersedes).toEqual({
      revision: 1,
      digest: approved.digest,
    });
    expect(Object.isFrozen(revision.content)).toBe(false);
    // changing the draft does not touch the approved evidence
    const changed = updateEstimateDraft(
      revision,
      withLine(revision.content, "permit", (l) => ({
        ...l,
        price: {
          kind: "lump-sum",
          amountCents: 90000,
          basis: basis("Updated fee schedule"),
        },
      })),
    );
    const approvedTwo = await approveEstimate(changed, manager, {
      currentDesignRevisionId: "rev-3",
    });
    expect(approvedTwo.digest).not.toBe(approved.digest);
    expect(approvedTwo.totals.totalCents).not.toBe(approved.totals.totalCents);
    expect(approved.totals.totalCents).toBe(4281573);
    expect(approved.content.revision).toBe(1);
    expect((await verifyApprovedEstimate(approved)).ok).toBe(true);
  });
  it("detects tampering with approved content, totals or digest", async () => {
    const approved = await approveEstimate(
      newEstimateDraft(workedContent()),
      manager,
      { currentDesignRevisionId: "rev-3" },
    );
    const clone = () => JSON.parse(JSON.stringify(approved)) as typeof approved;
    const price = clone();
    (
      price.content.lines[3] as { price: { amountCents: number } }
    ).price.amountCents = 1;
    expect((await verifyApprovedEstimate(price)).ok).toBe(false);
    const totals = clone();
    (totals as { totals: { totalCents: number } }).totals.totalCents += 1;
    expect((await verifyApprovedEstimate(totals)).ok).toBe(false);
    const digest = clone();
    (digest as { digest: string }).digest = hex("0");
    expect((await verifyApprovedEstimate(digest)).ok).toBe(false);
    // a JSON round trip with reordered keys is not tampering
    expect((await verifyApprovedEstimate(clone())).ok).toBe(true);
    await expect(reviseEstimate(price, "estimator-2")).rejects.toThrow(
      EstimateInputError,
    );
  });
  it("is issuable only while current: approved evidence goes stale when the design or price basis moves", async () => {
    const approved = await approveEstimate(
      newEstimateDraft(workedContent()),
      manager,
      { currentDesignRevisionId: "rev-3" },
    );
    const ok = await assertEstimateIssuable(approved, {
      asOf: "2026-11-25T00:00:00.000Z",
      currentDesignRevisionId: "rev-3",
    });
    expect(ok.approvable).toBe(true);
    await expect(
      assertEstimateIssuable(approved, {
        asOf: "2026-11-25T00:00:00.000Z",
        currentDesignRevisionId: "rev-4",
      }),
    ).rejects.toBeInstanceOf(EstimateBlockedError);
    await expect(
      assertEstimateIssuable(approved, {
        asOf: "2027-02-01T00:00:00.000Z",
        currentDesignRevisionId: "rev-3",
      }),
    ).rejects.toBeInstanceOf(EstimateBlockedError);
    await expect(
      assertEstimateIssuable(approved, { asOf: "2026-11-25T00:00:00.000Z" }),
    ).rejects.toBeInstanceOf(EstimateBlockedError);
  });
});

describe("re-pinning a new design revision", () => {
  const nextPin: EstimateQuantitySourcePin = {
    ...pin,
    designRevisionId: "rev-4",
    designRevision: 4,
    sourceEstimateId: "unpriced-2",
  };
  const next = (code: string, value: string, unit: string) =>
    fact(code, value, unit, { sourceRevisionId: "rev-4" });
  it("swaps in the new facts, keeps prices, and clears staleness", () => {
    const repinned = repinEstimateQuantities(workedContent(), nextPin, [
      next("excavation.bank-volume", "120", "BCY"),
      next("shell.gunite-ordered-volume", "25", "cy"),
      next("finishes.plaster-ordered-area", "1100", "sf"),
      next("finishes.coping-ordered-length", "120", "lf"),
    ]);
    const result = evaluateEstimate(repinned, {
      asOf: AS_OF,
      currentDesignRevisionId: "rev-4",
    });
    expect(result.blockers).toEqual([]);
    // 120 x 4250 = 510,000; 25 x 78,500 = 1,962,500; 1,100 x 975 = 1,072,500
    expect(result.lines.slice(0, 3).map((l) => l.extendedCents)).toEqual([
      510000, 1962500, 1072500,
    ]);
  });
  it("leaves a vanished quantity stale so the estimate stays blocked", () => {
    const repinned = repinEstimateQuantities(workedContent(), nextPin, [
      next("excavation.bank-volume", "120", "BCY"),
    ]);
    expect(
      codes(repinned, { asOf: AS_OF, currentDesignRevisionId: "rev-4" }),
    ).toContain("quantity-source-stale");
  });
});

describe("Proposal Studio mapping", () => {
  const issuable = {
    asOf: "2026-11-25T00:00:00.000Z",
    currentDesignRevisionId: "rev-3",
  };
  async function mapped(reviewed = true) {
    const approved = await approveEstimate(
      newEstimateDraft(workedContent()),
      { ...manager, quantitiesReviewed: reviewed },
      { currentDesignRevisionId: "rev-3" },
    );
    return {
      approved,
      sources: await proposalSourcesFromEstimate(approved, issuable),
    };
  }
  it("produces a financial input whose Proposal Studio total equals the estimate total", async () => {
    const { approved, sources } = await mapped();
    const breakdown = calculateProposalFinancials(sources.financial);
    expect(breakdown.estimatedDirectCosts.amountMinor).toBe(
      approved.totals.directCents,
    );
    expect(breakdown.allowances.amountMinor).toBe(
      approved.totals.allowanceCents,
    );
    expect(breakdown.taxes.amountMinor).toBe(approved.totals.taxCents);
    expect(breakdown.builderFee.amountMinor).toBe(approved.totals.feeCents);
    expect(breakdown.estimatedCustomerTotal.amountMinor).toBe(
      approved.totals.totalCents,
    );
    expect(breakdown.estimatedCustomerTotal.amountMinor).toBe(4281573);
  });
  it("maps fixed fees and direct-only fee bases the same way", async () => {
    for (const fee of [
      {
        kind: "fixed" as const,
        amountCents: 100000,
        reference: "Fixed fee FT-2",
      },
      {
        kind: "percentage" as const,
        rateBps: 1500,
        basisKinds: ["direct" as const],
        reference: "FT-4",
      },
    ]) {
      const approved = await approveEstimate(
        newEstimateDraft({ ...workedContent(), fee }),
        manager,
        { currentDesignRevisionId: "rev-3" },
      );
      const sources = await proposalSourcesFromEstimate(approved, issuable);
      expect(
        calculateProposalFinancials(sources.financial).estimatedCustomerTotal
          .amountMinor,
      ).toBe(approved.totals.totalCents);
    }
  });
  it("maps allowances one-to-one, N/A decisions to exclusions, and basis to source dates", async () => {
    const { sources } = await mapped();
    expect(sources.allowances).toEqual([
      {
        id: "lighting",
        description: "Landscape lighting",
        financialLineId: "lighting",
        qualification: "Reconciled to the lighting selection",
      },
    ]);
    expect(
      sources.financial.lines.find((l) => l.id === "lighting"),
    ).toMatchObject({
      kind: "allowance",
      description: "Allowance: Landscape lighting",
    });
    expect(sources.exclusions).toEqual([
      "Coping: not applicable (Customer supplies coping).",
    ]);
    expect(sources.financial.lines.some((l) => l.id === "coping")).toBe(false);
    expect(sources.financial.lines.find((l) => l.id === "exc")?.source).toEqual(
      {
        module: "apex-estimate",
        recordId: "estimate-1",
        revision: "1",
        provenance:
          "Fictional supplier quote Q-100 (recorded by estimator-1 on 2026-11-01)",
        effectiveFrom: "2026-11-01",
        effectiveTo: "2026-12-31",
      },
    );
    expect(sources.pricing.records).toHaveLength(6);
  });
  it("marks takeoff quantities validated only when the approver attested a review", async () => {
    const reviewed = (await mapped(true)).sources.takeoff!;
    const unreviewed = (await mapped(false)).sources.takeoff!;
    expect(
      reviewed.quantities.every((q) => q.validationStatus === "validated"),
    ).toBe(true);
    expect(
      unreviewed.quantities.every((q) => q.validationStatus === "unvalidated"),
    ).toBe(true);
    expect(reviewed.quantities.map((q) => q.code)).toEqual([
      "excavation.bank-volume",
      "shell.gunite-ordered-volume",
      "finishes.plaster-ordered-area",
      "finishes.coping-ordered-length",
    ]);
    expect(reviewed.quantities[0]).toMatchObject({
      quantity: 111.6667,
      unit: "BCY",
      sourceRevision: "3",
    });
  });
  it("refuses to map an estimate that is stale or unverifiable", async () => {
    const { approved } = await mapped();
    await expect(
      proposalSourcesFromEstimate(approved, {
        asOf: issuable.asOf,
        currentDesignRevisionId: "rev-4",
      }),
    ).rejects.toBeInstanceOf(EstimateBlockedError);
    const tampered = JSON.parse(JSON.stringify(approved)) as typeof approved;
    (
      tampered.content.lines[3] as { price: { amountCents: number } }
    ).price.amountCents = 1;
    await expect(
      proposalSourcesFromEstimate(tampered, issuable),
    ).rejects.toBeInstanceOf(EstimateInputError);
  });
  it("passes the existing Proposal Studio readiness check and freezes a snapshot", async () => {
    const { sources } = await mapped();
    const ref = {
      module: "design-studio",
      recordId: "rev-3",
      revision: "3",
      provenance: "Fictional design record",
    };
    const available = <T>(value: T) => ({
      status: "available" as const,
      value,
      reference: ref,
      verified: true,
    });
    const snapshot: ProposalSnapshot = {
      schemaVersion: 1,
      createdAt: "2026-11-25T00:00:00.000Z",
      customer: { id: "customer-1", name: "Fictional homeowner" },
      opportunity: { id: "opportunity-1", title: "Fictional pool" },
      design: available({
        id: "rev-3",
        revision: "3",
        title: "Fictional design",
        description: "Fictional design narrative",
        sourceReference: "Fictional plan",
        measurementsVerified: true,
        geometry: {
          schemaVersion: 1,
          unit: "ft",
          length: 20,
          width: 10,
          profile: [{ length: 20, startDepth: 4, endDepth: 4 }],
        },
      }),
      takeoff: available(sources.takeoff as unknown as Record<string, unknown>),
      bom: available({
        revision: "1",
        lines: [
          {
            id: "shell",
            description: "Fictional shell assembly",
            quantity: 1,
            unit: "assembly",
            assemblyVersion: "shell-v1",
            sourceRevision: sources.takeoff!.revision,
          },
        ],
      }),
      materials: available([
        {
          id: "finish",
          name: "Fictional finish",
          category: "interior",
          manufacturer: "Fixture",
          sku: "SKU",
          description: "Texture",
          assemblyReference: "finish-v1",
        },
      ]),
      pricing: available(sources.pricing as unknown as Record<string, unknown>),
      financial: available(sources.financial),
      scope: {
        inclusions: ["Specified shell"],
        exclusions: [...sources.exclusions],
        allowances: [...sources.allowances],
      },
      assets: {
        rendererVersion: "proposal-v1",
        logo: { path: "/brand/approved-logo", sha256: hex("a") },
        fonts: [{ path: "/fonts/montserrat", sha256: hex("b") }],
      },
      expiresAt: "2026-12-20T00:00:00.000Z",
    };
    const receipt = assessProposalReadiness(snapshot, "contract-ready", true);
    expect(receipt.issues).toEqual([]);
    expect(receipt.state).toBe("Ready");
    const frozen = await createProposalSnapshot(snapshot, {
      requested: "contract-ready",
      authorized: true,
    });
    expect(frozen.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("leaves quantities unvalidated, so Proposal Studio never reads them as certified", async () => {
    const { sources } = await mapped(false);
    const ref = {
      module: "design-studio",
      recordId: "rev-3",
      revision: "3",
      provenance: "Fictional design record",
    };
    const receipt = assessProposalReadiness(
      {
        schemaVersion: 1,
        createdAt: "2026-11-25T00:00:00.000Z",
        customer: { id: "c", name: "Fictional" },
        opportunity: { id: "o", title: "Fictional" },
        design: {
          status: "available",
          verified: true,
          reference: ref,
          value: {
            id: "rev-3",
            revision: "3",
            title: "t",
            description: "d",
            sourceReference: "s",
            measurementsVerified: true,
            geometry: null,
          },
        },
        takeoff: {
          status: "available",
          verified: true,
          reference: ref,
          value: sources.takeoff as unknown as Record<string, unknown>,
        },
        bom: { status: "unavailable", reason: "none" },
        materials: { status: "unavailable", reason: "none" },
        pricing: {
          status: "available",
          verified: true,
          reference: ref,
          value: sources.pricing as unknown as Record<string, unknown>,
        },
        financial: {
          status: "available",
          verified: true,
          reference: ref,
          value: sources.financial,
        },
        scope: {
          inclusions: [],
          exclusions: [],
          allowances: [...sources.allowances],
        },
        assets: {
          rendererVersion: "v",
          logo: { path: "/l", sha256: hex("a") },
          fonts: [],
        },
        expiresAt: null,
      },
      "preliminary",
      true,
    );
    expect(receipt.state).toBe("Preliminary");
    expect(receipt.issues.map((issue) => issue.code)).toContain(
      "takeoff-validation",
    );
    expect(receipt.issues.some((issue) => issue.critical)).toBe(false);
  });
});
