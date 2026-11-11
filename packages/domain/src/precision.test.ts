import { describe, expect, it } from 'vitest';
import { calculatePrecisionTakeoff, validatePrecisionPlan, type PrecisionPlan } from './precision.js';

const rectangle: PrecisionPlan = { schemaVersion: 1, unit: 'ft', length: 30, width: 15, profile: [{ length: 30, startDepth: 4, endDepth: 4 }] };
const quantities = (plan: PrecisionPlan) => Object.fromEntries(calculatePrecisionTakeoff(plan, 'revision-1').lines.map(line => [line.id, line.quantity]));

describe('precision rectangular takeoff reference calculations', () => {
  it('matches independent flat-bottom reference: 450 sf floor, 360 sf walls, 1800 cf water', () => {
    expect(quantities(rectangle)).toEqual({ 'plan-area': 450, perimeter: 90, 'water-volume': 1800, 'water-gallons': 13464.936, 'floor-area': 450, 'wall-area': 360, 'interior-area': 810 });
  });
  it('uses actual slope lengths and trapezoidal side walls for variable depth', () => {
    const result = quantities({ ...rectangle, length: 10, width: 6, profile: [{ length: 4, startDepth: 3, endDepth: 3 }, { length: 6, startDepth: 3, endDepth: 5 }] });
    // Cross section: 4*3 + 6*(3+5)/2 = 36; end walls: 6*(3+5) = 48.
    expect(result['water-volume']).toBe(216);
    expect(result['wall-area']).toBe(120);
    expect(result['floor-area']).toBeCloseTo(24 + 6 * Math.sqrt(40), 12);
    expect(result['interior-area']).toBeCloseTo(144 + 6 * Math.sqrt(40), 12);
  });
  it('converts all metric dimensions using the exact international foot', () => {
    const metric: PrecisionPlan = { schemaVersion: 1, unit: 'm', length: 9.144, width: 4.572, profile: [{ length: 9.144, startDepth: 1.2192, endDepth: 1.2192 }] };
    const result = quantities(metric);
    for (const [id, expected] of Object.entries(quantities(rectangle))) expect(result[id]).toBeCloseTo(expected, 8);
  });
  it('recalculates deterministically without mutating prior quantities or source inputs', () => {
    const plan = structuredClone(rectangle);
    const before = calculatePrecisionTakeoff(plan, 'revision-1');
    expect(calculatePrecisionTakeoff(plan, 'revision-1')).toEqual(before);
    plan.width = 20;
    expect(quantities(plan)['water-volume']).toBe(2400);
    expect(before.lines.find(line => line.id === 'water-volume')?.quantity).toBe(1800);
    expect(before.lines[0].inputs.plan).toEqual(rectangle);
  });
  it('retains formula, conversion evidence, revision, classification and missing construction requirements', () => {
    const result = calculatePrecisionTakeoff(rectangle, 'revision-1');
    for (const line of result.lines) {
      expect(line.sourceRevision).toBe('revision-1');
      expect(line.formula.length).toBeGreaterThan(5);
      expect(line.inputs).toHaveProperty('linearFeetPerInputUnit');
      expect(line.assumptions.length).toBeGreaterThan(0);
      expect(line.classification).toBe('calculated');
      expect(line.validationStatus).toBe('geometry-validated');
      expect(Number.isFinite(line.quantity)).toBe(true);
    }
    expect(result.missingInputs.join(' ')).toMatch(/shell/i);
    expect(result.missingInputs.join(' ')).toMatch(/spa/i);
    expect(result.lines.map(line => line.id)).not.toContain('gunite');
    expect(() => calculatePrecisionTakeoff(rectangle, '')).toThrow(RangeError);
  });
});

describe('canonical plan input validation', () => {
  it('round-trips a detached canonical plan', () => {
    const input = structuredClone(rectangle);
    const parsed = validatePrecisionPlan(input);
    expect(parsed).toEqual(input);
    expect(parsed).not.toBe(input);
    expect(parsed.profile).not.toBe(input.profile);
  });
  it.each([
    null, {}, { ...rectangle, unit: 'yd' }, { ...rectangle, schemaVersion: 2 },
    { ...rectangle, width: 0 }, { ...rectangle, length: Infinity }, { ...rectangle, width: NaN },
    { ...rectangle, width: 1000000 }, { ...rectangle, unexpected: true },
    { ...rectangle, profile: [] }, { ...rectangle, profile: [{ length: 29, startDepth: 4, endDepth: 4 }] },
    { ...rectangle, profile: [{ length: 30, startDepth: -1, endDepth: 4 }] },
    { ...rectangle, profile: [{ length: 0, startDepth: 4, endDepth: 4 }] },
    { ...rectangle, profile: [{ length: 30, startDepth: 4, endDepth: Infinity }] },
    { ...rectangle, profile: [{ length: 30, startDepth: 4, endDepth: 4, unknown: 1 }] },
    { ...rectangle, profile: [{ length: 15, startDepth: 4, endDepth: 4 }, { length: 15, startDepth: 5, endDepth: 5 }] },
    { ...rectangle, profile: Array.from({ length: 257 }, () => ({ length: 30 / 257, startDepth: 4, endDepth: 4 })) },
  ])('rejects unsupported or incomplete geometry %#', (input) => {
    expect(() => validatePrecisionPlan(input)).toThrow(RangeError);
    expect(() => calculatePrecisionTakeoff(input as PrecisionPlan, 'revision-1')).toThrow(RangeError);
  });
});
