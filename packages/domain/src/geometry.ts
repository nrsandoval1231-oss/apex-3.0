/** Framework-independent rectangular pool primitives recovered from APEX 2.0.
 * These functions cover only independently verified mathematics; they do not
 * reproduce the complete Designer model or imply engineering/code approval.
 */
export const US_GALLONS_PER_CUBIC_FOOT = 7.48052;
export const CUBIC_FEET_PER_CUBIC_YARD = 27;

export interface ProfileSegment {
  readonly lengthFt: number;
  readonly startDepthFt: number;
  readonly endDepthFt: number;
}

function requireFiniteNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be finite and non-negative.`);
}

export function trapezoidalSectionAreaSqFt(segments: readonly ProfileSegment[]): number {
  return segments.reduce((sum, segment) => {
    requireFiniteNonNegative(segment.lengthFt, 'Segment length');
    requireFiniteNonNegative(segment.startDepthFt, 'Segment start depth');
    requireFiniteNonNegative(segment.endDepthFt, 'Segment end depth');
    return sum + segment.lengthFt * (segment.startDepthFt + segment.endDepthFt) / 2;
  }, 0);
}

export function slopedFloorLengthFt(segments: readonly ProfileSegment[]): number {
  return segments.reduce((sum, segment) => {
    requireFiniteNonNegative(segment.lengthFt, 'Segment length');
    return sum + Math.hypot(segment.lengthFt, segment.endDepthFt - segment.startDepthFt);
  }, 0);
}

export function cubicFeetToGallons(volumeCf: number): number {
  requireFiniteNonNegative(volumeCf, 'Volume');
  return volumeCf * US_GALLONS_PER_CUBIC_FOOT;
}

export function cubicFeetToCubicYards(volumeCf: number): number {
  requireFiniteNonNegative(volumeCf, 'Volume');
  return volumeCf / CUBIC_FEET_PER_CUBIC_YARD;
}

export function rectangularVolumeCf(lengthFt: number, widthFt: number, depthFt: number): number {
  for (const [name, value] of Object.entries({ lengthFt, widthFt, depthFt })) requireFiniteNonNegative(value, name);
  return lengthFt * widthFt * depthFt;
}

export function rectangularWettedAreaSqFt(lengthFt: number, widthFt: number, depthFt: number): number {
  for (const [name, value] of Object.entries({ lengthFt, widthFt, depthFt })) requireFiniteNonNegative(value, name);
  return lengthFt * widthFt + 2 * depthFt * (lengthFt + widthFt);
}

export function looseVolumeFromBank(bankVolume: number, swellFraction: number): number {
  requireFiniteNonNegative(bankVolume, 'Bank volume');
  requireFiniteNonNegative(swellFraction, 'Swell fraction');
  return bankVolume * (1 + swellFraction);
}

export function orderedQuantity(netQuantity: number, wasteFraction: number): number {
  requireFiniteNonNegative(netQuantity, 'Net quantity');
  requireFiniteNonNegative(wasteFraction, 'Waste fraction');
  return netQuantity * (1 + wasteFraction);
}
