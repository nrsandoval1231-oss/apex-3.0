// Cross-links between an opportunity, its proposal and the project built from it. Built
// only from what GET /api/proposals and GET /api/jobs already return: a proposal names its
// opportunity, a job names its proposal and project.

export type LinkedProposal = {
  id: string;
  opportunityId: string;
  status: string;
};
export type LinkedJob = {
  proposalId: string;
  project: { id: string; name: string };
};

export const proposalHref = (proposalId: string) =>
  `/proposal-studio?id=${encodeURIComponent(proposalId)}`;
export const opportunityHref = (opportunityId: string) =>
  `/opportunities/${encodeURIComponent(opportunityId)}`;
export const projectHref = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}`;

/**
 * The records an opportunity leads to. `proposals` are this opportunity's, newest first.
 * The proposal that became a project wins, then an accepted one, then the newest.
 */
export function opportunityLinks(
  proposals: readonly LinkedProposal[],
  jobs: readonly LinkedJob[],
): { proposalId: string | null; project: LinkedJob["project"] | null } {
  const withJob = proposals.find((proposal) =>
    jobs.some((job) => job.proposalId === proposal.id),
  );
  const chosen =
    withJob ??
    proposals.find((proposal) => proposal.status === "accepted") ??
    proposals[0];
  const job = chosen && jobs.find((entry) => entry.proposalId === chosen.id);
  return { proposalId: chosen?.id ?? null, project: job?.project ?? null };
}

/** The proposal and opportunity a project came from, given its job. */
export function projectLinks(
  job: Pick<LinkedJob, "proposalId"> | null,
  proposals: readonly LinkedProposal[],
): { proposalId: string | null; opportunityId: string | null } {
  if (!job) return { proposalId: null, opportunityId: null };
  const proposal = proposals.find((entry) => entry.id === job.proposalId);
  return {
    proposalId: job.proposalId,
    opportunityId: proposal?.opportunityId ?? null,
  };
}
