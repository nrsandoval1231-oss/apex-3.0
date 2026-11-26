import { createHash } from "node:crypto";
import { exportDesignerQuantityPayload } from "../../../packages/designer-engine/src/approvedTakeoff";
import { runTakeoff } from "../../../packages/designer-engine/src/index";
import type { Job } from "../../../packages/designer-engine/src/types";
import { parseJob } from "../../../packages/designer-engine/src/jobFile";
import { segmentsFromProfile } from "../../../packages/designer-engine/src/profile";
import type { CurrentGeometryEnvelope } from "./design";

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

const sha256 = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Recompute measured quantities from one immutable saved design revision. */
export function deriveDesignerEstimateDraft(
  envelope: CurrentGeometryEnvelope,
  revision: { id: string; revision: number },
): DesignerEstimateDraft {
  const parsed = parseJob(envelope.jobFile);
  if (!parsed.ok)
    throw new TypeError(
      `Saved Designer job cannot be safely recomputed: ${parsed.errors.join(" ")}`,
    );
  if (parsed.warnings.length)
    throw new TypeError(
      `Saved Designer job cannot be safely recomputed: ${parsed.warnings.join(" ")}`,
    );
  const jobModel: Job = parsed.job;
  const payload = exportDesignerQuantityPayload(runTakeoff(jobModel));
  return {
    status: "unapproved",
    designRevision: { id: revision.id, revision: String(revision.revision) },
    engineVersion: envelope.engineVersion,
    quantityModelVersion: payload.quantityModelVersion,
    jobInputSha256: createHash("sha256").update(envelope.jobFile).digest("hex"),
    quantityPayloadSha256: sha256(payload.quantities),
    calcLedgerSha256: sha256(payload.calcLedger),
    quantities: payload.quantities.map((quantity) => ({
      ...quantity,
      basis: constructionAssumptionCodes.has(quantity.code)
        ? "construction-assumption"
        : "geometry-derived",
    })),
    assumptions: payload.quantities
      .filter((quantity) => constructionAssumptionCodes.has(quantity.code))
      .map((quantity) => ({
        code: quantity.code,
        description:
          quantity.code === "utilities.bonding-conductor-length"
            ? "Includes fixed 24 lf perimeter-offset and 100 lf equipment/component jumper allowances; verify the actual bonding layout before use."
            : `Planning quantity ${quantity.code} depends on construction, waste, structural detail, or ordering assumptions in its calculation ledger; review those inputs before use.`,
      })),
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
]);

export function proposalGeometryFromJobFile(
  jobFile: string,
): DesignerProposalGeometry {
  const parsed = parseJob(jobFile);
  if (!parsed.ok)
    throw new TypeError(
      `Saved Designer job is invalid: ${parsed.errors.join(" ")}`,
    );
  if (parsed.warnings.length)
    throw new TypeError(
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
