// One way to show an instant to staff: the viewer's local time with a short zone,
// for example "Dec 7, 2026, 7:48 AM CST". Display only; stored instants stay ISO UTC.

/** The staff display for the calendar day of an ISO instant, e.g. "Dec 7, 2026". */
export function formatStaffDate(
  value: string | number | Date,
  timeZone?: string,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.valueOf())) return "Unknown date";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/** The staff display for an ISO instant;`timeZone` is for tests and defaults to the viewer's. */
export function formatStaffDateTime(
  value: string | number | Date,
  timeZone?: string,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.valueOf())) return "Unknown time";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
