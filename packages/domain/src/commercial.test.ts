import { describe, expect, it } from 'vitest';
import { costPlusTotalCents, feeOnCostCents, grossMarginRatioFromMarkup, resolveApprovedPrice } from './commercial.js';

describe('commercial arithmetic', () => {
  it('checks $120,000 cost plus 30% = $156,000', () => {
    expect(feeOnCostCents(12_000_000, 3_000)).toBe(3_600_000);
    expect(costPlusTotalCents(12_000_000, 3_000)).toBe(15_600_000);
  });
  it('distinguishes 30% markup from 23.0769% margin', () => {
    expect(grossMarginRatioFromMarkup(3_000)).toBeCloseTo(0.2307692308, 10);
  });
  it('rounds the fee once to integer cents', () => {
    expect(feeOnCostCents(101, 1_500)).toBe(15);
  });
  it('fails closed when a price or basis is missing', () => {
    expect(resolveApprovedPrice({ amountCents: null, basis: 'quote', notApplicable: false })).toBeNull();
    expect(resolveApprovedPrice({ amountCents: 100, basis: ' ', notApplicable: false })).toBeNull();
    expect(resolveApprovedPrice({ amountCents: 100, basis: 'Vendor Q-1', notApplicable: false })).toBe(100);
    expect(resolveApprovedPrice({ amountCents: null, basis: 'Excluded', notApplicable: true })).toBe(0);
    expect(resolveApprovedPrice({ amountCents: 100, basis: 'Contradiction', notApplicable: true })).toBeNull();
  });
});
