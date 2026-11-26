/**
 * Pointer and keyboard interaction with the drawings, as pure functions.
 *
 * The component only turns a DOM event into a point in plan feet (or section
 * feet) and calls one of these. Every rule about where an object may land (which
 * wall, how far along it, snapping, clamping) lives in the engine's own
 * primitives, which are called from here and nowhere else.
 */
import {
  clampAlong,
  resolveDrag,
  snapAlong,
  alongFromPoint,
} from "../../../../packages/designer-engine/src/placement";
import {
  clampWithin,
  snapWithMagnets,
} from "../../../../packages/designer-engine/src/grid";
import {
  resizePool,
  snapHalfFt,
  snapQuarterFt,
} from "../../../../packages/designer-engine/src/poolResize";
import { inverseContentPoint } from "../../../../packages/designer-engine/src/planRotation";
import { SPA_MOVE_ID } from "../../../../packages/designer-engine/src/planView";
import { depthStations } from "../../../../packages/designer-engine/src/profile";
import type {
  Job,
  Placement,
  PoolWall,
} from "../../../../packages/designer-engine/src/types";
import { patchStation } from "./job-edit";

/** What a drawing result says about its own coordinates. */
export interface DrawingFrame {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly pxPerFt: number;
  readonly originXPx: number;
  readonly originYPx: number;
  readonly quarterTurns: 0 | 1 | 2 | 3;
  readonly layoutWidthPx: number;
  readonly layoutHeightPx: number;
}

/**
 * A pointer position, in the drawing's own feet: (0, 0) is the pool's first
 * corner in the plan and the waterline at the first end wall in the section.
 */
export function pointerToFeet(
  client: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
  frame: DrawingFrame,
): { xFt: number; yFt: number } {
  const sheetX = ((client.x - rect.left) / rect.width) * frame.widthPx;
  const sheetY = ((client.y - rect.top) / rect.height) * frame.heightPx;
  const layout = inverseContentPoint(
    frame.quarterTurns,
    { x: sheetX, y: sheetY },
    { widthPx: frame.layoutWidthPx, heightPx: frame.layoutHeightPx },
  );
  return {
    xFt: (layout.x - frame.originXPx) / frame.pxPerFt,
    yFt: (layout.y - frame.originYPx) / frame.pxPerFt,
  };
}

// --- what can be grabbed in the plan ----------------------------------------

export type MoveKind = "step" | "seat" | "spa" | "accessory";
export type PlanTarget =
  | { readonly type: "move"; readonly kind: MoveKind; readonly id: string }
  | { readonly type: "resize"; readonly wall: PoolWall };

const MOVE_KINDS: readonly string[] = ["step", "seat", "spa", "accessory"];
const WALLS: readonly string[] = ["shallow", "deep", "top", "bottom"];

/** Read a drawing element's data attributes (the engine marks what can be grabbed). */
export function readPlanTarget(
  data: Readonly<Record<string, string | undefined>>,
): PlanTarget | null {
  const moveKind = data["moveKind"];
  const moveId = data["moveId"];
  if (moveKind && moveId && MOVE_KINDS.includes(moveKind))
    return { type: "move", kind: moveKind as MoveKind, id: moveId };
  if (data["resizeKind"] === "pool") {
    const wall = data["resizeWall"];
    if (wall && WALLS.includes(wall))
      return { type: "resize", wall: wall as PoolWall };
  }
  return null;
}

const ACCESSORY_SIZE_FT = 1;

interface Movable {
  readonly placement: Placement | undefined;
  readonly position: { xFt: number; yFt: number } | undefined;
  /** Extent along a wall, and how far it reaches from the wall. ft */
  readonly spanFt: number;
  readonly projectFt: number;
  readonly defaultPlacement: Placement;
  /** Placed freely, with no wall to follow. */
  readonly free: boolean;
}

function movable(
  job: Job,
  target: PlanTarget & { type: "move" },
): Movable | null {
  const { lengthFt: L, widthFt: W } = job.pool;
  if (target.kind === "step") {
    const step = job.pool.steps.find((s) => s.id === target.id);
    if (!step) return null;
    const spanFt = step.treadWidthIn / 12;
    return {
      placement: step.placement,
      position: step.position,
      spanFt,
      projectFt: (step.treadRunIn * step.treadCount) / 12,
      defaultPlacement: { wall: "shallow", alongFt: (W - spanFt) / 2 },
      free: step.position !== undefined,
    };
  }
  if (target.kind === "seat") {
    const seat = job.pool.seats.find((s) => s.id === target.id);
    if (!seat) return null;
    return {
      placement: seat.placement,
      position: seat.position,
      spanFt: seat.surfaceWidthIn / 12,
      projectFt: seat.surfaceDepthIn / 12,
      defaultPlacement: { wall: "bottom", alongFt: L * 0.62 },
      free: seat.position !== undefined,
    };
  }
  if (target.kind === "spa") {
    const spa = job.spa;
    if (!spa) return null;
    return {
      placement: spa.placement,
      position: spa.position,
      spanFt: spa.widthFt,
      projectFt: spa.lengthFt,
      defaultPlacement: { wall: "deep", alongFt: (W - spa.widthFt) / 2 },
      free: spa.insetIntoPool === true || spa.position !== undefined,
    };
  }
  const accessory = job.pool.accessories?.find((a) => a.id === target.id);
  if (!accessory) return null;
  return {
    placement: accessory.placement,
    position: accessory.position,
    spanFt: ACCESSORY_SIZE_FT,
    projectFt: ACCESSORY_SIZE_FT,
    defaultPlacement: { wall: "top", alongFt: 0 },
    free: true,
  };
}

function setMovable(
  job: Job,
  target: PlanTarget & { type: "move" },
  patch: { placement?: Placement; position?: { xFt: number; yFt: number } },
): Job {
  const apply = <T extends object>(item: T): T => {
    const next = { ...item } as Record<string, unknown>;
    if (patch.placement) {
      next["placement"] = patch.placement;
      delete next["position"];
    }
    if (patch.position) next["position"] = patch.position;
    return next as T;
  };
  if (target.kind === "step")
    return {
      ...job,
      pool: {
        ...job.pool,
        steps: job.pool.steps.map((s) => (s.id === target.id ? apply(s) : s)),
      },
    };
  if (target.kind === "seat")
    return {
      ...job,
      pool: {
        ...job.pool,
        seats: job.pool.seats.map((s) => (s.id === target.id ? apply(s) : s)),
      },
    };
  if (target.kind === "spa")
    return job.spa ? { ...job, spa: apply(job.spa) } : job;
  return {
    ...job,
    pool: {
      ...job.pool,
      accessories: job.pool.accessories?.map((a) =>
        a.id === target.id ? apply(a) : a,
      ),
    },
  };
}

/**
 * Offset, in feet, between where the pointer took hold of an object and the
 * object's own near edge, so it does not jump to the cursor.
 */
export function grabOffset(
  job: Job,
  target: PlanTarget,
  pointFt: { xFt: number; yFt: number },
): { alongFt: number; xFt: number; yFt: number } {
  if (target.type !== "move") return { alongFt: 0, xFt: 0, yFt: 0 };
  const m = movable(job, target);
  if (!m) return { alongFt: 0, xFt: 0, yFt: 0 };
  if (m.free && m.position)
    return {
      alongFt: 0,
      xFt: pointFt.xFt - m.position.xFt,
      yFt: pointFt.yFt - m.position.yFt,
    };
  const place = m.placement ?? m.defaultPlacement;
  return {
    alongFt:
      alongFromPoint(place.wall, pointFt.xFt, pointFt.yFt) - place.alongFt,
    xFt: 0,
    yFt: 0,
  };
}

/** The job after dragging `target` so the pointer is at `pointFt`. */
export function applyPlanDrag(
  job: Job,
  target: PlanTarget,
  pointFt: { xFt: number; yFt: number },
  grab: { alongFt: number; xFt: number; yFt: number },
): Job {
  const { lengthFt: L, widthFt: W } = job.pool;
  if (target.type === "resize") {
    const targetFt =
      target.wall === "deep"
        ? pointFt.xFt
        : target.wall === "shallow"
          ? L - pointFt.xFt
          : target.wall === "bottom"
            ? pointFt.yFt
            : W - pointFt.yFt;
    return resizePool(job, target.wall, targetFt);
  }
  const m = movable(job, target);
  if (!m) return job;
  const insetSpa = target.kind === "spa" && job.spa?.insetIntoPool === true;
  if (m.free || insetSpa) {
    const width = insetSpa ? job.spa!.lengthFt : m.spanFt;
    const height = insetSpa ? job.spa!.widthFt : m.projectFt;
    const raw = { xFt: pointFt.xFt - grab.xFt, yFt: pointFt.yFt - grab.yFt };
    const snapped = snapWithMagnets(raw, width, height, L, W).at;
    const at = insetSpa ? clampWithin(snapped, width, height, L, W) : snapped;
    return setMovable(job, target, { position: at });
  }
  const current = m.placement ?? m.defaultPlacement;
  const placement = resolveDrag({
    current,
    pointXFt: pointFt.xFt,
    pointYFt: pointFt.yFt,
    grabOffsetFt: grab.alongFt,
    spanFt: m.spanFt,
    poolLengthFt: L,
    poolWidthFt: W,
  });
  return setMovable(job, target, { placement });
}

/** Arrow-key equivalent of a drag: move one grid step in the direction pressed. */
export function nudgeObject(
  job: Job,
  target: PlanTarget & { type: "move" },
  dxFt: number,
  dyFt: number,
): Job {
  const m = movable(job, target);
  if (!m) return job;
  const { lengthFt: L, widthFt: W } = job.pool;
  const insetSpa = target.kind === "spa" && job.spa?.insetIntoPool === true;
  if (m.free || insetSpa) {
    const from = m.position ?? { xFt: 0, yFt: 0 };
    const width = insetSpa ? job.spa!.lengthFt : m.spanFt;
    const height = insetSpa ? job.spa!.widthFt : m.projectFt;
    const moved = { xFt: from.xFt + dxFt, yFt: from.yFt + dyFt };
    const at = insetSpa ? clampWithin(moved, width, height, L, W) : moved;
    return setMovable(job, target, { position: at });
  }
  const place = m.placement ?? m.defaultPlacement;
  const delta = place.wall === "shallow" || place.wall === "deep" ? dyFt : dxFt;
  const alongFt = snapAlong(
    clampAlong(place.alongFt + delta, m.spanFt, place.wall, L, W),
  );
  return setMovable(job, target, { placement: { wall: place.wall, alongFt } });
}

/** Arrow-key resize of a pool wall: positive grows the pool by `deltaFt`. */
export function nudgePoolWall(job: Job, wall: PoolWall, deltaFt: number): Job {
  const current =
    wall === "shallow" || wall === "deep"
      ? job.pool.lengthFt
      : job.pool.widthFt;
  return resizePool(job, wall, current + deltaFt);
}

// --- what can be grabbed in the section --------------------------------------

export type SectionTarget =
  | { readonly type: "depth"; readonly index: number }
  | { readonly type: "position"; readonly index: number };

export function readSectionTarget(
  data: Readonly<Record<string, string | undefined>>,
): SectionTarget | null {
  const depth = data["secStationDepth"];
  if (depth !== undefined && /^\d+$/.test(depth))
    return { type: "depth", index: Number(depth) };
  const position = data["secStationPosition"];
  if (position !== undefined && /^\d+$/.test(position))
    return { type: "position", index: Number(position) };
  return null;
}

/** Depths snap to 3 in, stations to 6 in, and never cross their neighbours. */
export function applySectionDrag(
  job: Job,
  target: SectionTarget,
  pointFt: { xFt: number; yFt: number },
): Job {
  const stations = depthStations(job.pool.profile);
  if (target.index < 0 || target.index >= stations.length) return job;
  if (target.type === "depth")
    return patchStation(job, target.index, {
      depthFt: Math.min(Math.max(snapQuarterFt(pointFt.yFt), 1), 12),
    });
  if (target.index === 0 || target.index === stations.length - 1) return job;
  const lower = stations[target.index - 1]!.stationFt + 0.5;
  const upper = stations[target.index + 1]!.stationFt - 0.5;
  return patchStation(job, target.index, {
    stationFt: Math.min(Math.max(snapHalfFt(pointFt.xFt), lower), upper),
  });
}

/** Arrow-key equivalent for a station: depth in quarter feet, position in half feet. */
export function nudgeStation(
  job: Job,
  target: SectionTarget,
  direction: 1 | -1,
): Job {
  const stations = depthStations(job.pool.profile);
  const station = stations[target.index];
  if (!station) return job;
  return target.type === "depth"
    ? applySectionDrag(job, target, {
        xFt: station.stationFt,
        yFt: station.depthFt + direction * 0.25,
      })
    : applySectionDrag(job, target, {
        xFt: station.stationFt + direction * 0.5,
        yFt: station.depthFt,
      });
}

/** The things a keyboard user can select and move in the plan. */
export function selectableObjects(job: Job): {
  readonly target: PlanTarget & { type: "move" };
  readonly label: string;
}[] {
  return [
    ...job.pool.steps.map((s) => ({
      target: { type: "move" as const, kind: "step" as const, id: s.id },
      label: `Steps ${s.id}`,
    })),
    ...job.pool.seats.map((s) => ({
      target: { type: "move" as const, kind: "seat" as const, id: s.id },
      label: `${s.kind === "tanningLedge" ? "Tanning ledge" : s.kind === "swimout" ? "Swimout" : "Bench"} ${s.id}`,
    })),
    ...(job.spa
      ? [
          {
            target: {
              type: "move" as const,
              kind: "spa" as const,
              id: SPA_MOVE_ID,
            },
            label: "Spa",
          },
        ]
      : []),
    ...(job.pool.accessories ?? []).map((a) => ({
      target: { type: "move" as const, kind: "accessory" as const, id: a.id },
      label: `Fitting ${a.id}`,
    })),
  ];
}
