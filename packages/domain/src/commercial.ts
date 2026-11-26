/** Integer-cent commercial arithmetic. Rates are inputs, never hidden rate cards. */
function requireSafeCents(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${name} must be non-negative integer cents.`);
}
/** One rate cap for every fee or markup: 10000 basis points is 100%. */
export const MAX_FEE_RATE_BPS = 10_000;
function requireRateBps(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_FEE_RATE_BPS)
    throw new RangeError(
      `Rate must be integer basis points from 0 through ${MAX_FEE_RATE_BPS}.`,
    );
}

/**
 * Markup-on-cost fee: cost x rate, rounded half-up to whole cents exactly once.
 * Computed with integers so no float rounding can move a half-cent tie.
 */
export function feeOnCostCents(
  directCostCents: number,
  feeRateBps: number,
): number {
  requireSafeCents(directCostCents, "Direct cost");
  requireRateBps(feeRateBps);
  const fee =
    (BigInt(directCostCents) * BigInt(feeRateBps) + BigInt(5_000)) /
    BigInt(10_000);
  return Number(fee);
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

/**
 * Gross margin on price, in integer basis points, implied by a markup on cost:
 * margin = markup / (1 + markup). 3000 bps markup is 2308 bps (23.08%) margin.
 * Rounded half-up to a whole basis point; the rate itself never depends on job size.
 */
export function marginBpsFromMarkupBps(markupRateBps: number): number {
  requireRateBps(markupRateBps);
  return Math.floor(
    (2 * markupRateBps * 10_000 + (10_000 + markupRateBps)) /
      (2 * (10_000 + markupRateBps)),
  );
}

/**
 * Markup on cost needed to earn a target gross margin on price:
 * markup = margin / (1 - margin). A margin of 5000 bps or more would need a markup
 * above the 10000 bps cap, so it is refused. Rounded half-up; the result is the stored
 * rate, and marginBpsFromMarkupBps shows the margin it actually earns.
 */
export function markupBpsFromMarginBps(marginBps: number): number {
  if (
    !Number.isInteger(marginBps) ||
    marginBps < 0 ||
    marginBps > MAX_FEE_RATE_BPS / 2
  )
    throw new RangeError(
      `Margin must be integer basis points from 0 through ${MAX_FEE_RATE_BPS / 2}.`,
    );
  const denominator = 10_000 - marginBps;
  return Math.floor((2 * marginBps * 10_000 + denominator) / (2 * denominator));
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
