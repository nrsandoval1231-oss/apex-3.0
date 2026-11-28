import { describe, expect, it } from "vitest";
import {
  EstimateError,
  assessEstimateIssuable,
  estimateTotals,
  parseEstimatePricing,
  toProposalCostLines,
  type EstimateLine,
  type EstimatePricing,
} from "./estimate.js";

const source = {
  module: "estimate",
  recordId: "rec-1",
  revision: "1",
  provenance: "approved-rate",
};

function rawLine(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "line-1",
    scopeId: "scope-1",
    description: "Excavation",
    kind: "direct",
    quantity: 2,
    unit: "cy",
    unitPriceMinor: 1500,
    amount: { currency: "USD", amountMinor: 3000 },
    reimbursable: true,
    source: { ...source },
    ...overrides,
  };
}

function rawPricing(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    currency: "USD",
    lines: [rawLine()],
    feeRateBps: 1500,
    basis: {
      rateLibraryRevision: "rl-1",
      approvedBy: "manager-1",
      approvedAt: "2026-01-01T00:00:00Z",
    },
    ...overrides,
  };
}

function parseOk(input: unknown): EstimatePricing {
  const result = parseEstimatePricing(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

function parseIssues(input: unknown) {
  const result = parseEstimatePricing(input);
  if (result.ok) throw new Error("Expected the input to be rejected.");
  return result.issues;
}

function issuePaths(input: unknown): string[] {
  return parseIssues(input).map((issue) => issue.path);
}

function typedLine(overrides: Partial<EstimateLine> = {}): EstimateLine {
  return {
    id: "line-1",
    scopeId: "scope-1",
    description: "Excavation",
    kind: "direct",
    quantity: 2,
    unit: "cy",
    unitPriceMinor: 1500,
    amount: { currency: "USD", amountMinor: 3000 },
    reimbursable: true,
    source: { ...source },
    ...overrides,
  };
}

function typedPricing(
  overrides: Partial<EstimatePricing> = {},
): EstimatePricing {
  return {
    currency: "USD",
    lines: [typedLine()],
    feeRateBps: 1500,
    basis: {
      rateLibraryRevision: "rl-1",
      approvedBy: "manager-1",
      approvedAt: "2026-01-01T00:00:00Z",
    },
    ...overrides,
  };
}

describe("EstimateError", () => {
  it("extends RangeError and is named", () => {
    const error = new EstimateError("bad");
    expect(error).toBeInstanceOf(RangeError);
    expect(error).toBeInstanceOf(EstimateError);
    expect(error.name).toBe("EstimateError");
    expect(error.message).toBe("bad");
  });
});

describe("parseEstimatePricing", () => {
  it("accepts a well-formed estimate", () => {
    const value = parseOk(rawPricing());
    expect(value.currency).toBe("USD");
    expect(value.feeRateBps).toBe(1500);
    expect(value.basis).toEqual({
      rateLibraryRevision: "rl-1",
      approvedBy: "manager-1",
      approvedAt: "2026-01-01T00:00:00Z",
    });
    expect(value.lines).toHaveLength(1);
    expect(value.lines[0]).toEqual({
      id: "line-1",
      scopeId: "scope-1",
      description: "Excavation",
      kind: "direct",
      quantity: 2,
      unit: "cy",
      unitPriceMinor: 1500,
      amount: { currency: "USD", amountMinor: 3000 },
      reimbursable: true,
      source,
    });
  });

  it("accepts zero lines, a null fee rate and a null basis", () => {
    const value = parseOk(
      rawPricing({ lines: [], feeRateBps: null, basis: null }),
    );
    expect(value.lines).toEqual([]);
    expect(value.feeRateBps).toBeNull();
    expect(value.basis).toBeNull();
  });

  it("rejects non-object input", () => {
    for (const input of [null, undefined, [], "pricing", 7, true]) {
      const result = parseEstimatePricing(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].path).toBe("");
      }
    }
  });

  it("rejects unknown top-level keys", () => {
    const paths = issuePaths(rawPricing({ records: [] }));
    expect(paths).toContain("records");
  });

  it("rejects the unvalidated legacy records-shaped pricing payload", () => {
    const paths = issuePaths({
      records: [{ id: "p1", amount: { currency: "USD", amountMinor: 100 } }],
    });
    expect(paths).toContain("records");
    expect(paths).toContain("currency");
    expect(paths).toContain("lines");
    expect(paths).toContain("feeRateBps");
    expect(paths).toContain("basis");
  });

  it("rejects unsupported currencies", () => {
    expect(issuePaths(rawPricing({ currency: "JPY" }))).toContain("currency");
    expect(issuePaths(rawPricing({ currency: "usd" }))).toContain("currency");
    expect(issuePaths(rawPricing({ currency: 840 }))).toContain("currency");
  });

  it("bounds the line list at zero through 500", () => {
    const lines = Array.from({ length: 500 }, (_, index) =>
      rawLine({ id: `line-${index}`, scopeId: `scope-${index}` }),
    );
    expect(parseOk(rawPricing({ lines })).lines).toHaveLength(500);
    const tooMany = [
      ...lines,
      rawLine({ id: "line-500", scopeId: "scope-500" }),
    ];
    expect(issuePaths(rawPricing({ lines: tooMany }))).toContain("lines");
    expect(issuePaths(rawPricing({ lines: undefined }))).toContain("lines");
  });

  it("rejects duplicate line ids", () => {
    const paths = issuePaths(
      rawPricing({
        lines: [rawLine(), rawLine({ scopeId: "scope-2" })],
      }),
    );
    expect(paths).toContain("lines[1].id");
  });

  it("collects every issue with precise paths", () => {
    const paths = issuePaths(
      rawPricing({
        currency: "JPY",
        feeRateBps: -1,
        basis: { rateLibraryRevision: "", approvedBy: "", approvedAt: "nope" },
        lines: [
          rawLine(),
          rawLine({ id: "line-2", scopeId: "scope-2" }),
          rawLine({
            id: "line-3",
            scopeId: "scope-3",
            amount: { currency: "USD", amountMinor: 9999 },
          }),
        ],
      }),
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        "currency",
        "feeRateBps",
        "basis.rateLibraryRevision",
        "basis.approvedBy",
        "basis.approvedAt",
        "lines[2].amount.amountMinor",
      ]),
    );
    // A single bad line does not hide the others.
    expect(paths).not.toContain("lines[0].id");
    expect(paths).not.toContain("lines[1].id");
  });

  it("requires non-empty trimmed text fields", () => {
    expect(issuePaths(rawPricing({ lines: [rawLine({ id: "" })] }))).toContain(
      "lines[0].id",
    );
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ id: "   " })] })),
    ).toContain("lines[0].id");
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ scopeId: "" })] })),
    ).toContain("lines[0].scopeId");
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ description: "" })] })),
    ).toContain("lines[0].description");
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ unit: "" })] })),
    ).toContain("lines[0].unit");
  });

  it("bounds descriptions at 500 characters", () => {
    const accepted = "d".repeat(500);
    expect(
      parseOk(rawPricing({ lines: [rawLine({ description: accepted })] }))
        .lines[0].description,
    ).toHaveLength(500);
    expect(
      issuePaths(
        rawPricing({ lines: [rawLine({ description: "d".repeat(501) })] }),
      ),
    ).toContain("lines[0].description");
  });

  it("rejects a non-boolean reimbursable flag", () => {
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ reimbursable: "yes" })] })),
    ).toContain("lines[0].reimbursable");
  });

  it("rejects unknown cost kinds", () => {
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ kind: "discount" })] })),
    ).toContain("lines[0].kind");
  });

  it("rejects change-order lines at parse time", () => {
    const result = parseEstimatePricing(
      rawPricing({ lines: [rawLine({ kind: "change-order" })] }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual({
      path: "lines[0].kind",
      message: "Change orders are not part of an estimate",
    });
  });

  it("requires a positive finite quantity with at most four decimals", () => {
    for (const quantity of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        issuePaths(rawPricing({ lines: [rawLine({ quantity })] })),
      ).toContain("lines[0].quantity");
    }
    expect(
      issuePaths(
        rawPricing({
          lines: [
            rawLine({
              quantity: 0.00001,
              unitPriceMinor: 0,
              amount: { currency: "USD", amountMinor: 0 },
            }),
          ],
        }),
      ),
    ).toContain("lines[0].quantity");
  });

  it("accepts four-decimal quantity boundaries", () => {
    const value = parseOk(
      rawPricing({
        lines: [
          rawLine({
            quantity: 0.0001,
            unitPriceMinor: 0,
            amount: { currency: "USD", amountMinor: 0 },
          }),
          rawLine({
            id: "line-2",
            scopeId: "scope-2",
            quantity: 1234.5678,
            unitPriceMinor: 0,
            amount: { currency: "USD", amountMinor: 0 },
          }),
        ],
      }),
    );
    expect(value.lines[0].quantity).toBe(0.0001);
    expect(value.lines[1].quantity).toBe(1234.5678);
  });

  it("rejects unsafe, negative or fractional unit prices", () => {
    for (const unitPriceMinor of [
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      Number.NaN,
      "1500",
    ]) {
      expect(
        issuePaths(
          rawPricing({
            lines: [
              rawLine({
                unitPriceMinor,
                amount: { currency: "USD", amountMinor: 3000 },
              }),
            ],
          }),
        ),
      ).toContain("lines[0].unitPriceMinor");
    }
  });

  it("rejects unsafe or negative amounts", () => {
    for (const amountMinor of [
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      Number.NaN,
      "3000",
    ]) {
      expect(
        issuePaths(
          rawPricing({
            lines: [rawLine({ amount: { currency: "USD", amountMinor } })],
          }),
        ),
      ).toContain("lines[0].amount.amountMinor");
    }
  });

  it("rejects a missing amount object", () => {
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ amount: null })] })),
    ).toContain("lines[0].amount");
  });

  it("requires amountMinor to equal Math.round(quantity × unit price)", () => {
    const rounded = parseOk(
      rawPricing({
        lines: [
          rawLine({
            quantity: 1.1,
            unitPriceMinor: 101,
            amount: { currency: "USD", amountMinor: 111 },
          }),
        ],
      }),
    );
    expect(rounded.lines[0].amount.amountMinor).toBe(111);
    expect(
      issuePaths(
        rawPricing({
          lines: [
            rawLine({
              quantity: 1.1,
              unitPriceMinor: 101,
              amount: { currency: "USD", amountMinor: 110 },
            }),
          ],
        }),
      ),
    ).toContain("lines[0].amount.amountMinor");
    expect(
      issuePaths(
        rawPricing({
          lines: [rawLine({ amount: { currency: "USD", amountMinor: 2999 } })],
        }),
      ),
    ).toContain("lines[0].amount.amountMinor");
  });

  it("requires each line amount currency to match the estimate currency", () => {
    expect(issuePaths(rawPricing({ currency: "CAD" }))).toContain(
      "lines[0].amount.currency",
    );
  });

  it("rejects an incomplete source reference", () => {
    for (const field of ["module", "recordId", "revision", "provenance"]) {
      const broken = { ...source, [field]: "" };
      expect(
        issuePaths(rawPricing({ lines: [rawLine({ source: broken })] })),
      ).toContain(`lines[0].source.${field}`);
    }
    expect(
      issuePaths(rawPricing({ lines: [rawLine({ source: null })] })),
    ).toContain("lines[0].source");
  });

  it("preserves optional source effective dates", () => {
    const value = parseOk(
      rawPricing({
        lines: [
          rawLine({
            source: {
              ...source,
              effectiveFrom: "2026-01-01",
              effectiveTo: "2026-12-31",
            },
          }),
        ],
      }),
    );
    expect(value.lines[0].source).toEqual({
      ...source,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-12-31",
    });
  });

  it("validates fee rate boundaries", () => {
    for (const feeRateBps of [0, 10_000]) {
      expect(parseOk(rawPricing({ feeRateBps })).feeRateBps).toBe(feeRateBps);
    }
    for (const feeRateBps of [-1, 10_001, 1.5, Number.NaN, "1500", undefined]) {
      expect(issuePaths(rawPricing({ feeRateBps }))).toContain("feeRateBps");
    }
  });

  it("validates the approved price basis", () => {
    for (const approvedAt of [
      "2026-01-01",
      "2026-01-01T12:30:00Z",
      "2026-01-01T12:30:00.500Z",
    ]) {
      expect(
        parseOk(
          rawPricing({
            basis: {
              rateLibraryRevision: "rl-1",
              approvedBy: "manager-1",
              approvedAt,
            },
          }),
        ).basis?.approvedAt,
      ).toBe(approvedAt);
    }
    for (const approvedAt of [
      "",
      "2026-01-01T12:30:00",
      "01/01/2026",
      "2026-13-01",
    ]) {
      expect(
        issuePaths(
          rawPricing({
            basis: {
              rateLibraryRevision: "rl-1",
              approvedBy: "manager-1",
              approvedAt,
            },
          }),
        ),
      ).toContain("basis.approvedAt");
    }
    expect(issuePaths(rawPricing({ basis: undefined }))).toContain("basis");
    expect(issuePaths(rawPricing({ basis: [] }))).toContain("basis");
    expect(
      issuePaths(rawPricing({ basis: { rateLibraryRevision: "rl-1" } })),
    ).toEqual(expect.arrayContaining(["basis.approvedBy", "basis.approvedAt"]));
  });
});

describe("assessEstimateIssuable", () => {
  it("accepts a complete estimate", () => {
    expect(assessEstimateIssuable(typedPricing())).toEqual({
      issuable: true,
      blockers: [],
    });
  });

  it("blocks a missing approved price basis", () => {
    const result = assessEstimateIssuable(typedPricing({ basis: null }));
    expect(result.issuable).toBe(false);
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0]).toMatch(/basis/i);
  });

  it("blocks a zero-line estimate", () => {
    const result = assessEstimateIssuable(typedPricing({ lines: [] }));
    expect(result.issuable).toBe(false);
    expect(result.blockers[0]).toMatch(/no cost lines/i);
  });

  it("collects every blocker instead of throwing", () => {
    const result = assessEstimateIssuable(
      typedPricing({
        basis: null,
        lines: [
          typedLine({
            id: "excluded-1",
            scopeId: "scope-excluded",
            kind: "excluded",
            amount: { currency: "USD", amountMinor: 100 },
          }),
          typedLine({
            id: "direct-1",
            scopeId: "scope-direct",
            amount: { currency: "USD", amountMinor: 0 },
            source: { ...source, provenance: "approved-rate" },
          }),
        ],
      }),
    );
    expect(result.issuable).toBe(false);
    expect(result.blockers).toHaveLength(3);
    expect(result.blockers.join(" ")).toMatch(/basis/i);
    expect(result.blockers.join(" ")).toMatch(/excluded-1/);
    expect(result.blockers.join(" ")).toMatch(/direct-1/);
  });

  it("allows a zero excluded line", () => {
    const result = assessEstimateIssuable(
      typedPricing({
        lines: [
          typedLine({
            kind: "excluded",
            amount: { currency: "USD", amountMinor: 0 },
          }),
        ],
      }),
    );
    expect(result).toEqual({ issuable: true, blockers: [] });
  });

  it("allows a zero direct line only with not-applicable provenance", () => {
    const allowed = assessEstimateIssuable(
      typedPricing({
        lines: [
          typedLine({
            amount: { currency: "USD", amountMinor: 0 },
            source: { ...source, provenance: "not-applicable" },
          }),
        ],
      }),
    );
    expect(allowed).toEqual({ issuable: true, blockers: [] });
    const blocked = assessEstimateIssuable(
      typedPricing({
        lines: [
          typedLine({
            amount: { currency: "USD", amountMinor: 0 },
            source: { ...source, provenance: "rate-card" },
          }),
        ],
      }),
    );
    expect(blocked.issuable).toBe(false);
  });
});

describe("estimateTotals", () => {
  it("sums direct, allowance and tax and applies the fee to direct cost only", () => {
    const totals = estimateTotals(
      typedPricing({
        feeRateBps: 1500,
        lines: [
          typedLine(),
          typedLine({
            id: "allowance-1",
            scopeId: "scope-allowance",
            kind: "allowance",
            amount: { currency: "USD", amountMinor: 2000 },
          }),
          typedLine({
            id: "tax-1",
            scopeId: "scope-tax",
            kind: "tax",
            amount: { currency: "USD", amountMinor: 500 },
          }),
        ],
      }),
    );
    // fee = round(3000 * 1500 / 10000) = 450
    expect(totals).toEqual({
      directMinor: 3000,
      allowanceMinor: 2000,
      taxMinor: 500,
      feeMinor: 450,
      totalMinor: 5950,
    });
  });

  it("treats a null fee rate as zero", () => {
    const totals = estimateTotals(
      typedPricing({ feeRateBps: null, lines: [typedLine()] }),
    );
    expect(totals.feeMinor).toBe(0);
    expect(totals.totalMinor).toBe(3000);
  });

  it("ignores excluded lines", () => {
    const totals = estimateTotals(
      typedPricing({
        lines: [
          typedLine(),
          typedLine({
            id: "excluded-1",
            scopeId: "scope-excluded",
            kind: "excluded",
            amount: { currency: "USD", amountMinor: 5000 },
          }),
        ],
      }),
    );
    expect(totals.directMinor).toBe(3000);
    expect(totals.totalMinor).toBe(3450);
  });

  it("rounds the fee to the nearest minor unit", () => {
    const totals = estimateTotals(
      typedPricing({
        feeRateBps: 1500,
        lines: [
          typedLine({
            quantity: 1,
            unitPriceMinor: 333,
            amount: { currency: "USD", amountMinor: 333 },
          }),
        ],
      }),
    );
    // round(333 * 1500 / 10000) = round(49.95) = 50
    expect(totals.feeMinor).toBe(50);
    expect(totals.totalMinor).toBe(383);
  });

  it("supports a 100 percent fee rate", () => {
    const totals = estimateTotals(
      typedPricing({ feeRateBps: 10_000, lines: [typedLine()] }),
    );
    expect(totals.feeMinor).toBe(3000);
    expect(totals.totalMinor).toBe(6000);
  });

  it("rejects change-order lines", () => {
    expect(() =>
      estimateTotals(
        typedPricing({
          lines: [
            typedLine({
              kind: "change-order",
              amount: { currency: "USD", amountMinor: 100 },
            }),
          ],
        }),
      ),
    ).toThrow(EstimateError);
    expect(() =>
      estimateTotals(
        typedPricing({
          lines: [
            typedLine({
              kind: "change-order",
              amount: { currency: "USD", amountMinor: 100 },
            }),
          ],
        }),
      ),
    ).toThrow(/change-order/i);
  });
});

describe("toProposalCostLines", () => {
  it("maps estimate lines onto the proposal cost-line shape", () => {
    const pricing = typedPricing({
      lines: [
        typedLine(),
        typedLine({
          id: "allowance-1",
          scopeId: "scope-allowance",
          kind: "allowance",
          amount: { currency: "USD", amountMinor: 2000 },
          reimbursable: false,
        }),
      ],
    });
    const lines = toProposalCostLines(pricing);
    expect(lines).toEqual([
      {
        id: "line-1",
        scopeId: "scope-1",
        description: "Excavation",
        kind: "direct",
        amount: { currency: "USD", amountMinor: 3000 },
        reimbursable: true,
        source,
      },
      {
        id: "allowance-1",
        scopeId: "scope-allowance",
        description: "Excavation",
        kind: "allowance",
        amount: { currency: "USD", amountMinor: 2000 },
        reimbursable: false,
        source,
      },
    ]);
  });

  it("does not alias the input amount or source objects", () => {
    const pricing = typedPricing();
    const [mapped] = toProposalCostLines(pricing);
    mapped.amount.amountMinor = 1;
    mapped.source.revision = "2";
    expect(pricing.lines[0].amount.amountMinor).toBe(3000);
    expect(pricing.lines[0].source.revision).toBe("1");
  });
});
