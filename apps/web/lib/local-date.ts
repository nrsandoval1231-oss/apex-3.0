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
