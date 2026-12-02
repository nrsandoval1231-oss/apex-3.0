// The wording of the investment table in a generated proposal, kept in one place so the
// estimate preview and the proposal can never drift apart. Pure and import-free so it
// is safe in the client bundle.

/** Label of the computed total row in the browser and PDF investment tables. */
export const PROPOSAL_TOTAL_LABEL = "Estimated total";
/** The single row a total-only proposal shows above its total. */
export const ESTIMATE_ROW_LABEL = "Estimate for your project";
export const COST_OF_WORK_LABEL = "Estimated cost of the work";
export const TAXES_LABEL = "Taxes";
export const PRELIMINARY_ESTIMATE_NOTE = "This is a preliminary estimate.";

/** A percentage fee moves with the cost it is a percentage of; a fixed fee does not. */
export function feeRowLabel(kind: "percentage" | "fixed"): string {
  return kind === "percentage" ? "Estimated APEX fee" : "APEX fee";
}

/** The part of a cost line the tax note needs. */
export interface TaxNoteLine {
  readonly kind: string;
  readonly reimbursable: boolean;
  readonly amount: { readonly amountMinor: number };
}

/**
 * A tax line left out of the total is never hidden behind a zero: say so in words.
 * `hasPricing` is false before any line is priced (nothing to say yet).
 */
export function taxNotes(
  lines: readonly TaxNoteLine[],
  hasPricing: boolean,
): string[] {
  const taxLines = lines.filter((line) => line.kind === "tax");
  const uncounted = taxLines.filter((line) => !line.reimbursable).length;
  // Whether some or none are counted is decided by the counted AMOUNT, never by line counts.
  const countedMinor = taxLines
    .filter((line) => line.reimbursable)
    .reduce((total, line) => total + line.amount.amountMinor, 0);
  if (uncounted)
    return [
      countedMinor > 0
        ? "Some taxes are not included in this estimate."
        : "Taxes are not included in this estimate.",
    ];
  return hasPricing && countedMinor === 0
    ? ["No taxes are listed in this estimate."]
    : [];
}

export interface InvestmentRow {
  readonly label: string;
  readonly amountMinor: number;
}

/**
 * The investment rows a customer sees. A total-only proposal shows one row; a summary
 * proposal shows cost, fee and (only when above zero) taxes.
 */
export function investmentRows(input: {
  readonly disclosure: "total-only" | "summary";
  readonly feeKind: "percentage" | "fixed";
  readonly totalMinor: number;
  readonly customerReimbursablesMinor: number;
  readonly builderFeeMinor: number;
  readonly taxesMinor: number;
}): InvestmentRow[] {
  if (input.disclosure === "total-only")
    return [{ label: ESTIMATE_ROW_LABEL, amountMinor: input.totalMinor }];
  return [
    {
      label: COST_OF_WORK_LABEL,
      amountMinor: input.customerReimbursablesMinor,
    },
    { label: feeRowLabel(input.feeKind), amountMinor: input.builderFeeMinor },
    // A zero is never printed as a tax amount; the note says why.
    ...(input.taxesMinor === 0
      ? []
      : [{ label: TAXES_LABEL, amountMinor: input.taxesMinor }]),
  ];
}
