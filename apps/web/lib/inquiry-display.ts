// What staff see of a website inquiry: labelled, human fields. Display only: the stored
// payload (including the submission id) is untouched and stays in the data.
import { formatStaffDateTime } from "./staff-time";

export type InquiryFact = { label: string; value: string };

const ATTRIBUTION_LABELS: Readonly<Record<string, string>> = {
  utm_source: "Campaign source",
  utm_medium: "Medium",
  utm_campaign: "Campaign",
  utm_term: "Term",
  utm_content: "Content",
  referrer: "Referrer",
  fbclid: "Facebook click ID",
  igshid: "Instagram click ID",
  gclid: "Google click ID",
  gbraid: "Google app click ID",
  wbraid: "Google web-to-app click ID",
};

/** "/contact" from "https://example.com/contact?utm_source=x#top"; the query is shown as attribution. */
export function landingPagePath(landingPage: unknown): string | null {
  if (typeof landingPage !== "string" || !landingPage.trim()) return null;
  const value = landingPage.trim();
  try {
    return new URL(value, "https://placeholder.invalid").pathname || "/";
  } catch {
    return value.split(/[?#]/)[0] || "/";
  }
}

/** "Campaign source: google · Medium: cpc", or null when nothing was captured. */
export function attributionText(attribution: unknown): string | null {
  if (
    typeof attribution !== "object" ||
    attribution === null ||
    Array.isArray(attribution)
  )
    return null;
  const parts = Object.entries(attribution as Record<string, unknown>)
    .filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" && entry[1].trim() !== "",
    )
    .map(
      ([key, value]) =>
        `${ATTRIBUTION_LABELS[key] ?? key.replaceAll("_", " ")}: ${value.trim()}`,
    );
  return parts.length ? parts.join(" · ") : null;
}

/** Received, Consent given, Landing page and, only when present, Attribution. */
export function inquiryFacts(
  inquiry: { createdAt: string; payload: Record<string, unknown> },
  timeZone?: string,
): InquiryFact[] {
  const { payload } = inquiry;
  const path = landingPagePath(payload.landingPage);
  const attribution = attributionText(payload.attribution);
  return [
    {
      label: "Received",
      value: formatStaffDateTime(inquiry.createdAt, timeZone),
    },
    { label: "Consent given", value: payload.consent === true ? "Yes" : "No" },
    ...(path ? [{ label: "Landing page", value: path }] : []),
    ...(attribution ? [{ label: "Attribution", value: attribution }] : []),
  ];
}

/** Staff-facing words for activity entries that are internal bookkeeping. */
export function isInquiryReceipt(eventType: unknown): boolean {
  return eventType === "inquiry.received";
}
export const INQUIRY_RECEIPT_SUMMARY = "Website form submitted";
