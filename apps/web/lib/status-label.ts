// Display wording for stored status values ("on_hold", "customer-review"). Display only:
// the stored value never changes.

/** "in_progress" reads "In progress"; "on hold" reads "On hold". */
export function statusLabel(value: string): string {
  const spaced = value.replaceAll(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}
