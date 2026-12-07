// When an opportunity's estimate is read-only: only after a customer contract for one of
// its proposals has been executed. A won stage alone does not lock it (staff can set Won
// by hand, and a voided contract leaves the stage at Won). Display rule only: server
// authorization is unchanged.

export type LockProposal = { id: string; opportunityId: string };

/** The state of each proposal's contract, by proposal id ("executed", "voided", …). */
export type ContractStates = ReadonlyMap<string, string>;

/** GET /api/contracts returns at most this many rows, newest first. */
export const CONTRACT_LIST_CAP = 100;

/**
 * Folds the contract list (newest first) into what is known. The newest row of a proposal
 * wins, so an older voided contract never hides a newer executed one, and a state the
 * contract panel already reported (`reported`) is never overwritten by the list.
 */
export function mergeContractStates(
  previous: ContractStates,
  rows: readonly { proposalId?: unknown; state?: unknown }[],
  reported: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const next = new Map(previous);
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row.proposalId !== "string" || typeof row.state !== "string")
      continue;
    if (seen.has(row.proposalId)) continue;
    seen.add(row.proposalId);
    if (!reported.has(row.proposalId)) next.set(row.proposalId, row.state);
  }
  return next;
}

/**
 * Whether the lock might still apply but is not known yet: sources are loading, or the
 * opportunity has a proposal whose contract state has not been answered (the check is
 * pending or failed, or the list hit its cap without naming that proposal). An
 * opportunity with no proposals is never held up.
 */
export function isLockUnknown(input: {
  opportunityId: string;
  sourcesLoaded: boolean;
  proposals: readonly LockProposal[];
  contracts: ContractStates;
  contractsStatus: "loading" | "ready" | "failed";
  contractsTruncated: boolean;
}): boolean {
  if (!input.opportunityId) return false;
  if (!input.sourcesLoaded) return true;
  const own = input.proposals.filter(
    (proposal) => proposal.opportunityId === input.opportunityId,
  );
  if (!own.length) return false;
  if (input.contractsStatus !== "ready") return true;
  return (
    input.contractsTruncated &&
    own.some((proposal) => !input.contracts.has(proposal.id))
  );
}

export function isEstimateLocked(input: {
  opportunityId: string;
  proposals: readonly LockProposal[];
  contracts: ContractStates;
}): boolean {
  if (!input.opportunityId) return false;
  return input.proposals.some(
    (proposal) =>
      proposal.opportunityId === input.opportunityId &&
      input.contracts.get(proposal.id) === "executed",
  );
}
