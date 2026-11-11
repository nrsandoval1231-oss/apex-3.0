import { cubicFeetToGallons, slopedFloorLengthFt, trapezoidalSectionAreaSqFt, US_GALLONS_PER_CUBIC_FOOT } from './geometry.js';

/** A rectangular internal water boundary; depths run longitudinally across the full width. */
export interface PrecisionPlan {
  schemaVersion: 1;
  unit: 'ft' | 'm';
  length: number;
  width: number;
  profile: { length: number; startDepth: number; endDepth: number }[];
}

export interface PrecisionTakeoffLine {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  formula: string;
  inputs: Record<string, unknown>;
  assumptions: string[];
  sourceRevision: string;
  classification: 'calculated';
  validationStatus: 'geometry-validated';
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || Object.keys(value).some(key => !keys.includes(key))
    || keys.some(key => !Object.prototype.hasOwnProperty.call(value, key))) {
    throw new RangeError('Provide a complete canonical precision plan without unsupported fields.');
  }
  return value as Record<string, unknown>;
}

function dimension(value: unknown, name: string, positive: boolean, factor: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (positive && value === 0) || value * factor > 10000) {
    throw new RangeError(`${name} must be finite, ${positive ? 'positive' : 'non-negative'} and at most 10,000 ft.`);
  }
  return value;
}

/** Validation checks geometry only, never the engineering or source-document accuracy. */
export function validatePrecisionPlan(value: unknown): PrecisionPlan {
  const input = record(value, ['schemaVersion', 'unit', 'length', 'width', 'profile']);
  if (input.schemaVersion !== 1 || (input.unit !== 'ft' && input.unit !== 'm')) throw new RangeError('Unsupported geometry schema or unit.');
  const factor = input.unit === 'ft' ? 1 : 1 / 0.3048;
  const length = dimension(input.length, 'Length', true, factor);
  const width = dimension(input.width, 'Width', true, factor);
  if (!Array.isArray(input.profile) || input.profile.length < 1 || input.profile.length > 256) throw new RangeError('Provide 1–256 depth segments.');
  const profile = input.profile.map(value => {
    const segment = record(value, ['length', 'startDepth', 'endDepth']);
    return {
      length: dimension(segment.length, 'Segment length', true, factor),
      startDepth: dimension(segment.startDepth, 'Start depth', false, factor),
      endDepth: dimension(segment.endDepth, 'End depth', false, factor),
    };
  });
  // Floating point tolerance is relative to the input length, not a physical construction tolerance.
  const tolerance = Math.max(1, length) * 1e-10;
  if (Math.abs(profile.reduce((sum, segment) => sum + segment.length, 0) - length) > tolerance) throw new RangeError('Depth profile lengths must equal the pool length.');
  for (let i = 1; i < profile.length; i++) {
    if (Math.abs(profile[i].startDepth - profile[i - 1].endDepth) > Math.max(1, profile[i].startDepth, profile[i - 1].endDepth) * 1e-10) {
      throw new RangeError('Depth profile must be continuous; steps require a separately supported feature.');
    }
  }
  return { schemaVersion: 1, unit: input.unit, length, width, profile };
}

/** Reproducible geometric quantities only. No default reinforcement, shell or excavation specifications. */
export function calculatePrecisionTakeoff(input: PrecisionPlan, sourceRevision: string): { lines: PrecisionTakeoffLine[]; missingInputs: string[] } {
  const plan = validatePrecisionPlan(input);
  if (typeof sourceRevision !== 'string' || !sourceRevision.trim() || sourceRevision.length > 200) throw new RangeError('A source revision is required.');
  const factor = plan.unit === 'ft' ? 1 : 1 / 0.3048;
  const length = plan.length * factor;
  const width = plan.width * factor;
  const segments = plan.profile.map(segment => ({ lengthFt: segment.length * factor, startDepthFt: segment.startDepth * factor, endDepthFt: segment.endDepth * factor }));
  const crossSection = trapezoidalSectionAreaSqFt(segments);
  const floor = width * slopedFloorLengthFt(segments);
  const walls = 2 * crossSection + width * (segments[0].startDepthFt + segments[segments.length - 1].endDepthFt);
  const volume = width * crossSection;
  const assumptions = [
    'Rectangular internal water boundary with vertical walls and full-width longitudinal depth segments.',
    'Straight linear depth slopes; no spa, tanning ledge, steps, benches, wall penetrations or displacement modeled.',
    'Geometry validation does not verify source measurements or establish engineering approval.',
    'No quantity rounding; US gallons use the documented conversion factor 7.48052 gal/ft³.',
  ];
  const line = (id: string, description: string, quantity: number, unit: string, formula: string): PrecisionTakeoffLine => ({
    id, description, quantity, unit, formula,
    inputs: {
      plan: { ...plan, profile: plan.profile.map(segment => ({ ...segment })) },
      linearFeetPerInputUnit: factor, metresPerInternationalFoot: 0.3048,
      usGallonsPerCubicFoot: US_GALLONS_PER_CUBIC_FOOT,
      calculationVersion: 'rectangular-longitudinal-v1',
    },
    assumptions: [...assumptions], sourceRevision, classification: 'calculated', validationStatus: 'geometry-validated',
  });
  return {
    lines: [
      line('plan-area', 'Pool plan area', length * width, 'ft²', 'length_ft × width_ft'),
      line('perimeter', 'Pool waterline perimeter', 2 * (length + width), 'ft', '2 × (length_ft + width_ft)'),
      line('water-volume', 'Geometric water volume', volume, 'ft³', 'width_ft × Σ(segment_length_ft × (start_depth_ft + end_depth_ft) / 2)'),
      line('water-gallons', 'Geometric water volume in US gallons', cubicFeetToGallons(volume), 'US gal', 'water_volume_ft³ × 7.48052 US gal/ft³'),
      line('floor-area', 'Sloped interior floor area', floor, 'ft²', 'width_ft × Σ(hypot(segment_length_ft, end_depth_ft − start_depth_ft))'),
      line('wall-area', 'Interior wall area', walls, 'ft²', '2 × Σ(segment_length_ft × (start_depth_ft + end_depth_ft) / 2) + width_ft × (first_depth_ft + last_depth_ft)'),
      line('interior-area', 'Total interior surface area', floor + walls, 'ft²', 'sloped_floor_area_ft² + interior_wall_area_ft²'),
    ],
    missingInputs: [
      'Excavation offsets, elevations, soil swell and haul-off specifications are not supplied.',
      'Shell thickness, reinforcement schedule, laps, cover and engineering approval are not supplied.',
      'Spa, tanning ledge, steps and bench feature geometry are not supported in schema v1.',
      'Coping, tile, decking assemblies, waste rules and supplier packaging are not supplied.',
      'Plumbing and electrical routes, fittings, equipment, labor and consumable specifications are not supplied.',
    ],
  };
}
