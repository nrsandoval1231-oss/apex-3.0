import { describe, expect, it } from "vitest";
import { verifiedManual } from "../../tests/proposal-fixtures";
import {
  PriceEvidenceInputError,
  parsePriceEvidenceInput,
  priceEvidenceInput,
} from "./proposal-pricing";

const source = {
  module: "manual-verified",
  recordId: "QUOTE-1",
  revision: "1",
  provenance: "Independent fictional acceptance quote",
  effectiveFrom: "2026-01-01",
  effectiveTo: "2026-12-31",
};

const pricing = (overrides: Record<string, unknown> = {}) => ({
  revision: "price-book-v1",
  records: [
    { id: "price-1", amount: { currency: "USD", amountMinor: 100000 }, source },
  ],
  ...overrides,
});

const record = (overrides: Record<string, unknown> = {}) => ({
  id: "price-1",
  amount: { currency: "USD", amountMinor: 100000 },
  source,
  ...overrides,
});

const rejected = (value: unknown) =>
  expect(() => parsePriceEvidenceInput(value)).toThrow(PriceEvidenceInputError);

describe("priceEvidenceInput", () => {
  it("parses the acceptance fixture pricing shape", () => {
    const { pricing: fixture } = verifiedManual();
    const parsed = parsePriceEvidenceInput(fixture);
    expect(parsed).toEqual(fixture);
  });

  it("parses a minimal valid price book", () => {
    expect(parsePriceEvidenceInput(pricing())).toEqual(pricing());
  });

  it("keeps pricing optional but rejects null", () => {
    const optional = priceEvidenceInput.optional();
    expect(optional.safeParse(undefined).success).toBe(true);
    expect(optional.safeParse(null).success).toBe(false);
  });

  it("accepts money boundaries: zero and Number.MAX_SAFE_INTEGER", () => {
    expect(
      parsePriceEvidenceInput(
        pricing({
          records: [record({ amount: { currency: "USD", amountMinor: 0 } })],
        }),
      ).records[0].amount.amountMinor,
    ).toBe(0);
    expect(
      parsePriceEvidenceInput(
        pricing({
          records: [
            record({
              amount: { currency: "GBP", amountMinor: Number.MAX_SAFE_INTEGER },
            }),
          ],
        }),
      ).records[0].amount.amountMinor,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts every supported currency", () => {
    for (const currency of ["USD", "CAD", "EUR", "GBP"] as const)
      expect(
        parsePriceEvidenceInput(
          pricing({
            records: [record({ amount: { currency, amountMinor: 1 } })],
          }),
        ).records[0].amount.currency,
      ).toBe(currency);
  });

  it("accepts revision and record ids at their maximum lengths", () => {
    const result = parsePriceEvidenceInput(
      pricing({
        revision: "r".repeat(100),
        records: [record({ id: "i".repeat(64) })],
      }),
    );
    expect(result.revision).toHaveLength(100);
    expect(result.records[0].id).toHaveLength(64);
  });

  it("accepts the maximum 500 records", () => {
    const result = parsePriceEvidenceInput(
      pricing({
        records: Array.from({ length: 500 }, (_, index) =>
          record({ id: `price-${index}` }),
        ),
      }),
    );
    expect(result.records).toHaveLength(500);
  });

  it("accepts a UTC timestamp and same-day date-only effective interval", () => {
    expect(() =>
      parsePriceEvidenceInput(
        pricing({
          records: [
            record({
              source: {
                ...source,
                effectiveFrom: "2026-01-01T00:00:00.000Z",
                effectiveTo: "2026-01-01",
              },
            }),
          ],
        }),
      ),
    ).not.toThrow();
  });

  it("rejects unknown keys at every object level", () => {
    rejected(pricing({ extra: true }));
    rejected(pricing({ records: [{ ...record(), extra: true }] }));
    rejected(
      pricing({
        records: [
          record({ amount: { currency: "USD", amountMinor: 1, extra: true } }),
        ],
      }),
    );
    rejected(
      pricing({ records: [record({ source: { ...source, extra: true } })] }),
    );
  });

  it("rejects negative, fractional and unsafe amounts", () => {
    for (const amountMinor of [
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      Number.NaN,
      Infinity,
    ])
      rejected(
        pricing({
          records: [record({ amount: { currency: "USD", amountMinor } })],
        }),
      );
  });

  it("rejects a wrong or missing currency", () => {
    rejected(
      pricing({
        records: [record({ amount: { currency: "MXN", amountMinor: 1 } })],
      }),
    );
    rejected(pricing({ records: [record({ amount: { amountMinor: 1 } })] }));
  });

  it("rejects an empty or oversized revision", () => {
    rejected(pricing({ revision: "" }));
    rejected(pricing({ revision: "   " }));
    rejected(pricing({ revision: "r".repeat(101) }));
  });

  it("rejects empty, oversized or duplicate record ids", () => {
    rejected(pricing({ records: [record({ id: "" })] }));
    rejected(pricing({ records: [record({ id: "   " })] }));
    rejected(pricing({ records: [record({ id: "i".repeat(65) })] }));
    rejected(
      pricing({
        records: [record({ id: "same" }), record({ id: "same" })],
      }),
    );
  });

  it("rejects empty records and more than 500 records", () => {
    rejected(pricing({ records: [] }));
    rejected(
      pricing({
        records: Array.from({ length: 501 }, (_, index) =>
          record({ id: `price-${index}` }),
        ),
      }),
    );
  });

  it("rejects a missing source or missing source fields", () => {
    rejected(pricing({ records: [record({ source: undefined })] }));
    for (const field of ["module", "recordId", "revision", "provenance"])
      rejected(
        pricing({
          records: [record({ source: { ...source, [field]: undefined } })],
        }),
      );
    rejected(
      pricing({ records: [record({ source: { ...source, module: " " } })] }),
    );
  });

  it("rejects malformed or impossible effective dates", () => {
    rejected(
      pricing({
        records: [record({ source: { ...source, effectiveFrom: "2026-1-1" } })],
      }),
    );
    rejected(
      pricing({
        records: [
          record({ source: { ...source, effectiveFrom: "2026-02-30" } }),
        ],
      }),
    );
    rejected(
      pricing({
        records: [
          record({
            source: {
              ...source,
              effectiveFrom: "2026-12-31",
              effectiveTo: "2026-01-01",
            },
          }),
        ],
      }),
    );
  });

  it("surfaces the failing path and a clear message", () => {
    try {
      parsePriceEvidenceInput(
        pricing({
          records: [record({ amount: { currency: "USD", amountMinor: -5 } })],
        }),
      );
      expect.unreachable("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError);
      expect(error).toBeInstanceOf(PriceEvidenceInputError);
      const failure = error as PriceEvidenceInputError;
      expect(failure.name).toBe("PriceEvidenceInputError");
      expect(failure.message).toContain("records.0.amount.amountMinor");
      expect(failure.zodError.issues.length).toBeGreaterThan(0);
    }
  });
});
