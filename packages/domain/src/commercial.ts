/** Integer-cent commercial arithmetic. Rates are inputs, never hidden rate cards. */
function requireSafeCents(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${name} must be non-negative integer cents.`);
}
function requireRateBps(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 10_000)
    throw new RangeError(
      "Rate must be integer basis points from 0 through 10000.",
    );
}

export function feeOnCostCents(
  directCostCents: number,
  feeRateBps: number,
): number {
  requireSafeCents(directCostCents, "Direct cost");
  requireRateBps(feeRateBps);
  return Math.round((directCostCents * feeRateBps) / 10_000);
}

export function costPlusTotalCents(
  directCostCents: number,
  feeRateBps: number,
): number {
  return directCostCents + feeOnCostCents(directCostCents, feeRateBps);
}

/** Decimal gross-margin ratio: markup / (1 + markup), independent of job size. */
export function grossMarginRatioFromMarkup(markupRateBps: number): number {
  requireRateBps(markupRateBps);
  return markupRateBps / (10_000 + markupRateBps);
}

export interface PricingResolution {
  readonly amountCents: number | null;
  readonly basis: string;
  readonly notApplicable: boolean;
}

/** No unresolved or unexplained amount can become an issuable price. */
export function resolveApprovedPrice(input: PricingResolution): number | null {
  if (input.notApplicable)
    return input.amountCents === null || input.amountCents === 0 ? 0 : null;
  if (input.amountCents === null || input.basis.trim().length === 0)
    return null;
  requireSafeCents(input.amountCents, "Approved price");
  return input.amountCents;
}
