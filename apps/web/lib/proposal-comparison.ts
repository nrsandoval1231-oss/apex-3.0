import { PROPOSAL_TO_BE_CONFIRMED } from "./proposal-labels";
import { formatProposalMoney } from "./proposal-money";

/**
 * What the version comparison says about one version's price: the total with the cautions
 * its estimate carries, or that the price is still to be confirmed when it has none.
 */
export function proposalComparisonPrice(
  investment: {
    currency: string;
    totalMinor: number;
    notes?: string[];
  } | null,
): { total: string; notes: string[] } {
  return investment
    ? {
        total: `Estimated total: ${formatProposalMoney(investment.totalMinor, investment.currency)}`,
        notes: investment.notes ?? [],
      }
    : { total: PROPOSAL_TO_BE_CONFIRMED, notes: [] };
}
