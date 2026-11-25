/**
 * Calendar-day keys (YYYY-MM-DD) in the viewer's local time zone.
 *
 * "Today", overdue and due-today judgements use the viewer's own calendar
 * day, never the UTC day: for a Texas business the UTC date rolls over around
 * 6-7pm local time, which would flag work due today as overdue. Client views
 * and browser tests take "today" from here so they agree with the calendar.
 */
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Shift a YYYY-MM-DD key by whole calendar days (time-zone independent). */
export function shiftDateKey(key: string, days: number): string {
  const date = new Date(`${key}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * A datetime-local input value ("YYYY-MM-DDTHH:mm[:ss]", the viewer's local
 * time) as an ISO 8601 UTC instant, or null when it is not a real local time
 * (malformed, out of range, or skipped by a daylight-saving change).
 */
export function localDateTimeToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
    value,
  );
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match
    .slice(1)
    .map((part) => Number(part ?? 0));
  const date = new Date(year, month - 1, day, hour, minute, second);
  const roundTrips =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute &&
    date.getSeconds() === second;
  return roundTrips ? date.toISOString() : null;
}
