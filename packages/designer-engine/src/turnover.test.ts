/**
 * Turnover check at the pump setting (B4).
 *
 * Hand rules used throughout:
 *   6 h maximum flow  = V / 360 gpm            (V in gallons)
 *   design flow       = MAX(V / (design hours x 60), 36 gpm)
 * A variable-speed pump is set, not replaced: when the lowest published speed that
 * makes the design flow overshoots the 6 h maximum, the required setting is the
 * speed that delivers the target flow, interpolated linearly between the two
 * published speeds that bracket it.
 */
import { describe, expect, it } from "vitest";
import { exportDesignerQuantityPayload } from "./approvedTakeoff.ts";
import { runTakeoff } from "./index.ts";
import { STANDARD_MODEL } from "./standardModel.ts";
import type { Job } from "./types.ts";

const noGas: Job = {
  ...STANDARD_MODEL,
  equipment: STANDARD_MODEL.equipment
    ? { ...STANDARD_MODEL.equipment, gas: undefined }
    : undefined,
};
/** A rectangular pool, thirds of the length each for shallow, slope, deep. */
function pool(lengthFt: number, widthFt: number, spa = false): Job {
  return {
    ...noGas,
    spa: spa ? noGas.spa : undefined,
    pool: {
      ...noGas.pool,
      lengthFt,
      widthFt,
      profile: {
        shallowRun: lengthFt / 3,
        transitionRun: lengthFt / 3,
        deepRun: lengthFt / 3,
        shallowDepth: 3.5,
        deepDepth: 6,
      },
    },
    deck: noGas.deck
      ? {
          ...noGas.deck,
          outline: {
            xFt: -4,
            yFt: -4,
            widthFt: lengthFt + 16,
            heightFt: widthFt + 8,
          },
        }
      : undefined,
  };
}

describe("a variable-speed pump over the 6 h maximum is a setting, not a failure", () => {
  const t = runTakeoff(pool(30, 15));
  const h = t.hydraulics!;

  it("15 x 30 pool holds 15,289 gal: 6 h maximum = 15289 / 360 = 42.47 gpm", () => {
    expect(Math.abs(t.geometry.totalVolumeGal.value - 15289)).toBeLessThan(1);
    expect(Math.abs(h.flow.maxFlow.value - 42.47)).toBeLessThan(0.01);
  });

  it("the lowest published speed that makes 36 gpm overshoots the maximum", () => {
    expect(h.selectedSpeed!.rpm).toBe(1725);
    expect(h.systemFlowGpm).toBeGreaterThan(h.flow.maxFlow.value);
  });

  it("the turnover check passes and states the setting as an interpolated rpm", () => {
    expect(h.operatingChecks.map((c) => c.status)).toEqual(["pass"]);
    expect(h.recommendedRpm).not.toBeNull();
    expect(h.operatingChecks[0]!.note).toContain(`${h.recommendedRpm} rpm`);
    expect(h.operatingChecks[0]!.note).toMatch(/interpolated/i);
    expect(t.hasCodeFailure).toBe(false);
  });

  it("the recommended rpm is the linear interpolation to the target flow", () => {
    const hi = h.selectedSpeed!;
    const lo = h.speedOptions
      .filter((o) => o.operatingPoint && o.rpm < hi.rpm)
      .sort((a, b) => b.rpm - a.rpm)[0]!;
    const qLo = lo.operatingPoint!.gpm;
    const qHi = hi.operatingPoint!.gpm;
    // target = MIN(6 h maximum, MAX(design flow, flow at the next speed down))
    const target = Math.min(42.4694, Math.max(36, qLo));
    const expected = Math.round(
      lo.rpm + ((hi.rpm - lo.rpm) * (target - qLo)) / (qHi - qLo),
    );
    expect(h.recommendedRpm).toBe(expected);
    expect(h.recommendedRpm!).toBeGreaterThan(lo.rpm);
    expect(h.recommendedRpm!).toBeLessThan(hi.rpm);
  });

  it("the quantities export (no blocking failure)", () => {
    expect(() => exportDesignerQuantityPayload(t)).not.toThrow();
  });
});

describe("a pool whose 36 gpm minimum exceeds the 6 h maximum fails closed", () => {
  // 12 x 24: V = 9,532 gal; 6 h maximum = 9532 / 360 = 26.48 gpm < 36 gpm.
  const t = runTakeoff(pool(24, 12));
  const h = t.hydraulics!;

  it("never recommends a setting below the 36 gpm minimum", () => {
    expect(Math.abs(h.flow.maxFlow.value - 26.48)).toBeLessThan(0.01);
    expect(h.flow.designFlow.value).toBe(36);
    expect(h.recommendedRpm).toBeNull();
  });

  it("blocks with one explicit, non-contradictory engineering-review message", () => {
    expect(h.operatingChecks.map((c) => c.status)).toEqual(["fail"]);
    const note = h.operatingChecks[0]!.note;
    expect(note).toMatch(/engineering review required/i);
    expect(note).toMatch(/rule source unverified/i);
    expect(note).toMatch(/26\.5 gpm/);
    expect(note).not.toMatch(/oversized/i);
    expect(t.hasCodeFailure).toBe(true);
    expect(t.codeFailureAreas).toContain("hydraulics");
    expect(() => exportDesignerQuantityPayload(t)).toThrow(/blocking/i);
  });
});

describe("a single entered pump curve is held to the design flow", () => {
  // 15 x 30 pool, design flow 36 gpm. The 1725 rpm curve alone, on this plumbing,
  // settles at 35.4 gpm: under the flow the system is sized for.
  const base = pool(30, 15);
  const curve = base.hydraulics!.pumpModel!.curves!.find(
    (c) => Number.parseInt(c.speed, 10) === 1725,
  )!;
  const job: Job = {
    ...base,
    hydraulics: { ...base.hydraulics!, pumpModel: undefined, pumpCurve: curve },
  };
  const t = runTakeoff(job);
  const h = t.hydraulics!;

  it("settles below the 36 gpm design flow", () => {
    expect(h.flow.designFlow.value).toBe(36);
    expect(h.systemFlowGpm).toBeLessThan(36 - 0.25);
  });

  it("fails, naming both flows, and blocks the export", () => {
    const check = h.operatingChecks.find(
      (c) => c.standard === "Delivered flow against the design flow",
    );
    expect(check?.status).toBe("fail");
    expect(check?.note).toMatch(/below the 36\.0 gpm design flow/);
    expect(t.hasCodeFailure).toBe(true);
    expect(() => exportDesignerQuantityPayload(t)).toThrow(
      /design flow the system is sized for/,
    );
  });
});

describe("a refused export says what failed", () => {
  it("the error carries the blocking reasons, not only that something did", () => {
    const t = runTakeoff(pool(24, 12));
    expect(() => exportDesignerQuantityPayload(t)).toThrow(
      /Engineering review required/,
    );
  });
});
