import { z } from "zod";
import { calendarDateInput as date } from "./operations";
export const divisionLabels = {
  "designer-pools": "Designer Pools",
  "concrete-coating": "Concrete Coating",
  "design-renovation": "Design & Renovation",
} as const;
export const divisions = [
  "designer-pools",
  "concrete-coating",
  "design-renovation",
] as const;
export const stages = [
  "new",
  "contacted",
  "qualified",
  "consultation",
  "proposal",
  "won",
  "lost",
] as const;
export const qualifications = [
  "unreviewed",
  "qualified",
  "unqualified",
] as const;
const text = (max: number) => z.string().trim().max(max);
const contact = {
  name: text(200).min(1),
  email: text(254)
    .email()
    .transform((v) => v.toLowerCase()),
  phone: text(35).default(""),
  division: z.enum(divisions),
  serviceInterest: text(200).default(""),
  details: text(4000).min(1),
};
export const attributionInput = z
  .object({
    utm_source: text(500).optional(),
    utm_medium: text(500).optional(),
    utm_campaign: text(500).optional(),
    utm_term: text(500).optional(),
    utm_content: text(500).optional(),
    fbclid: text(500).optional(),
    igshid: text(500).optional(),
    gclid: text(500).optional(),
    gbraid: text(500).optional(),
    wbraid: text(500).optional(),
    referrer: text(2048).optional(),
  })
  .strict();
export const inquiryInput = z
  .object({
    submissionId: z.string().uuid(),
    ...contact,
    // Optional free-text project address; staff turn it into a Property during qualification.
    projectAddress: text(300).optional(),
    consent: z.boolean(),
    landingPage: text(2048).min(1),
    attribution: attributionInput.default({}),
  })
  .strict();
export const leadInput = z
  .object({
    ...contact,
    customerId: z.string().uuid().nullable().default(null),
    propertyId: z.string().uuid().nullable().default(null),
    source: text(300).min(1).default("manual"),
    stage: z.enum(stages).default("new"),
    qualification: z.enum(qualifications).default("unreviewed"),
    ownerId: text(128).min(1).nullable().default(null),
    nextFollowUp: date.nullable().default(null),
    consultationDate: date.nullable().default(null),
  })
  .strict();
export const leadUpdateInput = leadInput
  .extend({
    phone: text(35),
    serviceInterest: text(200),
    customerId: z.string().uuid().nullable(),
    propertyId: z.string().uuid().nullable(),
    source: text(300).min(1),
    stage: z.enum(stages),
    qualification: z.enum(qualifications),
    ownerId: text(128).min(1).nullable(),
    nextFollowUp: date.nullable(),
    consultationDate: date.nullable(),
  })
  .partial()
  .extend({
    version: z.number().int().positive().optional(),
    note: text(4000).min(1).optional(),
    // Create a site for the lead's customer and link it to this opportunity.
    newProperty: z.lazy(() => propertyInput).optional(),
  })
  .strict()
  // Field edits are optimistically locked. A note on its own is append-only
  // activity, so it is the one patch that may omit the version.
  .refine(
    (patch) =>
      patch.version !== undefined ||
      (patch.note !== undefined &&
        Object.keys(patch).every((key) => key === "note")),
    { path: ["version"], message: "Provide the opportunity version" },
  );
export const leadUpdate = leadUpdateInput;
export const propertyInput = z
  .object({
    label: text(100).default(""),
    street: text(200).min(1),
    city: text(100).default(""),
    state: text(50).default(""),
    postalCode: text(20).default(""),
  })
  .strict();
export type PropertyInput = z.infer<typeof propertyInput>;
export type Property = {
  id: string;
  customerId: string;
  label: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  createdAt: string;
};
/** Lowercase street + postal code with punctuation and runs of spaces collapsed; null when empty. */
export function propertyMatchKey(value: {
  street: string;
  postalCode: string;
}): string | null {
  const norm = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const street = norm(value.street);
  return street ? `${street}|${norm(value.postalCode)}` : null;
}
/** One line for display and proposal snapshots: "label: street, city, state postal". */
export function formatPropertyAddress(value: {
  street: string;
  city: string;
  state: string;
  postalCode: string;
}): string {
  const region = [value.state, value.postalCode].filter(Boolean).join(" ");
  return [value.street, value.city, region].filter(Boolean).join(", ");
}
export type Lead = z.infer<typeof leadInput> & {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  // Present only after an operator redacted the lead's personal data.
  redactedAt?: string;
};
// The workspace snapshot carries each lead's latest history only; the single
// opportunity endpoint returns up to CRM_DETAIL_HISTORY_LIMIT entries of each.
export const CRM_ACTIVITIES_PER_LEAD = 25;
export const CRM_INQUIRIES_PER_LEAD = 25;
export const CRM_DETAIL_HISTORY_LIMIT = 100;
// Won and lost leads accumulate forever, so the workspace snapshot carries only the
// open pipeline (every other stage), capped as a safety bound. Closed and older leads
// are browsed through the paginated opportunity search.
export const CLOSED_STAGES = ["won", "lost"] as const;
export const CRM_SNAPSHOT_LEAD_LIMIT = 500;
export const OPPORTUNITY_PAGE_SIZE = 50;
export const SEARCH_QUERY_MAX = 200;
export const CRM_SOURCE_LIMIT = 200;
export const opportunityViews = ["all", "active", "new", "closed"] as const;
export type OpportunitySearch = {
  view?: (typeof opportunityViews)[number];
  q?: string;
  division?: string;
  source?: string;
  stage?: string;
  owner?: string;
  qualification?: string;
  cursor?: string;
  limit?: number;
};
export type OpportunityPage = { leads: Lead[]; nextCursor: string | null };
export type Inquiry = {
  id: string;
  leadId: string;
  payload: Record<string, unknown>;
  createdAt: string;
};
export type LeadActivity = {
  id: string;
  leadId: string;
  actorId: string | null;
  eventType: string;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
};
export type CrmSnapshot = {
  // Open leads only (not won or lost). Past the cap, the most urgent are kept:
  // due follow-ups, upcoming consultations and new leads first.
  leads: Lead[];
  activities: LeadActivity[];
  inquiries: Inquiry[];
  // True when more than CRM_SNAPSHOT_LEAD_LIMIT open leads exist; the least urgent are omitted.
  truncated: boolean;
  // Lead sources in the workspace (open and closed leads), for filtering; capped
  // at CRM_SOURCE_LIMIT, with sourcesTruncated set when more exist.
  sources: string[];
  sourcesTruncated: boolean;
  // Exact open-pipeline totals, independent of the lead cap.
  counts: { open: number; new: number };
};
