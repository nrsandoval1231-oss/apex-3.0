"use client";
import Link from "next/link";
import { useOperations } from "./operations-provider";
import { CRM_SNAPSHOT_LEAD_LIMIT } from "../lib/crm";
import {
  commercialPriorities,
  commercialPriorityLabels,
  type CommercialPriorityKind,
} from "../lib/commercial-priorities";
import { useTodayKey } from "./use-local-today";

export function CommercialPriorities() {
  const { data, error } = useOperations();
  const today = useTodayKey();
  if (!data || data.role === "member") return null;
  if (!data.crm)
    return (
      <section
        className="panel operations-section"
        aria-label="Commercial priorities"
      >
        <h2>Commercial priorities</h2>
        <p role="alert">
          Commercial data is unavailable. Refresh the workspace to retry.
        </p>
      </section>
    );
  // A fresh submission to an existing lead needs attention until staff acts on it.
  const lastStaffAction = new Map<string, string>();
  for (const activity of data.crm.activities) {
    if (
      activity.actorId &&
      activity.createdAt > (lastStaffAction.get(activity.leadId) ?? "")
    )
      lastStaffAction.set(activity.leadId, activity.createdAt);
  }
  const unreviewedInquiryLeadIds = data.crm.inquiries
    .filter(
      (inquiry) =>
        inquiry.createdAt >= (lastStaffAction.get(inquiry.leadId) ?? ""),
    )
    .map((inquiry) => inquiry.leadId);
  const findings = commercialPriorities(
    data.crm.leads,
    today,
    unreviewedInquiryLeadIds,
  );
  return (
    <section
      className="panel operations-section"
      aria-label="Commercial priorities"
    >
      <h2>Commercial priorities</h2>
      <p className="operation-hint">
        Follow-ups and consultations for the next seven days. Stalled leads have
        had no update in 14 days.
      </p>
      {error && (
        <p role="status">
          These priorities reflect the last successful workspace refresh.
        </p>
      )}
      {data.crm.truncated && (
        <p role="note">
          This workspace has more than {CRM_SNAPSHOT_LEAD_LIMIT} open
          opportunities. Priorities cover the {CRM_SNAPSHOT_LEAD_LIMIT} most
          urgent: due follow-ups, upcoming consultations and new leads first.
        </p>
      )}
      <div className="commercial-priority-grid">
        {(
          Object.entries(commercialPriorityLabels) as [
            CommercialPriorityKind,
            string,
          ][]
        ).map(([kind, title]) => {
          const items = findings.filter((f) => f.kind === kind);
          return (
            <div key={kind}>
              <h3>
                {title} <span className="commercial-count">{items.length}</span>
              </h3>
              {items.length ? (
                <ul className="finding-list">
                  {items.map((f) => (
                    <li key={f.leadId}>
                      <Link
                        prefetch={false}
                        href={`/opportunities/${f.leadId}`}
                      >
                        {f.summary}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="operation-hint">No actions in this category.</p>
              )}
            </div>
          );
        })}
      </div>
      <Link className="button" href="/opportunities">
        Open opportunities →
      </Link>
    </section>
  );
}
