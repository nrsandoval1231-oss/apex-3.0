// Plain wording for the staff "History of this version" list. Display only: the stored
// events and content hashes are never changed.

export type HistoryEvent = {
  id: string;
  eventType: string;
  versionId?: string | null;
  createdAt: string;
  payload?: { selfApproved?: boolean; message?: unknown } | null;
};

const EVENT_LABELS: Readonly<Record<string, string>> = {
  generated: "Proposal generated",
  superseded: "Replaced by a newer version",
  "internal-review": "Submitted for internal review",
  approved: "Approved",
  shared: "Private review link created",
  expired: "Customer access expired",
  "access-revoked": "Customer access revoked",
  "customer-review": "Customer opened the proposal",
  comment: "Customer comment",
  "change-request": "Customer requested a change",
  acknowledge: "Customer acknowledged",
  decline: "Customer declined",
  "contract-review-prepared": "Contract review packet prepared",
  "contract-created": "Contract created",
  "contract-executed": "Contract signed by the customer",
  "contract-voided": "Contract voided",
};

/** What staff read for a stored event type; unknown types fall back to spaced words. */
export function eventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? eventType.replaceAll("-", " ");
}

/** Customer events that carry the homeowner's own words. */
export const CUSTOMER_MESSAGE_EVENTS = ["comment", "change-request", "decline"];

/** The homeowner's text for an event, or "" when it has none. Plain text only. */
export function eventMessage(event: HistoryEvent): string {
  if (!CUSTOMER_MESSAGE_EVENTS.includes(event.eventType)) return "";
  const message = event.payload?.message;
  return typeof message === "string" ? message.trim() : "";
}

/** Events that belong to one exact version (events with no version apply to all). */
export function eventsForVersion<T extends HistoryEvent>(
  events: T[],
  versionId: string,
): T[] {
  return events.filter(
    (event) => !event.versionId || event.versionId === versionId,
  );
}

/** Every customer comment, change request and decline, newest first, tagged by version. */
export function customerComments(
  events: HistoryEvent[],
  versions: { id: string; version: number }[],
): (HistoryEvent & { message: string; versionNumber: number | null })[] {
  const numbers = new Map(versions.map((v) => [v.id, v.version]));
  return events
    .map((event) => ({
      ...event,
      message: eventMessage(event),
      versionNumber: event.versionId
        ? (numbers.get(event.versionId) ?? null)
        : null,
    }))
    .filter((event) => event.message !== "")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Short reference for a content hash, like the homeowner page's "Ref edd6acf1". */
export function shortReference(contentHash: string): string {
  return `Ref ${contentHash.slice(0, 8)}`;
}
