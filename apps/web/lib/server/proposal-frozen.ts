/**
 * Reads a stored proposal version snapshot. A version row stores
 * `{ source: ProposalSnapshot, validationReceipt }`, never the source document
 * itself, so every reader goes through here and cannot drift to the wrong shape.
 */
import type { ProposalSnapshot } from "../../../../packages/domain/src/proposal";

/** The frozen source document, or null when the stored shape has none. */
export function frozenSource(snapshot: unknown): ProposalSnapshot | null {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot))
    return null;
  const source = (snapshot as { source?: unknown }).source;
  return source && typeof source === "object" && !Array.isArray(source)
    ? (source as ProposalSnapshot)
    : null;
}

/** The property frozen into the version (null for versions with no site). */
export function frozenPropertyId(snapshot: unknown): string | null {
  const propertyId = frozenSource(snapshot)?.site?.propertyId;
  return typeof propertyId === "string" && propertyId.trim()
    ? propertyId
    : null;
}
