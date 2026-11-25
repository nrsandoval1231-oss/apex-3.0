import { localDateKey, shiftDateKey } from "./local-date";

type CommercialLead = {
  id: string;
  name: string;
  stage: string;
  ownerId: string | null;
  nextFollowUp: string | null;
  consultationDate: string | null;
  updatedAt: string;
};
export const commercialPriorityLabels = {
  new_inquiry: "New inquiries needing attention",
  overdue_followup: "Overdue follow-ups",
  followup_today: "Follow-ups due today",
  upcoming_followup: "Upcoming follow-ups",
  unassigned: "Unassigned opportunities",
  consultation: "Upcoming consultations",
  stalled: "Stalled leads",
} as const;
export type CommercialPriorityKind = keyof typeof commercialPriorityLabels;
export type CommercialFinding = {
  kind: CommercialPriorityKind;
  leadId: string;
  summary: string;
};

/**
 * `today` is the viewer's local calendar day (lib/local-date), so "due today"
 * matches the calendar after the UTC date rolls over in the evening. Shared
 * across divisions. Won/lost leads have no open actions.
 */
export function commercialPriorities(
  leads: CommercialLead[],
  today: string,
  unreviewedInquiryLeadIds: string[] = [],
): CommercialFinding[] {
  const end = shiftDateKey(today, 7);
  const staleDay = shiftDateKey(today, -14);
  const findings: CommercialFinding[] = [];
  for (const lead of leads) {
    if (["won", "lost"].includes(lead.stage)) continue;
    const add = (kind: CommercialPriorityKind, action: string) =>
      findings.push({
        kind,
        leadId: lead.id,
        summary: `${action}: ${lead.name}`,
      });
    if (lead.stage === "new" || unreviewedInquiryLeadIds.includes(lead.id))
      add("new_inquiry", "Review inquiry");
    if (lead.nextFollowUp && lead.nextFollowUp < today)
      add("overdue_followup", `Follow up overdue ${lead.nextFollowUp}`);
    else if (lead.nextFollowUp === today)
      add("followup_today", "Follow up today");
    else if (lead.nextFollowUp && lead.nextFollowUp <= end)
      add("upcoming_followup", `Follow up ${lead.nextFollowUp}`);
    if (!lead.ownerId) add("unassigned", "Assign salesperson");
    if (
      lead.consultationDate &&
      lead.consultationDate >= today &&
      lead.consultationDate <= end
    )
      add("consultation", `Consultation ${lead.consultationDate}`);
    if (localDateKey(new Date(lead.updatedAt)) <= staleDay)
      add("stalled", "Review lead inactive for 14+ days");
  }
  return findings;
}
