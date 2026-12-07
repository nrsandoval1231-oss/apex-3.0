"use client";
// "Related records" links between an opportunity, its proposal and its project. Read-only:
// it uses GET /api/proposals and GET /api/jobs and shows nothing until they answer, or
// when they fail or have nothing to link.
import Link from "next/link";
import { useEffect, useState } from "react";
import { readJsonBody } from "../lib/read-json";
import { useOperations } from "./operations-provider";
import {
  opportunityHref,
  opportunityLinks,
  projectHref,
  projectLinks,
  proposalHref,
  type LinkedJob,
  type LinkedProposal,
} from "../lib/linked-records";

type RecordLink = { href: string; text: string };

async function getJson(path: string) {
  const response = await fetch(path, { cache: "no-store" });
  const body = await readJsonBody(response);
  if (!response.ok) throw new Error(body?.error ?? "Unavailable");
  return body;
}

function useLinks(load: () => Promise<RecordLink[]>, key: string) {
  const [state, setState] = useState<{
    key: string;
    links: RecordLink[];
  } | null>(null);
  // Proposals and jobs are for managers and administrators; members get no lookup.
  const { data } = useOperations();
  const allowed = !!data && data.role !== "member";
  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    load()
      .then((links) => {
        if (alive) setState({ key, links });
      })
      // Links are a convenience: a failed lookup shows none rather than an error.
      .catch(() => {
        if (alive) setState({ key, links: [] });
      });
    return () => {
      alive = false;
    };
    // `load` is rebuilt every render; `key` names what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, allowed]);
  return state?.key === key ? state.links : [];
}

function RelatedRecords({
  links,
  className,
}: {
  links: RecordLink[];
  className: string;
}) {
  if (!links.length) return null;
  return (
    <section className={className} aria-labelledby="related-records-heading">
      <h2 id="related-records-heading">Related records</h2>
      <ul className="finding-list">
        {links.map((link) => (
          <li key={link.href}>
            <Link prefetch={false} href={link.href}>
              {link.text}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** On a won opportunity: its proposal (preselected in Proposal Studio) and its project. */
export function OpportunityLinkedRecords({
  opportunityId,
}: {
  opportunityId: string;
}) {
  const links = useLinks(async () => {
    const found = await getJson(
      `/api/proposals?opportunityId=${encodeURIComponent(opportunityId)}`,
    );
    const proposals: LinkedProposal[] = Array.isArray(found?.proposals)
      ? found.proposals
      : [];
    if (!proposals.length) return [];
    const jobs = await getJson("/api/jobs").catch(() => []);
    const chosen = opportunityLinks(
      proposals,
      (Array.isArray(jobs) ? jobs : []) as LinkedJob[],
    );
    return [
      ...(chosen.proposalId
        ? [
            {
              href: proposalHref(chosen.proposalId),
              text: "Proposal and contract",
            },
          ]
        : []),
      ...(chosen.project
        ? [
            {
              href: projectHref(chosen.project.id),
              text: `Project: ${chosen.project.name}`,
            },
          ]
        : []),
    ];
  }, opportunityId);
  return <RelatedRecords links={links} className="panel crm-section" />;
}

/** On a project: the opportunity it came from and the proposal and contract behind it. */
export function ProjectLinkedRecords({ projectId }: { projectId: string }) {
  const links = useLinks(async () => {
    const body = await getJson(
      `/api/jobs?projectId=${encodeURIComponent(projectId)}`,
    );
    const job: LinkedJob | null = body?.job ?? null;
    if (!job) return [];
    const proposals = await getJson("/api/proposals")
      .then((found) => (Array.isArray(found?.proposals) ? found.proposals : []))
      .catch(() => []);
    const chosen = projectLinks(job, proposals as LinkedProposal[]);
    return [
      ...(chosen.opportunityId
        ? [
            {
              href: opportunityHref(chosen.opportunityId),
              text: "Customer's opportunity",
            },
          ]
        : []),
      ...(chosen.proposalId
        ? [
            {
              href: proposalHref(chosen.proposalId),
              text: "Proposal and contract",
            },
          ]
        : []),
    ];
  }, projectId);
  return <RelatedRecords links={links} className="panel operations-section" />;
}
