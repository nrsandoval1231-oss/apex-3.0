import { describe, expect, it } from "vitest";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import {
  addStepSet,
  setPoolLength,
  setPoolWidth,
  setSpaMode,
  setStations,
  starterJob,
} from "./job-edit";
import { analyzeJob, QUANTITY_LABELS, saveReadiness } from "./live";

/** 20 x 10 ft, flat 4 ft deep, no spa, steps or bench: hand values below. */
function fixture() {
  let job = setSpaMode(starterJob("Fixture"), "none");
  job = { ...job, pool: { ...job.pool, steps: [], seats: [] } };
  job = setPoolLength(setPoolWidth(job, 10), 20);
  return setStations(job, [
    { stationFt: 0, depthFt: 4 },
    { stationFt: 20, depthFt: 4 },
  ]);
}

describe("20 x 10 x 4 ft fixture, hand values", () => {
  const live = analyzeJob(fixture());

  it("water volume 20 x 10 x 4 = 800 cf = 5,984.416 gal", () => {
    if (live.status !== "ok") throw new Error(live.message);
    expect(live.summary.waterCf.value).toBe(800);
    // 800 cf x 7.48052 gal/cf
    expect(live.summary.waterGal.value).toBeCloseTo(5984.416, 3);
  });

  it("wetted area 20 x 10 floor + 2 x (20 x 4) sides + 2 x (10 x 4) ends = 440 sf", () => {
    if (live.status !== "ok") throw new Error(live.message);
    expect(live.summary.wettedSf.value).toBe(440);
    expect(live.summary.planSf.value).toBe(200);
    expect(live.summary.averageDepthFt.value).toBe(4);
  });

  it("is blocked, in plain language: no entry steps, and a pool too small for 36 gpm", () => {
    if (live.status !== "ok") throw new Error(live.message);
    expect(live.payload).toBeNull();
    const text = live.blockers.map((b) => `${b.title}: ${b.detail}`).join("\n");
    expect(text).toMatch(/means of entry and exit/i);
    expect(text).toMatch(/engineering review required/i);
    expect(text).toMatch(/16\.6 gpm/); // 5984.416 / 360
  });

  it("adding entry steps clears the amendment blocker and leaves the turnover one", () => {
    const withSteps = analyzeJob(addStepSet(fixture()));
    if (withSteps.status !== "ok") throw new Error(withSteps.message);
    expect(withSteps.blockers.map((b) => b.area)).toEqual(["hydraulics"]);
  });
});

describe("starting template", () => {
  const live = analyzeJob(starterJob("Template"));

  it("has no blockers and exports the v7 quantities", () => {
    if (live.status !== "ok") throw new Error(live.message);
    expect(live.blockers).toEqual([]);
    expect(live.payload?.quantityModelVersion).toBe(QUANTITY_MODEL_VERSION);
    expect(live.payload!.quantities.length).toBe(17);
    for (const q of live.payload!.quantities)
      expect(QUANTITY_LABELS[q.code]).toBeTruthy();
  });

  it("every exported quantity has a calculation ledger entry to show its formula", () => {
    if (live.status !== "ok") throw new Error(live.message);
    for (const q of live.payload!.quantities) {
      const entry = live.payload!.calcLedger.find((c) => c.id === q.calcId);
      expect(entry, q.code).toBeDefined();
      expect(entry!.formula.length).toBeGreaterThan(0);
      expect(entry!.inputs.length).toBeGreaterThan(0);
    }
  });

  it("is saveable", () => {
    const ready = saveReadiness(starterJob("Template"));
    expect(ready.ok).toBe(true);
  });
});

describe("a model the engine cannot calculate", () => {
  it("is reported as an error, not thrown", () => {
    const broken = {
      ...starterJob("x"),
      excavation: { ...starterJob("x").excavation, truckCapacityLcy: 0 },
    };
    const live = analyzeJob(broken);
    expect(live.status).toBe("error");
    if (live.status === "error")
      expect(live.message).toMatch(/truck capacity/i);
    expect(saveReadiness(broken).ok).toBe(false);
  });

  it("a free-standing spa is refused with its reason, and cannot be saved", () => {
    const base = starterJob("x");
    const detached = {
      ...base,
      spa: {
        ...base.spa!,
        attachedToPool: false,
        position: { xFt: 40, yFt: 2 },
      },
    };
    const live = analyzeJob(detached);
    expect(live.status).toBe("error");
    if (live.status === "error") expect(live.message).toMatch(/free-standing/i);
    expect(saveReadiness(detached).ok).toBe(false);
  });
});
