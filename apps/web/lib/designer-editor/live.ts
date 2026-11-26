/**
 * The live calculation behind the editor: one function from a Job to what the
 * page shows. Calculated planning quantities only. A result here is never
 * certified construction or code approval, and the page says so.
 */
import {
  exportDesignerQuantityPayload,
  type CanonicalQuantityCode,
  type DesignerQuantityPayload,
} from "../../../../packages/designer-engine/src/approvedTakeoff";
import type { Calc } from "../../../../packages/designer-engine/src/calc";
import {
  runTakeoff,
  type TakeoffResult,
} from "../../../../packages/designer-engine/src/index";
import {
  blockersOf,
  warningsOf,
  type Blocker,
} from "../../../../packages/designer-engine/src/blockers";
import type { Job } from "../../../../packages/designer-engine/src/types";
import {
  parseJob,
  serializeJob,
} from "../../../../packages/designer-engine/src/jobFile";
import { isDeliberateDesignerError } from "../designer-errors";

export type { Blocker };

export interface MeasuredSummary {
  readonly waterGal: Calc;
  readonly waterCf: Calc;
  readonly wettedSf: Calc;
  readonly planSf: Calc;
  readonly averageDepthFt: Calc;
}

export type LiveResult =
  | { readonly status: "error"; readonly message: string }
  | {
      readonly status: "ok";
      readonly takeoff: TakeoffResult;
      readonly summary: MeasuredSummary;
      /** Why the quantities cannot be handed to estimating yet. Empty when none. */
      readonly blockers: readonly Blocker[];
      /** Advisory flags that do not block. */
      readonly warnings: readonly string[];
      /** Present only when nothing blocks. */
      readonly payload: DesignerQuantityPayload | null;
    };

/** Run the engine and shape the result for the page. Never throws. */
export function analyzeJob(job: Job): LiveResult {
  let takeoff: TakeoffResult;
  try {
    takeoff = runTakeoff(job);
  } catch (error) {
    return {
      status: "error",
      message: isDeliberateDesignerError(error)
        ? error.message
        : "This model cannot be calculated as entered. Check the values highlighted in the form.",
    };
  }
  const blockers = blockersOf(takeoff);
  let payload: DesignerQuantityPayload | null = null;
  if (blockers.length === 0) {
    try {
      payload = exportDesignerQuantityPayload(takeoff);
    } catch (error) {
      blockers.push({
        area: "export",
        title: "The quantities cannot be exported",
        detail: isDeliberateDesignerError(error)
          ? error.message
          : "The quantity export refused this model.",
      });
    }
  }
  const g = takeoff.geometry;
  return {
    status: "ok",
    takeoff,
    summary: {
      waterGal: g.totalVolumeGal,
      waterCf: g.totalVolumeCf,
      wettedSf: g.totalWettedArea,
      planSf: g.poolPlanArea,
      averageDepthFt: g.averageDepth,
    },
    blockers,
    warnings: warningsOf(takeoff),
    payload,
  };
}

/** The file the server stores, and whether the server will accept it. */
export function saveReadiness(
  job: Job,
):
  | { readonly ok: true; readonly jobFile: string }
  | { readonly ok: false; readonly reason: string } {
  let jobFile: string;
  try {
    jobFile = serializeJob(job);
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Error
          ? error.message.split("\n")[0]!
          : "The model cannot be written as a job file.",
    };
  }
  if (jobFile.length > 32768)
    return {
      ok: false,
      reason: "The job file is larger than the 32 KB limit.",
    };
  const parsed = parseJob(jobFile);
  if (!parsed.ok)
    return {
      ok: false,
      reason: parsed.errors[0] ?? "The job file is invalid.",
    };
  if (parsed.warnings.length > 0)
    return { ok: false, reason: parsed.warnings[0]! };
  const live = analyzeJob(job);
  if (live.status === "error") return { ok: false, reason: live.message };
  return { ok: true, jobFile };
}

export const QUANTITY_LABELS: Record<CanonicalQuantityCode, string> = {
  "pool.water-volume": "Water volume",
  "pool.wetted-area": "Wetted surface area",
  "pool.waterline-perimeter": "Waterline perimeter",
  "excavation.bank-volume": "Excavation, bank volume",
  "excavation.loose-volume": "Excavation, loose volume",
  "excavation.spoil-haul-volume": "Spoil to haul off",
  "shell.gunite-ordered-volume": "Gunite, with rebound allowance",
  "shell.reinforcing-steel-weight": "Reinforcing steel weight",
  "shell.forming-perimeter": "Bond-beam forming perimeter",
  "finishes.plaster-net-area": "Plaster, net",
  "finishes.plaster-ordered-area": "Plaster, with waste",
  "finishes.tile-net-length": "Waterline tile, net length",
  "finishes.tile-ordered-area": "Waterline tile, with waste",
  "finishes.coping-ordered-length": "Coping, with waste",
  "yard.deck-area": "Deck area",
  "plumbing.developed-run-length": "Plumbing run length (layout)",
  "utilities.bonding-conductor-length": "Bonding conductor (allowance)",
};
