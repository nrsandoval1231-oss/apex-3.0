/**
 * Which errors are safe to show a caller. Kept free of Node-only imports so the
 * editor (which runs in the browser) can use it too.
 */
import { CalcInputError } from "../../../packages/designer-engine/src/calc";
import { DeckOutlineError } from "../../../packages/designer-engine/src/deck";
import { ExcavationInputError } from "../../../packages/designer-engine/src/excavation";
import { GeometryInputError } from "../../../packages/designer-engine/src/geometry";
import { HydraulicsInputError } from "../../../packages/designer-engine/src/hydraulics";
import { ApprovedTakeoffExportError } from "../../../packages/designer-engine/src/approvedTakeoff";
import { ProfileInputError } from "../../../packages/designer-engine/src/profile";

/** A saved job cannot be turned into quantities; the message is safe to show. */
export class DesignerEstimateError extends Error {}

/**
 * True only for errors the engine and this module raise deliberately about the
 * job they were given. Anything else (a bug, a failed assertion) is not, and its
 * message must not reach a caller.
 */
export function isDeliberateDesignerError(error: unknown): error is Error {
  return (
    error instanceof DesignerEstimateError ||
    error instanceof ApprovedTakeoffExportError ||
    error instanceof DeckOutlineError ||
    error instanceof ExcavationInputError ||
    error instanceof GeometryInputError ||
    error instanceof HydraulicsInputError ||
    error instanceof ProfileInputError ||
    error instanceof CalcInputError
  );
}
