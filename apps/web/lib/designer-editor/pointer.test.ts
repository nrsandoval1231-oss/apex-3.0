import { describe, expect, it } from "vitest";
import { renderPlanView } from "../../../../packages/designer-engine/src/planView";
import { renderSectionView } from "../../../../packages/designer-engine/src/sectionView";
import { depthStations } from "../../../../packages/designer-engine/src/profile";
import { setSpaMode, starterJob } from "./job-edit";
import {
  applyPlanDrag,
  applySectionDrag,
  grabOffset,
  nudgeObject,
  nudgePoolWall,
  nudgeStation,
  pointerToFeet,
  readPlanTarget,
  readSectionTarget,
  selectableObjects,
  type PlanTarget,
} from "./pointer";

const job = starterJob("t");
const stepTarget: PlanTarget = { type: "move", kind: "step", id: "S1" };
const at = (xFt: number, yFt: number) => ({ xFt, yFt });
const grab0 = { alongFt: 0, xFt: 0, yFt: 0 };

describe("pointer to feet", () => {
  it("maps a client point on the plan back to the plan feet it was drawn at", () => {
    const view = renderPlanView(job, 1040, { interactive: true });
    // Draw the sheet at half size at client offset (100, 50): the point at plan
    // feet (6, 3) is at sheet px (originX + 6 x ppf, originY + 3 x ppf).
    const rect = {
      left: 100,
      top: 50,
      width: view.widthPx / 2,
      height: view.heightPx / 2,
    };
    const sheetX = view.originXPx + 6 * view.pxPerFt;
    const sheetY = view.originYPx + 3 * view.pxPerFt;
    const point = pointerToFeet(
      { x: rect.left + sheetX / 2, y: rect.top + sheetY / 2 },
      rect,
      view,
    );
    expect(point.xFt).toBeCloseTo(6, 6);
    expect(point.yFt).toBeCloseTo(3, 6);
  });

  it("the section frame has the same contract", () => {
    const view = renderSectionView(job, 1040, {
      interactive: true,
      stationHandles: true,
    });
    const rect = {
      left: 0,
      top: 0,
      width: view.widthPx,
      height: view.heightPx,
    };
    const point = pointerToFeet(
      {
        x: view.originXPx + 10 * view.pxPerFt,
        y: view.originYPx + 3.5 * view.pxPerFt,
      },
      rect,
      view,
    );
    expect(point.xFt).toBeCloseTo(10, 6);
    expect(point.yFt).toBeCloseTo(3.5, 6);
  });
});

describe("what the drawing marks as grabbable", () => {
  it("reads the engine's data attributes", () => {
    expect(readPlanTarget({ moveKind: "step", moveId: "S1" })).toEqual(
      stepTarget,
    );
    expect(readPlanTarget({ resizeKind: "pool", resizeWall: "deep" })).toEqual({
      type: "resize",
      wall: "deep",
    });
    expect(readPlanTarget({ moveKind: "oven", moveId: "x" })).toBeNull();
    expect(
      readPlanTarget({ resizeKind: "pool", resizeWall: "roof" }),
    ).toBeNull();
    expect(readSectionTarget({ secStationDepth: "2" })).toEqual({
      type: "depth",
      index: 2,
    });
    expect(readSectionTarget({ secStationPosition: "1" })).toEqual({
      type: "position",
      index: 1,
    });
    expect(readSectionTarget({ secStationDepth: "x" })).toBeNull();
  });

  it("the interactive plan really carries those attributes for every object", () => {
    const svg = renderPlanView(job, 1040, { interactive: true }).svg;
    expect(svg).toContain('data-move-kind="step" data-move-id="S1"');
    expect(svg).toContain('data-move-kind="seat" data-move-id="B1"');
    expect(svg).toContain('data-move-kind="spa"');
    for (const wall of ["shallow", "deep", "top", "bottom"])
      expect(svg).toContain(`data-resize-wall="${wall}"`);
    const section = renderSectionView(job, 1040, {
      interactive: true,
      stationHandles: true,
    }).svg;
    expect(section).toContain('data-sec-station-depth="0"');
    expect(section).toContain('data-sec-station-position="1"');
    expect(section).not.toContain('data-sec-station-position="0"');
  });
});

describe("dragging in the plan", () => {
  it("a step set on the shallow wall slides along it: grab 3 ft in, pointer to y = 10 puts the near edge at 7 ft", () => {
    // Steps are 72 in = 6 ft wide, centred by default: along = (15 - 6) / 2 = 4.5.
    // Grabbed at y = 7.5, that is 3 ft in from the near edge.
    const grab = grabOffset(job, stepTarget, at(0.5, 7.5));
    expect(grab.alongFt).toBeCloseTo(3, 9);
    const moved = applyPlanDrag(job, stepTarget, at(0.5, 10), grab);
    expect(moved.pool.steps[0]!.placement).toEqual({
      wall: "shallow",
      alongFt: 7,
    });
  });

  it("is held inside the wall: the near edge cannot pass 15 - 6 = 9 ft", () => {
    const moved = applyPlanDrag(job, stepTarget, at(0.5, 14.9), {
      ...grab0,
      alongFt: 3,
    });
    expect(moved.pool.steps[0]!.placement!.alongFt).toBe(9);
  });

  it("carries the steps around a corner onto the bottom wall, centred on the pointer", () => {
    // Pointer at (10, 14.5) is 0.5 ft from the bottom wall and 10 ft from the
    // shallow wall; 0.5 + 2.5 < 10 so the wall switches. Centred: 10 - 6/2 = 7.
    const moved = applyPlanDrag(job, stepTarget, at(10, 14.5), grab0);
    expect(moved.pool.steps[0]!.placement).toEqual({
      wall: "bottom",
      alongFt: 7,
    });
  });

  it("drag never changes a quantity-bearing size, only the placement", () => {
    const moved = applyPlanDrag(job, stepTarget, at(0.5, 10), grab0);
    expect({ ...moved.pool.steps[0], placement: undefined }).toEqual({
      ...job.pool.steps[0],
      placement: undefined,
    });
  });

  it("the deep wall drags the length: pointer at x = 40.2 gives 40 ft (half-foot snap)", () => {
    const moved = applyPlanDrag(
      job,
      { type: "resize", wall: "deep" },
      at(40.2, 7),
      grab0,
    );
    expect(moved.pool.lengthFt).toBe(40);
    // The depth stations follow, so the job still calculates.
    const stations = depthStations(moved.pool.profile);
    expect(stations.at(-1)!.stationFt).toBe(40);
  });

  it("the shallow wall dragged left to x = -10.3 gives 30 + 10.3 = 40.3 -> 40.5 ft", () => {
    const moved = applyPlanDrag(
      job,
      { type: "resize", wall: "shallow" },
      at(-10.3, 7),
      grab0,
    );
    expect(moved.pool.lengthFt).toBe(40.5);
  });

  it("the bottom wall drags the width, clamped to the engine limits (8 to 40 ft)", () => {
    const wall = { type: "resize" as const, wall: "bottom" as const };
    expect(applyPlanDrag(job, wall, at(5, 20.2), grab0).pool.widthFt).toBe(20);
    expect(applyPlanDrag(job, wall, at(5, 2), grab0).pool.widthFt).toBe(8);
    expect(applyPlanDrag(job, wall, at(5, 90), grab0).pool.widthFt).toBe(40);
  });

  it("an inset spa is free in the water and cannot leave it", () => {
    const inset = setSpaMode(job, "inset");
    const target: PlanTarget = { type: "move", kind: "spa", id: "spa" };
    const moved = applyPlanDrag(inset, target, at(100, 100), grab0);
    // 6 x 6 spa in a 30 x 15 pool: farthest corner is (24, 9).
    expect(moved.spa!.position).toEqual({ xFt: 24, yFt: 9 });
    const back = applyPlanDrag(inset, target, at(-50, -50), grab0);
    expect(back.spa!.position).toEqual({ xFt: 0, yFt: 0 });
  });

  it("an attached spa follows the wall it is on", () => {
    const target: PlanTarget = { type: "move", kind: "spa", id: "spa" };
    const grab = grabOffset(job, target, at(33, 7.5));
    // Default: deep wall, centred: (15 - 6) / 2 = 4.5 ft, so grab offset 3.
    expect(grab.alongFt).toBeCloseTo(3, 9);
    const moved = applyPlanDrag(job, target, at(33, 9), grab);
    expect(moved.spa!.placement).toEqual({ wall: "deep", alongFt: 6 });
  });
});

describe("keyboard equivalents", () => {
  it("arrow keys move a wall-placed object one half foot along its wall", () => {
    const down = nudgeObject(job, stepTarget as never, 0, 0.5);
    // Shallow wall: along runs with y. 4.5 + 0.5 = 5.
    expect(down.pool.steps[0]!.placement).toEqual({
      wall: "shallow",
      alongFt: 5,
    });
    const sideways = nudgeObject(job, stepTarget as never, 0.5, 0);
    expect(sideways.pool.steps[0]!.placement!.alongFt).toBe(4.5);
  });

  it("holds an object at the end of the wall", () => {
    let moved = job;
    for (let i = 0; i < 30; i += 1)
      moved = nudgeObject(moved, stepTarget as never, 0, 0.5);
    expect(moved.pool.steps[0]!.placement!.alongFt).toBe(9);
  });

  it("moves an inset spa by half feet and keeps it in the water", () => {
    const inset = setSpaMode(job, "inset");
    const target = { type: "move", kind: "spa", id: "spa" } as const;
    const right = nudgeObject(inset, target, 0.5, 0);
    expect(right.spa!.position).toEqual({ xFt: 0.5, yFt: 0 });
    const left = nudgeObject(inset, target, -0.5, 0);
    expect(left.spa!.position).toEqual({ xFt: 0, yFt: 0 });
  });

  it("grows and shrinks a wall by an amount, within limits", () => {
    expect(nudgePoolWall(job, "deep", 0.5).pool.lengthFt).toBe(30.5);
    expect(nudgePoolWall(job, "top", -0.5).pool.widthFt).toBe(14.5);
  });

  it("lists everything that can be selected", () => {
    expect(selectableObjects(job).map((o) => o.label)).toEqual([
      "Steps S1",
      "Bench B1",
      "Spa",
    ]);
  });
});

describe("dragging in the section", () => {
  it("a station's depth snaps to a quarter foot: 6.9 ft -> 7 ft", () => {
    const moved = applySectionDrag(
      job,
      { type: "depth", index: 2 },
      at(24, 6.9),
    );
    expect(depthStations(moved.pool.profile)[2]!.depthFt).toBe(7);
    expect(moved.pool.profile.deepDepth).toBe(7);
  });

  it("a station's position snaps to a half foot: 11.2 -> 11, and never crosses a neighbour", () => {
    const moved = applySectionDrag(
      job,
      { type: "position", index: 1 },
      at(11.2, 3.5),
    );
    expect(depthStations(moved.pool.profile)[1]!.stationFt).toBe(11);
    const far = applySectionDrag(
      job,
      { type: "position", index: 1 },
      at(29, 3.5),
    );
    // The next station is at 24 ft, so the limit is 24 - 0.5.
    expect(depthStations(far.pool.profile)[1]!.stationFt).toBe(23.5);
  });

  it("the end walls cannot be moved", () => {
    expect(
      applySectionDrag(job, { type: "position", index: 0 }, at(5, 3)),
    ).toBe(job);
  });

  it("arrow keys change depth by a quarter foot and position by a half foot", () => {
    const deeper = nudgeStation(job, { type: "depth", index: 2 }, 1);
    expect(depthStations(deeper.pool.profile)[2]!.depthFt).toBe(6.25);
    const shifted = nudgeStation(job, { type: "position", index: 1 }, -1);
    expect(depthStations(shifted.pool.profile)[1]!.stationFt).toBe(9.5);
  });
});
