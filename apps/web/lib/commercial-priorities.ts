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

/** UTC calendar days, shared across divisions. Won/lost leads have no open actions. */
export function commercialPriorities(
  leads: CommercialLead[],
  today: string,
  unreviewedInquiryLeadIds: string[] = [],
): CommercialFinding[] {
  const horizon = new Date(`${today}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + 7);
  const end = horizon.toISOString().slice(0, 10);
  const stale = new Date(`${today}T00:00:00Z`);
  stale.setUTCDate(stale.getUTCDate() - 14);
  const staleDay = stale.toISOString().slice(0, 10);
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
    if (lead.updatedAt.slice(0, 10) <= staleDay)
      add("stalled", "Review lead inactive for 14+ days");
  }
  return findings;
}
