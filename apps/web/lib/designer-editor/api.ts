/**
 * Requests the editor makes, as plain data, and what it says when they fail.
 * The page issues them with fetch; keeping them here lets tests pin the payloads
 * (the idempotency keys, the version a stale save is checked against) without a
 * browser.
 */
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";

export interface SaveInput {
  /** Existing design to append a revision to, or null to start one. */
  readonly designId: string | null;
  readonly opportunityId: string;
  /** The design's version the editor last saw. Required when appending. */
  readonly version: number | null;
  /** Idempotency key for starting a design; a retry of the same save reuses it. */
  readonly requestId: string;
  readonly title: string;
  readonly description: string;
  readonly sourceReference: string;
  readonly jobFile: string;
}

export interface HttpRequest {
  readonly url: string;
  readonly method: "POST" | "PATCH";
  readonly body: Record<string, unknown>;
}

export function geometryEnvelope(jobFile: string) {
  return {
    schemaVersion: 1 as const,
    engineVersion: DESIGNER_ENGINE_VERSION,
    quantityModelVersion: QUANTITY_MODEL_VERSION,
    jobFile,
  };
}

export function saveRequest(input: SaveInput): HttpRequest {
  const common = {
    title: input.title.trim(),
    description: input.description.trim(),
    sourceReference: input.sourceReference.trim(),
    geometryEnvelope: geometryEnvelope(input.jobFile),
  };
  if (input.designId) {
    if (input.version === null)
      throw new Error("A saved design needs its current version to append to.");
    return {
      url: `/api/designs?id=${encodeURIComponent(input.designId)}`,
      method: "PATCH",
      body: { ...common, version: input.version },
    };
  }
  return {
    url: "/api/designs",
    method: "POST",
    body: {
      ...common,
      requestId: input.requestId,
      opportunityId: input.opportunityId,
    },
  };
}

export function estimateRequest(
  designRevisionId: string,
  idempotencyKey: string,
) {
  return {
    url: "/api/designer-estimates",
    method: "POST" as const,
    body: { designRevisionId, idempotencyKey },
  };
}

/** Where estimating picks the saved Designer source up. */
export function estimateTarget(opportunityId: string, estimateId: string) {
  const query = new URLSearchParams({
    opportunityId,
    designerEstimateId: estimateId,
  });
  return `/estimates/new?${query.toString()}`;
}

/** The server's reason, shown as it is; a stale save says exactly that. */
export function failureMessage(
  status: number,
  body: { error?: unknown } | null,
  what: "save" | "estimate",
): string {
  const reason =
    body && typeof body.error === "string" && body.error ? body.error : "";
  if (status === 409 && what === "save")
    return reason
      ? `${reason} Someone else saved this design after you opened it. Reload to see their revision before saving again; your edits here are not lost until you reload.`
      : "Someone else saved this design after you opened it. Reload to see their revision before saving again; your edits here are not lost until you reload.";
  if (status === 401) return "Your session ended. Sign in again, then save.";
  if (status === 403) return "Only managers and administrators can do this.";
  if (reason) return reason;
  return what === "save"
    ? "The revision could not be saved. Nothing was changed; try again."
    : "The estimate source could not be created. Nothing was changed; try again.";
}

export type ModelState = "current" | "older" | "none";

/** Is a saved revision's geometry in the quantity model this build calculates? */
export function modelState(
  envelope: { quantityModelVersion: string } | null | undefined,
): ModelState {
  if (!envelope) return "none";
  return envelope.quantityModelVersion === QUANTITY_MODEL_VERSION
    ? "current"
    : "older";
}

export const MODEL_LABELS: Record<ModelState, string> = {
  current: "Current model",
  older: "Older quantity model",
  none: "No geometry saved",
};
