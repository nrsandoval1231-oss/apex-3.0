// When an opportunity's estimate is read-only: only after a customer contract for one of
// its proposals has been executed. A won stage alone does not lock it (staff can set Won
// by hand, and a voided contract leaves the stage at Won). Display rule only: server
// authorization is unchanged.

export type LockProposal = { id: string; opportunityId: string };

/** The state of each proposal's contract, by proposal id ("executed", "voided", …). */
export type ContractStates = ReadonlyMap<string, string>;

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
