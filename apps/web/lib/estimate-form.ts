/** Exact text-to-integer conversions for estimate forms. No floating point, ever. */

/** "1,234.5" or "12" dollars to integer cents; null when it is not exact money. */
export function centsFromDollars(text: string): number | null {
  const value = text.trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.replaceAll(",", "").split(".");
  if (whole.length > 11) return null;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Integer cents to a plain two-decimal dollar string, e.g. 123456 to "1234.56". */
export function dollarsFromCents(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** Display money with grouping, e.g. $1,234.56. */
export function formatCents(cents: number): string {
  const whole = Math.trunc(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${whole}.${String(cents % 100).padStart(2, "0")}`;
}

/** "15" or "12.75" percent to integer basis points (1500, 1275); null otherwise. */
export function bpsFromPercent(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Integer basis points to a percent string, e.g. 1275 to "12.75", 1500 to "15". */
export function percentFromBps(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}
