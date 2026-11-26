import { describe, expect, it } from "vitest";
import { depthStations } from "../../../../packages/designer-engine/src/profile";
import {
  parseJob,
  serializeJob,
} from "../../../../packages/designer-engine/src/jobFile";
import {
  addSeat,
  addStation,
  addStepSet,
  deckBorderFt,
  patchSpa,
  patchStation,
  removeSeat,
  removeStation,
  removeStepSet,
  setDeckBorder,
  setPoolLength,
  setPoolWidth,
  setSpaMode,
  setStations,
  spaMode,
  starterJob,
  TEMPLATE_NOTICE,
  toStations,
} from "./job-edit";

describe("starting template", () => {
  const job = starterJob("Pool for the Example family");

  it("is the engine standard model, named for the job, with no gas placeholder", () => {
    expect(job.name).toBe("Pool for the Example family");
    expect(job.pool.lengthFt).toBe(30);
    expect(job.pool.widthFt).toBe(15);
    expect(job.equipment?.gas).toBeUndefined();
    expect(job.hydraulics?.runs.length).toBeGreaterThan(0);
    expect(TEMPLATE_NOTICE).toMatch(/placeholder plumbing runs/);
    expect(TEMPLATE_NOTICE).toMatch(/No gas line or heater is modelled/);
  });

  it("converts the legacy profile to the same four stations", () => {
    expect(depthStations(job.pool.profile)).toEqual([
      { stationFt: 0, depthFt: 3.5 },
      { stationFt: 10, depthFt: 3.5 },
      { stationFt: 24, depthFt: 6 },
      { stationFt: 30, depthFt: 6 },
    ]);
  });

  it("saves and reloads as the same job with no warnings", () => {
    const parsed = parseJob(serializeJob(job));
    expect(parsed.ok && parsed.warnings.length).toBe(0);
    if (parsed.ok) expect(parsed.job).toEqual(job);
  });
});

describe("plan dimensions", () => {
  const job = starterJob("t");

  it("lengthening 30 -> 40 ft scales the interior stations by 40/30", () => {
    // 10 x 40/30 = 13.3333 and 24 x 40/30 = 32; the ends stay at 0 and 40.
    const longer = setPoolLength(job, 40);
    const stations = depthStations(longer.pool.profile);
    expect(stations.map((s) => s.stationFt)).toEqual([0, 13.333333, 32, 40]);
    expect(stations.map((s) => s.depthFt)).toEqual([3.5, 3.5, 6, 6]);
    expect(longer.pool.lengthFt).toBe(40);
  });

  it("keeps the legacy run fields consistent with the stations", () => {
    const p = setPoolLength(job, 40).pool.profile;
    // shallow flat ends at 13.3333, deep flat starts at 32, pool ends at 40.
    expect(p.shallowRun).toBeCloseTo(13.333333, 5);
    expect(p.transitionRun).toBeCloseTo(32 - 13.333333, 5);
    expect(p.deepRun).toBeCloseTo(8, 5);
    expect(p.shallowDepth).toBe(3.5);
    expect(p.deepDepth).toBe(6);
  });

  it("a uniform deck border follows the pool: 4 ft around 40 x 15 is 48 x 23", () => {
    const longer = setPoolLength(job, 40);
    expect(deckBorderFt(job)).not.toBeNull();
    const border = deckBorderFt(job)!;
    expect(longer.deck!.outline.widthFt).toBe(40 + 2 * border);
    expect(longer.deck!.outline.heightFt).toBe(15 + 2 * border);
    expect(setDeckBorder(job, 4).deck!.outline).toEqual({
      xFt: -4,
      yFt: -4,
      widthFt: 38,
      heightFt: 23,
    });
  });

  it("a custom deck outline is left alone", () => {
    const custom = {
      ...job,
      deck: {
        ...job.deck!,
        outline: { xFt: -2, yFt: -6, widthFt: 50, heightFt: 30 },
      },
    };
    expect(deckBorderFt(custom)).toBeNull();
    expect(setPoolWidth(custom, 20).deck!.outline).toEqual(custom.deck.outline);
  });
});

describe("depth stations", () => {
  const job = starterJob("t");

  it("edits one station and keeps depths consistent with the file format", () => {
    const edited = patchStation(job, 3, { depthFt: 7 });
    expect(edited.pool.profile.deepDepth).toBe(7);
    const parsed = parseJob(serializeJob(edited));
    expect(parsed.ok && parsed.warnings.length).toBe(0);
  });

  it("adds a station halfway along the widest gap at the depth the floor has there", () => {
    // Gaps are 10, 14 and 6 ft: the 14 ft slope from 10 to 24 ft is widest,
    // so the new station is at 17 ft and (3.5 + 6) / 2 = 4.75 ft deep.
    const stations = depthStations(addStation(job).pool.profile);
    expect(stations).toHaveLength(5);
    expect(stations[2]).toEqual({ stationFt: 17, depthFt: 4.75 });
  });

  it("never removes an end wall station", () => {
    expect(removeStation(job, 0)).toBe(job);
    expect(removeStation(job, 3)).toBe(job);
    expect(depthStations(removeStation(job, 1).pool.profile)).toHaveLength(3);
  });

  it("toStations leaves a station profile untouched", () => {
    const p = toStations(job.pool.profile);
    expect(toStations(p)).toBe(p);
  });
});

describe("steps, benches and spa", () => {
  const job = starterJob("t");

  it("adds and removes a step set with a unique id", () => {
    const added = addStepSet(job);
    expect(added.pool.steps.map((s) => s.id)).toEqual(["S1", "S2"]);
    expect(removeStepSet(added, "S1").pool.steps.map((s) => s.id)).toEqual([
      "S2",
    ]);
  });

  it("the first step set on a pool without one is the required entry", () => {
    const bare = { ...job, pool: { ...job.pool, steps: [] } };
    expect(addStepSet(bare).pool.steps[0]!.isRequiredEntryExit).toBe(true);
    expect(addStepSet(job).pool.steps[1]!.isRequiredEntryExit).toBe(false);
  });

  it("adds and removes a bench with a unique id", () => {
    const added = addSeat(job);
    expect(added.pool.seats.map((s) => s.id)).toEqual(["B1", "B2"]);
    expect(removeSeat(added, "B1").pool.seats.map((s) => s.id)).toEqual(["B2"]);
  });

  it("offers only attached and inset spas, never a free-standing one", () => {
    expect(spaMode(job)).toBe("attached");
    const inset = setSpaMode(job, "inset");
    expect(spaMode(inset)).toBe("inset");
    expect(inset.spa!.attachedToPool).toBe(true);
    expect(inset.spa!.position).toEqual({ xFt: 0, yFt: 0 });
    const back = setSpaMode(inset, "attached");
    expect(back.spa!.insetIntoPool).toBeUndefined();
    expect(back.spa!.position).toBeUndefined();
    expect(spaMode(setSpaMode(job, "none"))).toBe("none");
    expect(patchSpa(job, { depthFt: 3 }).spa!.depthFt).toBe(3);
  });

  it("setStations replaces the whole profile", () => {
    const flat = setStations(job, [
      { stationFt: 0, depthFt: 4 },
      { stationFt: 30, depthFt: 4 },
    ]);
    expect(flat.pool.profile.shallowRun).toBe(30);
    expect(flat.pool.profile.deepRun).toBe(0);
  });
});
