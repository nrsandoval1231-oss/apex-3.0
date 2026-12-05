import type { Lead } from "./crm";

/** The user's own change: it was sent against `from` and the server answered `to`. */
export type OwnChange = { readonly from: number; readonly to: number };

/**
 * The form baseline after the user's own property change. The property is not a field
 * of the details form, so the baseline only moves to the new version, and only when
 * nothing else happened in between: the baseline was at `from` and the lead is at `to`.
 * Anything else is a genuine outside change and returns null so the stale notice shows.
 */
export function rebaseAfterOwnChange(
  baseline: Lead,
  lead: Lead,
  own: OwnChange | null,
): Lead | null {
  if (own === null) return null;
  if (baseline.version !== own.from || lead.version !== own.to) return null;
  return { ...baseline, version: lead.version, propertyId: lead.propertyId };
}
