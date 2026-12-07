// Small, dependency-free wording helpers shared by the browser page, the HTML
// proposal and the PDF, so none of them pulls in the renderer assets.
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** "December 11, 2026" from an ISO UTC date or timestamp; locale and time zone never change it. */
export function proposalDateLabel(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}
/** The one line shown wherever a part is not settled yet; never implies it is confirmed. */
export const PROPOSAL_TO_BE_CONFIRMED = "To be confirmed with your APEX team.";
export const PROPOSAL_NO_SUBSTITUTES =
  "No substitute products have been assumed.";
export const PROPOSAL_PRELIMINARY_MATERIALS =
  "Preliminary selections. Final materials will be confirmed with your APEX team.";
/**
 * Selections read as preliminary only while the proposal is preliminary and the materials
 * source itself is not verified. A stored document without the flag keeps its old reading.
 */
export function materialsArePreliminary(d: {
  readiness: "ready" | "preliminary";
  materialsVerified?: boolean;
}): boolean {
  return d.readiness === "preliminary" && d.materialsVerified !== true;
}
/** Short, human version identity: "Version 2 · Ref a1b2c3d4". The full hash stays in records. */
export function proposalReferenceLabel(d: {
  version: number;
  contentHash: string;
}): string {
  return `Version ${d.version} · Ref ${d.contentHash.slice(0, 8)}`;
}
/**
 * When a proposal expires, in UTC and never as a promise of link access. A date-only
 * expiration lasts through the end of that UTC day; an exact timestamp prints its time.
 */
export function proposalExpiryLabel(expiresAt: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiresAt))
    return `This proposal expires ${proposalDateLabel(expiresAt)} (end of day UTC).`;
  return `This proposal expires ${proposalDateLabel(expiresAt)} at ${expiresAt.slice(11, 16)} UTC.`;
}
const STATUS_TEXT: Record<string, string> = {
  shared: "Open for review",
  "customer-review": "Open for review",
  accepted: "Review acknowledged",
  "revision-requested": "Changes requested",
  declined: "Declined",
  expired: "Expired",
  superseded: "Replaced by a newer version",
};
/** Plain words for a proposal's state; an acknowledgment is never called an acceptance. */
export function proposalStatusText(status: string): string {
  return STATUS_TEXT[status] ?? "Status unavailable";
}
const EVENT_TEXT: Record<string, string> = {
  ...STATUS_TEXT,
  shared: "Shared with you",
  "customer-review": "Opened",
  view: "Viewed",
  viewed: "Viewed",
  comment: "Comment added",
  "change-request": "Changes requested",
  acknowledge: "Review acknowledged",
  decline: "Declined",
};
/** Plain words for an entry in a homeowner's review history. */
export function proposalEventText(eventType: string | undefined): string {
  return (eventType && EVENT_TEXT[eventType]) || "Response recorded";
}

/**
 * Shown to the homeowner after they acknowledge a proposal. The last sentence is the
 * approved disclaimer and must stay: acknowledgment is not a signed contract.
 */
export const ACKNOWLEDGMENT_NOTICE =
  "Thank you for reviewing your proposal. Acknowledgment recorded for this proposal version. Your APEX team will follow up with you about the construction contract. No construction contract has been signed.";
