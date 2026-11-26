"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useOperations } from "./operations-provider";
import { EmptyState, PageHeader } from "./ui";
import { formatCents } from "../lib/estimate-form";
import { readJsonBody } from "../lib/read-json";
import "./estimates.css";

type Summary = {
  id: string;
  revision: number;
  status: "draft" | "approved";
  totalCents: number | null;
  blockerCount: number;
  stale: boolean;
  approvedAt: string | null;
  createdAt: string;
};

/** Estimates of one opportunity, with a way to start another. */
export function EstimateList({
  opportunityId,
  compact = false,
}: {
  opportunityId: string;
  compact?: boolean;
}) {
  const [rows, setRows] = useState<Summary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    setRows(null);
    void fetch(
      `/api/estimates?opportunityId=${encodeURIComponent(opportunityId)}`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(result.error ?? "Estimates are unavailable");
        if (alive) setRows(result);
      })
      .catch((cause) => {
        if (alive) setError(cause.message);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);
  return (
    <div className="estimate-list" data-compact={compact || undefined}>
      {error && (
        <p className="estimate-error" role="alert">
          {error}
        </p>
      )}
      {rows === null && !error && <p role="status">Loading estimates…</p>}
      {rows?.length === 0 && <p>No estimates yet for this opportunity.</p>}
      {rows && rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`/estimates/${encodeURIComponent(row.id)}`}>
                Revision {row.revision}
              </Link>
              <span className="estimate-chip">
                {row.status === "approved" ? "Approved" : "Draft"}
              </span>
              {row.stale && (
                <span className="estimate-chip estimate-chip-warn">
                  Design changed
                </span>
              )}
              <span>
                {row.totalCents !== null
                  ? formatCents(row.totalCents)
                  : "Total pending"}
                {row.status === "draft" && row.blockerCount > 0
                  ? ` · ${row.blockerCount} blocker${row.blockerCount === 1 ? "" : "s"}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p>
        <Link
          className="button button-secondary"
          href={`/estimates/new?opportunityId=${encodeURIComponent(opportunityId)}`}
        >
          New estimate
        </Link>
      </p>
    </div>
  );
}

/** The Estimates destination reached from More: choose an opportunity, see its estimates. */
export function EstimatesIndex({
  initialOpportunityId = "",
}: {
  initialOpportunityId?: string;
}) {
  const { data } = useOperations();
  const router = useRouter();
  const [opportunityId, setOpportunityId] = useState(initialOpportunityId);
  if (!data) return null;
  if (data.role === "member")
    return (
      <EmptyState
        kind="locked"
        title="Estimating access restricted"
        description="A manager or administrator is required to price and approve estimates."
      />
    );
  return (
    <div className="estimate-page">
      <PageHeader
        eyebrow="Estimating"
        title="Estimates"
        description="Price a saved design or manual scope, record the basis of every price, and approve an exact revision for Proposal Studio."
      />
      <section className="estimate-panel">
        <label className="estimate-field">
          Opportunity
          <select
            value={opportunityId}
            onChange={(event) => {
              setOpportunityId(event.target.value);
              router.replace(
                event.target.value
                  ? `/estimates?opportunityId=${encodeURIComponent(event.target.value)}`
                  : "/estimates",
              );
            }}
          >
            <option value="">Choose an opportunity</option>
            {(data.crm?.leads ?? []).map((lead) => (
              <option key={lead.id} value={lead.id}>
                {lead.name}
              </option>
            ))}
          </select>
        </label>
        {opportunityId ? (
          <EstimateList opportunityId={opportunityId} />
        ) : (
          <p>Choose an opportunity to see and start its estimates.</p>
        )}
      </section>
    </div>
  );
}
