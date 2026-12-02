import { describe, expect, it } from "vitest";
import {
  ESTIMATE_ROW_LABEL,
  investmentRows,
  PROPOSAL_TOTAL_LABEL,
  taxNotes,
} from "./proposal-investment";
import { PROPOSAL_TOTAL_LABEL as documentTotalLabel } from "./proposal-document";

const amounts = {
  totalMinor: 115000,
  customerReimbursablesMinor: 100000,
  builderFeeMinor: 15000,
  taxesMinor: 0,
};

describe("investment rows", () => {
  it("shows one row for a total-only proposal", () => {
    expect(
      investmentRows({
        disclosure: "total-only",
        feeKind: "percentage",
        ...amounts,
      }),
    ).toEqual([{ label: ESTIMATE_ROW_LABEL, amountMinor: 115000 }]);
  });

  it("labels a percentage fee as an estimate and a fixed fee as fixed", () => {
    const percentage = investmentRows({
      disclosure: "summary",
      feeKind: "percentage",
      ...amounts,
    });
    expect(percentage.map((row) => row.label)).toEqual([
      "Estimated cost of the work",
      "Estimated APEX fee",
    ]);
    const fixed = investmentRows({
      disclosure: "summary",
      feeKind: "fixed",
      ...amounts,
    });
    expect(fixed.map((row) => row.label)).toEqual([
      "Estimated cost of the work",
      "APEX fee",
    ]);
  });

  it("prints taxes only when above zero", () => {
    const withTax = investmentRows({
      disclosure: "summary",
      feeKind: "fixed",
      ...amounts,
      taxesMinor: 8000,
    });
    expect(withTax.at(-1)).toEqual({ label: "Taxes", amountMinor: 8000 });
  });

  it("keeps one total label for the preview, browser and PDF", () => {
    expect(PROPOSAL_TOTAL_LABEL).toBe("Estimated total");
    expect(documentTotalLabel).toBe(PROPOSAL_TOTAL_LABEL);
  });
});

describe("tax notes", () => {
  const tax = (reimbursable: boolean, amountMinor: number) => ({
    kind: "tax",
    reimbursable,
    amount: { amountMinor },
  });
  it("says so when no taxes are listed", () => {
    expect(taxNotes([], true)).toEqual([
      "No taxes are listed in this estimate.",
    ]);
    expect(taxNotes([], false)).toEqual([]);
  });
  it("says taxes are not included when none are counted", () => {
    expect(taxNotes([tax(false, 500)], true)).toEqual([
      "Taxes are not included in this estimate.",
    ]);
  });
  it("says some taxes are not included when only part is counted", () => {
    expect(taxNotes([tax(true, 500), tax(false, 300)], true)).toEqual([
      "Some taxes are not included in this estimate.",
    ]);
  });
  it("has no note when taxes are counted", () => {
    expect(taxNotes([tax(true, 500)], true)).toEqual([]);
  });
});
