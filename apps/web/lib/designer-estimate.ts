import { createHash } from "node:crypto";
import {
  designerAssumptions,
  exportDesignerQuantityPayload,
} from "../../../packages/designer-engine/src/approvedTakeoff";
import { runTakeoff } from "../../../packages/designer-engine/src/index";
import type { Job } from "../../../packages/designer-engine/src/types";
import { parseJob } from "../../../packages/designer-engine/src/jobFile";
import { segmentsFromProfile } from "../../../packages/designer-engine/src/profile";
import { CalcInputError } from "../../../packages/designer-engine/src/calc";
import { DeckOutlineError } from "../../../packages/designer-engine/src/deck";
import { ExcavationInputError } from "../../../packages/designer-engine/src/excavation";
import { GeometryInputError } from "../../../packages/designer-engine/src/geometry";
import { HydraulicsInputError } from "../../../packages/designer-engine/src/hydraulics";
import { ApprovedTakeoffExportError } from "../../../packages/designer-engine/src/approvedTakeoff";
import { ProfileInputError } from "../../../packages/designer-engine/src/profile";
import type { CurrentGeometryEnvelope } from "./design";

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

/** A derived Designer estimate is evidence for review, never approval or pricing. */
export interface DesignerEstimateDraft {
  status: "unapproved";
  designRevision: { id: string; revision: string };
  engineVersion: string;
  quantityModelVersion: string;
  jobInputSha256: string;
  quantityPayloadSha256: string;
  calcLedgerSha256: string;
  quantities: {
    code: string;
    value: number;
    unit: string;
    calcId: string;
    basis: "geometry-derived" | "construction-assumption";
  }[];
  assumptions: { code: string; description: string }[];
  calcLedger: ReturnType<typeof exportDesignerQuantityPayload>["calcLedger"];
}

export interface DesignerProposalGeometry {
  schemaVersion: 1;
  unit: "ft";
  length: number;
  width: number;
  profile: { length: number; startDepth: number; endDepth: number }[];
}

/**
 * JSON with object keys sorted at every depth. PostgreSQL jsonb does not keep key
 * order, so a digest over plain `JSON.stringify` could not be reproduced from the
 * stored column. Digests below are over this canonical form.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
export const canonicalSha256 = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");

/** Recompute measured quantities from one immutable saved design revision. */
export function deriveDesignerEstimateDraft(
  envelope: CurrentGeometryEnvelope,
  revision: { id: string; revision: number },
): DesignerEstimateDraft {
  const parsed = parseJob(envelope.jobFile);
  if (!parsed.ok)
    throw new DesignerEstimateError(
      `Saved Designer job cannot be safely recomputed: ${parsed.errors.join(" ")}`,
    );
  if (parsed.warnings.length)
    throw new DesignerEstimateError(
      `Saved Designer job cannot be safely recomputed: ${parsed.warnings.join(" ")}`,
    );
  const jobModel: Job = parsed.job;
  const takeoff = runTakeoff(jobModel);
  const payload = exportDesignerQuantityPayload(takeoff);
  // The quantities are hashed exactly as they are stored (basis included), so the
  // stored column re-hashes to the stored digest.
  const quantities = payload.quantities.map((quantity) => ({
    ...quantity,
    basis: constructionAssumptionCodes.has(quantity.code)
      ? ("construction-assumption" as const)
      : ("geometry-derived" as const),
  }));
  return {
    status: "unapproved",
    designRevision: { id: revision.id, revision: String(revision.revision) },
    engineVersion: envelope.engineVersion,
    quantityModelVersion: payload.quantityModelVersion,
    jobInputSha256: createHash("sha256").update(envelope.jobFile).digest("hex"),
    quantityPayloadSha256: canonicalSha256(quantities),
    calcLedgerSha256: canonicalSha256(payload.calcLedger),
    quantities,
    assumptions: [
      ...payload.quantities
        .filter((quantity) => constructionAssumptionCodes.has(quantity.code))
        .map((quantity) => ({
          code: quantity.code,
          description:
            quantity.code === "utilities.bonding-conductor-length"
              ? "Includes fixed 24 lf perimeter-offset and 100 lf equipment/component jumper allowances; verify the actual bonding layout before use."
              : quantity.code === "plumbing.developed-run-length"
                ? "Run lengths are layout lengths entered on the job (a starting template carries placeholder runs); measure the actual plumbing routes before using this footage."
                : `Planning quantity ${quantity.code} depends on construction, waste, structural detail, or ordering assumptions in its calculation ledger; review those inputs before use.`,
        })),
      ...designerAssumptions(takeoff),
    ],
    calcLedger: payload.calcLedger,
  };
}

const constructionAssumptionCodes = new Set([
  "excavation.bank-volume",
  "excavation.loose-volume",
  "excavation.spoil-haul-volume",
  "shell.gunite-ordered-volume",
  "shell.reinforcing-steel-weight",
  "shell.forming-perimeter",
  "finishes.plaster-ordered-area",
  "finishes.tile-ordered-area",
  "finishes.coping-ordered-length",
  "utilities.bonding-conductor-length",
  "plumbing.developed-run-length",
]);

export function proposalGeometryFromJobFile(
  jobFile: string,
): DesignerProposalGeometry {
  const parsed = parseJob(jobFile);
  if (!parsed.ok)
    throw new DesignerEstimateError(
      `Saved Designer job is invalid: ${parsed.errors.join(" ")}`,
    );
  if (parsed.warnings.length)
    throw new DesignerEstimateError(
      `Saved Designer job requires review: ${parsed.warnings.join(" ")}`,
    );
  const pool = parsed.job.pool;
  const profile = segmentsFromProfile(pool.profile).map((segment) => ({
    length: segment.length,
    startDepth: segment.d1,
    endDepth: segment.d2,
  }));
  return {
    schemaVersion: 1,
    unit: "ft",
    length: pool.lengthFt,
    width: pool.widthFt,
    profile,
  };
}
