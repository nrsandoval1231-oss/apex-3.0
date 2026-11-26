/**
 * Excavation engine.
 *
 * Hand check for the standard model, worked independently:
 *   shell offset = 0.5 ft from the finished waterline/floor
 *   L_exc,shell = 30 + 1 = 31 ft, W_exc,shell = 15 + 1 = 16 ft
 *   k = freeboard 0.5 + shell 0.5 = 1.0 ft added to every water depth
 *   base cut profile: 0.5@4.5 | 10@4.5 | 14: 4.5->7 | 6@7 | 0.5@7
 *   A_sec = 2.25 + 45 + 80.5 + 42 + 3.5 = 173.25 sf
 *   base shell cut = 173.25 x 16 = 2772 cf
 *   bond-beam-only cut = [(32 x 17) - (31 x 16)] x 1 = 48 cf
 *   total cut = 2820 cf = 104.44 BCY
 */

import { describe, expect, it } from "vitest";
import { computeExcavation, ExcavationInputError } from "./excavation.ts";
import { computeGeometry } from "./geometry.ts";
import { runTakeoff } from "./index.ts";
import { STANDARD_MODEL } from "./standardModel.ts";
import type { Job } from "./types.ts";

const close = (actual: number, expected: number, tol = 0.01) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

const POOL_ONLY: Job = { ...STANDARD_MODEL, spa: undefined };
const geom = computeGeometry(POOL_ONLY);
const run = (job: Job = POOL_ONLY) => {
  const g = computeGeometry(job);
  return computeExcavation(job, g.segments);
};
const x = computeExcavation(POOL_ONLY, geom.segments);

describe("excavation envelope", () => {
  it("ordinary shell length = 30 + 2 x 0.5 = 31 ft", () =>
    close(x.excavationLength.value, 31));
  it("ordinary shell width = 15 + 2 x 0.5 = 16 ft", () =>
    close(x.excavationWidth.value, 16));
  it("max cut = 0.5 + 6 + 0.5 = 7 ft below grade", () =>
    close(x.maxCutDepth.value, 7));
  it("adds the attached spa cut beyond the pool excavation envelope", () => {
    const withSpa = run(STANDARD_MODEL);
    const withoutSpa = run();
    // Deep-end attachment: the pool over-dig already covers the shared-edge strip.
    // Full-depth spa cut = 6 x (6 + 2 x 0.5) x 4.5 = 189 cf.
    // Its bond-beam top band adds another 6 cf versus the pool-only envelope.
    close(withSpa.attachedSpaCutCf!.value, 189);
    close(withSpa.totalCutCf.value - withoutSpa.totalCutCf.value, 195);
  });
  it("total attached-spa cut = pool 2820 cf + spa/base-and-bond-beam 195 cf", () => {
    close(run(STANDARD_MODEL).totalCutCf.value, 3015);
  });

  it("the cut is deeper than the water everywhere — shell and over-dig are additive", () => {
    for (const s of x.cutSegments) {
      expect(s.d1).toBeGreaterThanOrEqual(
        STANDARD_MODEL.pool.profile.shallowDepth,
      );
    }
  });
});

describe("field overdig regions", () => {
  const fieldRuleJob = {
    ...POOL_ONLY,
    excavation: {
      ...POOL_ONLY.excavation,
      bondBeamFormOffsetFt: 1,
      bondBeamDepthFt: 1,
    },
  } as Job;
  const corrected = run(fieldRuleJob) as ReturnType<typeof run> & {
    readonly bondBeamOverdigCutCf: { readonly value: number };
    readonly bondBeamFormPerimeter: { readonly value: number };
  };

  it("uses the 6-inch shell thickness as the ordinary full-depth offset", () => {
    close(corrected.excavationLength.value, 31);
    close(corrected.excavationWidth.value, 16);
    close(corrected.maxCutDepth.value, 7);
  });

  it("applies the 12-inch offset only through the bond-beam zone", () => {
    // Outer bond-beam rectangle 32x17 minus ordinary shell rectangle 31x16,
    // through the 1 ft bond-beam depth: (544 - 496) x 1 = 48 cf.
    close(corrected.bondBeamOverdigCutCf.value, 48);
    close(corrected.totalCutCf.value, 2820);
  });

  it("measures forming on the outer 12-inch bond-beam form line", () => {
    close(corrected.bondBeamFormPerimeter.value, 98);
  });
});

describe("three volume states, never conflated", () => {
  // Lubbock is figured at 25% swell across the whole cut, so the standard model
  // carries one layer. The per-layer machinery is exercised further down.
  it("one layer covering the whole cut: 104.44 BCY -> 130.56 LCY at 25%", () => {
    expect(x.layers).toHaveLength(1);
    const l = x.layers[0]!;
    close(l.bankCy.value, 104.4444);
    close(l.looseCy.value, 130.5556);
    expect(l.bankCy.unit).toBe("BCY");
    expect(l.looseCy.unit).toBe("LCY");
  });

  it("the layer carries the provenance of its swell factor", () => {
    expect(x.layers[0]!.looseCy.source).toMatch(
      /builder's field figure for Lubbock/i,
    );
    // And is honest about the part that was not measured.
    expect(x.layers[0]!.looseCy.source).toMatch(
      /compaction yield 0.87 is assumed/i,
    );
  });

  it("layer cut volumes sum to the total cut — no gap, no double count", () => {
    const sum = x.layers.reduce((a, l) => a + l.cutCf.value, 0);
    close(sum, x.totalCutCf.value, 0.0001);
  });

  it("total = 104.44 BCY / 130.56 LCY", () => {
    close(x.totalBankCy.value, 104.4444);
    close(x.totalLooseCy.value, 130.5556);
  });

  it("still swells each layer on its own factor when a job is layered", () => {
    const layered = run({
      ...POOL_ONLY,
      excavation: {
        ...STANDARD_MODEL.excavation,
        soilLayers: [
          {
            name: "Loam",
            topDepthFt: 0,
            thicknessFt: 2,
            swellFactor: 0.15,
            compactionYield: 0.9,
          },
          {
            name: "Caprock",
            topDepthFt: 2,
            thicknessFt: 1,
            swellFactor: 0.3,
            compactionYield: 0.85,
          },
          {
            name: "Chalky",
            topDepthFt: 3,
            thicknessFt: Infinity,
            swellFactor: 0.185,
            compactionYield: 0.85,
          },
        ],
      },
    });
    expect(layered.layers).toHaveLength(3);
    // The bond-beam-only 48 cf sits entirely in the first layer.
    close(layered.totalLooseCy.value, 124.5311, 0.01);
    // The hole is the hole: layering never moves the bank volume.
    close(layered.totalBankCy.value, x.totalBankCy.value, 0.0001);
  });
});

describe("backfill balance and haul (neat cut)", () => {
  it("backfill balance is compacted, haul is loose, and they are separate lines", () => {
    expect(x.backfillCompactedCy.unit).toBe("CCY");
    expect(x.spoilHaulLooseCy.unit).toBe("LCY");
  });

  it("a neat cut returns no soil: void 0, so haul = every loose yard = 130.56 LCY", () => {
    // 104.4444 BCY x (1 + 0.25) = 130.5556 LCY; nothing is refilled.
    expect(x.backfillVoidCf.value).toBe(0);
    expect(x.backfillCompactedCy.value).toBe(0);
    close(x.backfillLooseCy.value, 0);
    close(x.spoilHaulLooseCy.value, 130.5556, 0.001);
  });

  it("truck count rounds up: ceil(130.5556 / 12 = 10.88) = 11 loads", () => {
    expect(x.truckCount.value).toBe(11);
  });

  it("an entered allowance is dug AND refilled: 270 cf on the pool-only model", () => {
    // Cut: 2820 + 270 = 3090 cf = 114.4444 BCY, x 1.25 = 143.0556 LCY loose.
    // Backfill: 270 / 27 = 10 CCY; at 0.87 yield 10 / 0.87 = 11.4943 BCY, x 1.25
    // = 14.3678 LCY refilled. Haul = 143.0556 - 14.3678 = 128.6878 LCY,
    // ceil(128.6878 / 12 = 10.72) = 11 loads.
    const withAllowance = run({
      ...POOL_ONLY,
      excavation: {
        ...STANDARD_MODEL.excavation,
        overExcavationAllowanceCf: 270,
      },
    });
    close(withAllowance.totalCutCf.value, 3090);
    close(withAllowance.totalBankCy.value, 114.4444, 0.001);
    close(withAllowance.totalLooseCy.value, 143.0556, 0.001);
    close(withAllowance.backfillVoidCf.value, 270);
    close(withAllowance.backfillCompactedCy.value, 10, 0.0001);
    close(withAllowance.backfillBankCy.value, 11.4943, 0.001);
    close(withAllowance.backfillLooseCy.value, 14.3678, 0.001);
    close(withAllowance.spoilHaulLooseCy.value, 128.6878, 0.002);
    expect(withAllowance.truckCount.value).toBe(11);
  });

  it("on the standard model (with spa) 270 cf gives cut 3285 cf and haul 137.72 LCY, 12 loads", () => {
    // 3285 / 27 = 121.6667 BCY x 1.25 = 152.0833 LCY; less 14.3678 = 137.7155.
    const r = run({
      ...STANDARD_MODEL,
      excavation: {
        ...STANDARD_MODEL.excavation,
        overExcavationAllowanceCf: 270,
      },
    });
    close(r.totalCutCf.value, 3285);
    close(r.totalLooseCy.value, 152.0833, 0.001);
    close(r.spoilHaulLooseCy.value, 137.7155, 0.002);
    expect(r.truckCount.value).toBe(12);
  });

  it("haul(allowance) = neat haul + A x (1.25 / 27) x (1 - 1 / 0.87): never below the neat cut by more than the compaction difference", () => {
    // Digging A extra adds A x 1.25 / 27 LCY; refilling it takes A x 1.25 / (27 x 0.87).
    // For A = 270 the net is 270 x 0.046296 x (1 - 1.149425) = -1.8680 LCY.
    const net = (allowance: number) =>
      run({
        ...POOL_ONLY,
        excavation: {
          ...STANDARD_MODEL.excavation,
          overExcavationAllowanceCf: allowance,
        },
      }).spoilHaulLooseCy.value - x.spoilHaulLooseCy.value;
    close(net(270), 270 * (1.25 / 27) * (1 - 1 / 0.87), 0.002);
    close(net(540), 540 * (1.25 / 27) * (1 - 1 / 0.87), 0.002);
    // Digging more never reports less than the extra compaction loss.
    expect(net(540)).toBeLessThan(0);
    expect(net(540)).toBeGreaterThan(-4);
  });

  it("the allowance is spread over layers pro rata and the hole is still the hole", () => {
    const layered = run({
      ...POOL_ONLY,
      excavation: {
        ...STANDARD_MODEL.excavation,
        overExcavationAllowanceCf: 270,
        soilLayers: [
          {
            name: "Loam",
            topDepthFt: 0,
            thicknessFt: 3,
            swellFactor: 0.15,
            compactionYield: 0.9,
          },
          {
            name: "Caliche",
            topDepthFt: 3,
            thicknessFt: Infinity,
            swellFactor: 0.3,
            compactionYield: 0.85,
          },
        ],
      },
    });
    close(
      layered.layers.reduce((sum, l) => sum + l.cutCf.value, 0),
      3090,
      0.001,
    );
    close(layered.totalBankCy.value, 3090 / 27, 0.0001);
  });

  it("haul never falls as the hole gets deeper: freeboard 0, 0.5, 1, 1.5 ft", () => {
    // Each extra 0.5 ft of freeboard adds 0.5 x (31 x 16) = 248 cf of shell-envelope
    // cut on the pool alone, plus the bond-beam band, so haul must rise.
    const hauls = [0, 0.5, 1, 1.5].map(
      (freeboardFt) =>
        run({
          ...STANDARD_MODEL,
          excavation: { ...STANDARD_MODEL.excavation, freeboardFt },
        }).spoilHaulLooseCy.value,
    );
    for (let i = 1; i < hauls.length; i += 1)
      expect(hauls[i]!).toBeGreaterThan(hauls[i - 1]!);
  });

  it("the freeboard air prism is (pool + spa water plan) x freeboard, and is not backfill", () => {
    // Pool only: 30 x 15 x 0.5 = 225 cf. With the 6 x 6 spa: (450 + 36) x 0.5 = 243 cf.
    close(x.freeboardAirCf.value, 225);
    close(run(STANDARD_MODEL).freeboardAirCf.value, 243);
    expect(run(STANDARD_MODEL).backfillVoidCf.value).toBe(0);
  });

  it("states the neat-cut assumption and that backfill blend is an assumption", () => {
    expect(x.notes.some((n) => /neat cut/i.test(n))).toBe(true);
    expect(x.notes.some((n) => /blended across layers/i.test(n))).toBe(true);
  });

  it("one cubic yard over a truckload is still another truck", () => {
    const tiny = run({
      ...POOL_ONLY,
      excavation: {
        ...STANDARD_MODEL.excavation,
        truckCapacityLcy: x.spoilHaulLooseCy.value / 2 - 0.001,
      },
    });
    expect(tiny.truckCount.value).toBe(3);
  });

  it("refuses inputs that used to produce nonsense: truck capacity 0, negative freeboard, negative allowance", () => {
    const withExcavation = (patch: object) => ({
      ...POOL_ONLY,
      excavation: { ...STANDARD_MODEL.excavation, ...patch },
    });
    expect(() => run(withExcavation({ truckCapacityLcy: 0 }))).toThrow(
      ExcavationInputError,
    );
    expect(() => run(withExcavation({ freeboardFt: -1 }))).toThrow(
      ExcavationInputError,
    );
    expect(() =>
      run(withExcavation({ overExcavationAllowanceCf: -5 })),
    ).toThrow(ExcavationInputError);
  });
});

describe("layered profile is required — no single soil type, no defaulted caliche", () => {
  it("rejects an empty soil profile", () => {
    expect(() =>
      run({
        ...POOL_ONLY,
        excavation: { ...STANDARD_MODEL.excavation, soilLayers: [] },
      }),
    ).toThrow(ExcavationInputError);
  });

  it("rejects a layer with no swell factor rather than defaulting one", () => {
    expect(() =>
      run({
        ...POOL_ONLY,
        excavation: {
          ...STANDARD_MODEL.excavation,
          soilLayers: [
            {
              name: "Caliche",
              topDepthFt: 0,
              thicknessFt: Infinity,
              swellFactor: Number.NaN,
              compactionYield: 0.85,
            },
          ],
        },
      }),
    ).toThrow(/swell/i);
  });

  it("rejects non-contiguous layers", () => {
    expect(() =>
      run({
        ...POOL_ONLY,
        excavation: {
          ...STANDARD_MODEL.excavation,
          soilLayers: [
            {
              name: "Loam",
              topDepthFt: 0,
              thicknessFt: 3,
              swellFactor: 0.25,
              compactionYield: 0.9,
            },
            {
              name: "Caliche",
              topDepthFt: 4,
              thicknessFt: Infinity,
              swellFactor: 0.45,
              compactionYield: 0.85,
            },
          ],
        },
      }),
    ).toThrow(/contiguous/i);
  });

  it("rejects a profile that does not reach the bottom of the cut", () => {
    expect(() =>
      run({
        ...POOL_ONLY,
        excavation: {
          ...STANDARD_MODEL.excavation,
          soilLayers: [
            {
              name: "Loam",
              topDepthFt: 0,
              thicknessFt: 3,
              swellFactor: 0.25,
              compactionYield: 0.9,
            },
            {
              name: "Caliche",
              topDepthFt: 3,
              thicknessFt: 2,
              swellFactor: 0.45,
              compactionYield: 0.85,
            },
          ],
        },
      }),
    ).toThrow(/cut goes to/i);
  });

  it("caliche depth moves the split without moving the total", () => {
    const base = [
      {
        name: "Loam",
        topDepthFt: 0,
        thicknessFt: 3,
        swellFactor: 0.15,
        compactionYield: 0.9,
      },
      {
        name: "Caprock",
        topDepthFt: 3,
        thicknessFt: Infinity,
        swellFactor: 0.3,
        compactionYield: 0.85,
      },
    ];
    const shallower = [
      {
        name: "Loam",
        topDepthFt: 0,
        thicknessFt: 1,
        swellFactor: 0.15,
        compactionYield: 0.9,
      },
      {
        name: "Caprock",
        topDepthFt: 1,
        thicknessFt: Infinity,
        swellFactor: 0.3,
        compactionYield: 0.85,
      },
    ];
    const deepCaliche = run({
      ...POOL_ONLY,
      excavation: { ...STANDARD_MODEL.excavation, soilLayers: base },
    });
    const shallowCaliche = run({
      ...POOL_ONLY,
      excavation: { ...STANDARD_MODEL.excavation, soilLayers: shallower },
    });
    close(
      shallowCaliche.totalBankCy.value,
      deepCaliche.totalBankCy.value,
      0.0001,
    );
    // Shallower caliche means more of the cut is in the higher-swell material.
    expect(shallowCaliche.totalLooseCy.value).toBeGreaterThan(
      deepCaliche.totalLooseCy.value,
    );
  });
});

describe("show your work", () => {
  it("every excavation output carries a formula, named inputs with units, and a unit", () => {
    const outputs = [
      x.excavationLength,
      x.excavationWidth,
      x.maxCutDepth,
      x.totalCutCf,
      x.totalBankCy,
      x.totalLooseCy,
      x.freeboardAirCf,
      x.backfillVoidCf,
      x.backfillCompactedCy,
      x.backfillBankCy,
      x.backfillLooseCy,
      x.spoilHaulLooseCy,
      x.truckCount,
      ...x.layers.flatMap((l) => [l.cutCf, l.bankCy, l.looseCy]),
    ];
    for (const c of outputs) {
      expect(c.formula.length, c.id).toBeGreaterThan(0);
      expect(c.unit.length, c.id).toBeGreaterThan(0);
      expect(c.inputs.length, c.id).toBeGreaterThan(0);
    }
  });

  it("volume states are labeled BCY / LCY / CCY everywhere they appear", () => {
    expect(x.totalBankCy.unit).toBe("BCY");
    expect(x.totalLooseCy.unit).toBe("LCY");
    expect(x.backfillCompactedCy.unit).toBe("CCY");
    expect(x.backfillBankCy.unit).toBe("BCY");
    expect(x.backfillLooseCy.unit).toBe("LCY");
  });
});

describe("the cut reconciles to what is built inside it (auditor decomposition, standard model)", () => {
  const t = runTakeoff(STANDARD_MODEL);
  const q =
    t.structure.outcome === "quantities" ? t.structure.quantities : null;

  it("cut 3015 cf = pool 2062.5 + spa 126 + air 243 + net gunite 557.66 + 25.84 residual", () => {
    // Pool gross water 2062.5 cf and spa 6 x 6 x 3.5 = 126 cf are in the cut.
    // Air between waterline and grade: (30 x 15 + 6 x 6) x 0.5 ft = 243 cf.
    // Net gunite (shell + cove + bond beam 54 + dam wall 4.5) = 557.66 cf.
    // 3015 - 2062.5 - 126 - 243 - 557.66 = 25.84 cf: the vertical-versus-perpendicular
    // shell thickness on the sloped floor, under 1 % of the cut, not soil to refill.
    expect(q).not.toBeNull();
    close(t.excavation.totalCutCf.value, 3015, 0.001);
    close(t.geometry.poolGrossVolumeCf.value, 2062.5, 0.001);
    close(t.geometry.spaVolumeCf!.value, 126, 0.001);
    close(t.excavation.freeboardAirCf.value, 243, 0.001);
    close(q!.bondBeamVolume.value, 54, 0.001);
    const residual = 3015 - 2062.5 - 126 - 243 - q!.gunite.net.value;
    close(residual, 25.84, 0.01);
    expect(Math.abs(residual) / 3015).toBeLessThan(0.01);
  });

  it("haul is every loose yard of the cut: 3015 / 27 x 1.25 = 139.58 LCY, 12 loads", () => {
    close(t.excavation.spoilHaulLooseCy.value, 139.5833, 0.001);
    expect(t.excavation.truckCount.value).toBe(12);
  });

  it("is never below the auditor's partial correction (air + bond beam removed): 133.57 LCY", () => {
    // 117.77 (old haul) + (243 + 54) / 27 / 0.87 x 1.25 = 133.57.
    expect(t.excavation.spoilHaulLooseCy.value).toBeGreaterThanOrEqual(133.57);
  });
});
