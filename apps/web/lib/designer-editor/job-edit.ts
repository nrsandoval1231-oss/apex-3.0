/**
 * Pure edits to an engine Job. Every editor input and every drag ends here, so
 * the arithmetic can be tested without a browser. Nothing in this file validates
 * a Job: the engine's own validators (`validateJob`, `parseJob`, `runTakeoff`) do
 * that, and the editor reports what they say.
 */
import { deckOutlineFromBorder } from "../../../../packages/designer-engine/src/deck";
import {
  depthStations,
  legacyProfileToStations,
  isStationDepthProfile,
} from "../../../../packages/designer-engine/src/profile";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import type {
  DepthProfile,
  DepthStation,
  Job,
  PoolBody,
  Seat,
  Spa,
  StationDepthProfile,
  StepSet,
} from "../../../../packages/designer-engine/src/types";

/** What a new job starts from, in words the page can show. */
export const TEMPLATE_NOTICE =
  "Starting template: a 15 ft × 30 ft pool with an attached spa, steps, a bench and placeholder plumbing runs. Every value is a stand-in until you replace it with this job's own. No gas line or heater is modelled.";

/**
 * The engine's standard model as a clearly labelled template. The gas supply is
 * left out: its connected-load rows are placeholders, and a placeholder cannot
 * pass or fail a real job.
 */
export function starterJob(name: string): Job {
  const base = STANDARD_MODEL;
  return {
    ...base,
    name,
    pool: { ...base.pool, profile: toStations(base.pool.profile) },
    equipment: base.equipment
      ? { ...base.equipment, gas: undefined }
      : undefined,
  };
}

/** A station profile, derived from a legacy one when needed. Quantities are unchanged. */
export function toStations(profile: DepthProfile): StationDepthProfile {
  return isStationDepthProfile(profile)
    ? profile
    : legacyProfileToStations(profile);
}

/**
 * Rebuild the station profile from a station list. The legacy run and depth
 * fields stay consistent with it, because the file format requires the first
 * depth and the deepest depth to agree with them.
 */
export function withStations(
  profile: DepthProfile,
  stations: readonly DepthStation[],
  lengthFt: number,
): StationDepthProfile {
  const depths = stations.map((station) => station.depthFt);
  const firstDepth = depths[0] ?? 0;
  const slopeStart = stations.findIndex(
    (station, index) => index > 0 && station.depthFt !== firstDepth,
  );
  const shallowRun =
    slopeStart > 0 ? stations[slopeStart - 1]!.stationFt : lengthFt;
  const lastDepth = depths.at(-1) ?? 0;
  let deepStart = lengthFt;
  for (let index = stations.length - 2; index >= 0; index -= 1) {
    if (stations[index]!.depthFt !== lastDepth) break;
    deepStart = stations[index]!.stationFt;
  }
  deepStart = Math.max(deepStart, shallowRun);
  return {
    ...profile,
    kind: "linear-stations",
    stations: stations.map((station) => ({ ...station })),
    shallowRun,
    transitionRun: deepStart - shallowRun,
    deepRun: lengthFt - deepStart,
    shallowDepth: firstDepth,
    deepDepth: Math.max(0, ...depths),
  };
}

const patchPool = (job: Job, pool: Partial<PoolBody>): Job => ({
  ...job,
  pool: { ...job.pool, ...pool },
});

// --- plan dimensions ---------------------------------------------------------

/** A uniform deck border width, when the outline is exactly that. */
export function deckBorderFt(job: Job): number | null {
  const outline = job.deck?.outline;
  if (!outline) return null;
  const border = -outline.xFt;
  const expected = deckOutlineFromBorder(
    job.pool.lengthFt,
    job.pool.widthFt,
    border,
  );
  const same =
    Math.abs(outline.yFt - expected.yFt) < 1e-9 &&
    Math.abs(outline.widthFt - expected.widthFt) < 1e-9 &&
    Math.abs(outline.heightFt - expected.heightFt) < 1e-9;
  return same && border >= 0 ? border : null;
}

function keepDeckBorder(before: Job, after: Job): Job {
  const border = deckBorderFt(before);
  if (border === null || !after.deck) return after;
  return {
    ...after,
    deck: {
      ...after.deck,
      outline: deckOutlineFromBorder(
        after.pool.lengthFt,
        after.pool.widthFt,
        border,
      ),
    },
  };
}

/**
 * Change the pool length. Depth stations scale in proportion, the first stays at
 * 0 and the last at the new length, so the floor keeps its shape. A uniform deck
 * border follows the pool.
 */
export function setPoolLength(job: Job, lengthFt: number): Job {
  const stations = depthStations(job.pool.profile);
  const oldLength = job.pool.lengthFt;
  const scaled = stations.map((station, index) => ({
    stationFt:
      index === 0
        ? 0
        : index === stations.length - 1
          ? lengthFt
          : Math.round(((station.stationFt * lengthFt) / oldLength) * 1e6) /
            1e6,
    depthFt: station.depthFt,
  }));
  const next = patchPool(job, {
    lengthFt,
    profile: withStations(toStations(job.pool.profile), scaled, lengthFt),
  });
  return keepDeckBorder(job, next);
}

export function setPoolWidth(job: Job, widthFt: number): Job {
  return keepDeckBorder(job, patchPool(job, { widthFt }));
}

export function setDeckBorder(job: Job, borderFt: number): Job {
  if (!job.deck) return job;
  return {
    ...job,
    deck: {
      ...job.deck,
      outline: deckOutlineFromBorder(
        job.pool.lengthFt,
        job.pool.widthFt,
        borderFt,
      ),
    },
  };
}

// --- depth stations ----------------------------------------------------------

export function setStations(job: Job, stations: readonly DepthStation[]): Job {
  return patchPool(job, {
    profile: withStations(
      toStations(job.pool.profile),
      stations,
      job.pool.lengthFt,
    ),
  });
}

export function patchStation(
  job: Job,
  index: number,
  patch: Partial<DepthStation>,
): Job {
  const stations = depthStations(job.pool.profile).map((station, i) =>
    i === index ? { ...station, ...patch } : { ...station },
  );
  return setStations(job, stations);
}

/** Insert a station halfway along the longest gap, at the depth the floor has there. */
export function addStation(job: Job): Job {
  const stations = [...depthStations(job.pool.profile)];
  let widest = 0;
  for (let i = 1; i < stations.length - 1; i += 1) {
    const gap = stations[i + 1]!.stationFt - stations[i]!.stationFt;
    const best = stations[widest + 1]!.stationFt - stations[widest]!.stationFt;
    if (gap > best) widest = i;
  }
  const a = stations[widest]!;
  const b = stations[widest + 1]!;
  stations.splice(widest + 1, 0, {
    stationFt: (a.stationFt + b.stationFt) / 2,
    depthFt: (a.depthFt + b.depthFt) / 2,
  });
  return setStations(job, stations);
}

/** The first and last stations are the end walls and cannot be removed. */
export function removeStation(job: Job, index: number): Job {
  const stations = depthStations(job.pool.profile);
  if (index <= 0 || index >= stations.length - 1 || stations.length <= 2)
    return job;
  return setStations(
    job,
    stations.filter((_, i) => i !== index),
  );
}

// --- steps, seats ------------------------------------------------------------

const nextId = (prefix: string, existing: readonly string[]) => {
  let n = existing.length + 1;
  while (existing.includes(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};

export function addStepSet(job: Job): Job {
  const id = nextId(
    "S",
    job.pool.steps.map((s) => s.id),
  );
  const first = STANDARD_MODEL.pool.steps[0]!;
  const step: StepSet = {
    ...first,
    id,
    isRequiredEntryExit: job.pool.steps.length === 0,
    position: undefined,
    placement: { wall: "shallow", alongFt: 0 },
  };
  return patchPool(job, { steps: [...job.pool.steps, step] });
}

export function removeStepSet(job: Job, id: string): Job {
  return patchPool(job, { steps: job.pool.steps.filter((s) => s.id !== id) });
}

export function patchStepSet(
  job: Job,
  id: string,
  patch: Partial<StepSet>,
): Job {
  return patchPool(job, {
    steps: job.pool.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  });
}

export function addSeat(job: Job): Job {
  const id = nextId(
    "B",
    job.pool.seats.map((s) => s.id),
  );
  const first = STANDARD_MODEL.pool.seats[0]!;
  const seat: Seat = {
    ...first,
    id,
    position: undefined,
    placement: { wall: "bottom", alongFt: job.pool.lengthFt * 0.5 },
  };
  return patchPool(job, { seats: [...job.pool.seats, seat] });
}

export function removeSeat(job: Job, id: string): Job {
  return patchPool(job, { seats: job.pool.seats.filter((s) => s.id !== id) });
}

export function patchSeat(job: Job, id: string, patch: Partial<Seat>): Job {
  return patchPool(job, {
    seats: job.pool.seats.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  });
}

// --- spa ---------------------------------------------------------------------

export type SpaMode = "none" | "attached" | "inset";

export function spaMode(job: Job): SpaMode {
  if (!job.spa) return "none";
  if (job.spa.insetIntoPool === true) return "inset";
  return "attached";
}

/** Only the two modelled modes exist here. A free-standing spa is not offered. */
export function setSpaMode(job: Job, mode: SpaMode): Job {
  if (mode === "none") return { ...job, spa: undefined };
  const existing: Spa = job.spa ?? {
    ...STANDARD_MODEL.spa!,
  };
  const { position: _p, placement: _pl, insetIntoPool: _i, ...rest } = existing;
  void _p;
  void _pl;
  void _i;
  return {
    ...job,
    spa:
      mode === "inset"
        ? {
            ...rest,
            attachedToPool: true,
            insetIntoPool: true,
            position: { xFt: 0, yFt: 0 },
          }
        : { ...rest, attachedToPool: true },
  };
}

export function patchSpa(job: Job, patch: Partial<Spa>): Job {
  return job.spa ? { ...job, spa: { ...job.spa, ...patch } } : job;
}

// --- plumbing and equipment --------------------------------------------------

export function patchRunLength(job: Job, id: string, lengthFt: number): Job {
  if (!job.hydraulics) return job;
  return {
    ...job,
    hydraulics: {
      ...job.hydraulics,
      runs: job.hydraulics.runs.map((run) =>
        run.id === id ? { ...run, lengthFt } : run,
      ),
    },
  };
}

export function setPadDistance(job: Job, distanceFromPoolFt: number): Job {
  if (!job.equipment) return job;
  return { ...job, equipment: { ...job.equipment, distanceFromPoolFt } };
}
