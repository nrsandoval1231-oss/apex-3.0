import { ProposalInputError } from "../../../packages/domain/src/proposal";
/** Exact two-decimal display shared by customer comparison, HTML and PDF. */
export function formatProposalMoney(
  amountMinor: number,
  currency: string,
): string {
  if (
    !Number.isSafeInteger(amountMinor) ||
    !["USD", "CAD", "EUR", "GBP"].includes(currency)
  )
    throw new ProposalInputError("Unsupported customer money");
  const signed = BigInt(amountMinor);
  const sign = signed < BigInt(0) ? "-" : "";
  const amount = signed < BigInt(0) ? -signed : signed;
  const whole = (amount / BigInt(100))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${sign}${whole}.${(amount % BigInt(100)).toString().padStart(2, "0")}`;
}
