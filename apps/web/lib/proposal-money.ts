/** Exact two-decimal display shared by customer comparison, HTML and PDF. */
export function formatProposalMoney(amountMinor: number, currency: string): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || !["USD", "CAD", "EUR", "GBP"].includes(currency)) throw new RangeError("Unsupported customer money");
  const amount = BigInt(amountMinor);
  const whole = (amount / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${whole}.${(amount % BigInt(100)).toString().padStart(2, "0")}`;
}
