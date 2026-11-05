import { describe, expect, it } from 'vitest';
import { cubicFeetToGallons, looseVolumeFromBank, orderedQuantity, rectangularVolumeCf, rectangularWettedAreaSqFt, slopedFloorLengthFt, trapezoidalSectionAreaSqFt } from './geometry.js';

const profile = [
  { lengthFt: 10, startDepthFt: 3.5, endDepthFt: 3.5 },
  { lengthFt: 14, startDepthFt: 3.5, endDepthFt: 6 },
  { lengthFt: 6, startDepthFt: 6, endDepthFt: 6 },
];

describe('independent geometry checks', () => {
  it('integrates three rectangles/trapezoids: 35 + 66.5 + 36 = 137.5 sf', () => {
    expect(trapezoidalSectionAreaSqFt(profile)).toBe(137.5);
  });
  it('uses slope length rather than plan length: 10 + sqrt(202.25) + 6', () => {
    expect(slopedFloorLengthFt(profile)).toBeCloseTo(16 + Math.sqrt(202.25), 12);
  });
  it('checks a 6x6x3.5 spa independently: 126 cf and 120 sf', () => {
    expect(rectangularVolumeCf(6, 6, 3.5)).toBe(126);
    expect(rectangularWettedAreaSqFt(6, 6, 3.5)).toBe(120);
  });
  it('uses the US liquid-gallon conversion', () => {
    expect(cubicFeetToGallons(126)).toBeCloseTo(942.54552, 8);
  });
  it('applies swell and waste explicitly, never as hidden defaults', () => {
    expect(looseVolumeFromBank(100, 0.25)).toBe(125);
    expect(orderedQuantity(900, 0.05)).toBeCloseTo(945, 12);
  });
  it('rejects invalid and non-finite dimensions', () => {
    expect(() => rectangularVolumeCf(-1, 6, 3)).toThrow(RangeError);
    expect(() => looseVolumeFromBank(100, Number.NaN)).toThrow(RangeError);
  });
});
