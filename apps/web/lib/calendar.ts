export type CalendarEvent = {
  id: string;
  title: string;
  date: string;
  time: string;
  kind: "milestone" | "task" | "follow-up" | "consultation";
  recordId: string;
  description: string;
};

export type CalendarMode = "month" | "week";

/** Parse a date-only value in local time, avoiding UTC date shifts. */
export function parseCalendarDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

export function resolveInitialDate(
  value: string | undefined,
  fallback: string,
): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const date = parseCalendarDate(value);
  return formatCalendarDate(date) === value ? value : fallback;
}

export function formatCalendarDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function startOfWeek(date: Date): Date {
  const start = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    12,
  );
  start.setDate(start.getDate() - start.getDay());
  return start;
}

export function getMonthGrid(date: Date): Date[] {
  const first = new Date(date.getFullYear(), date.getMonth(), 1, 12);
  const start = startOfWeek(first);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0, 12);
  const end = new Date(last.getFullYear(), last.getMonth(), last.getDate(), 12);
  end.setDate(end.getDate() + (6 - end.getDay()));
  const days: Date[] = [];
  for (
    const cursor = new Date(start);
    cursor <= end;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    days.push(new Date(cursor));
  }
  return days;
}

export function getWeekDays(date: Date): Date[] {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(day.getDate() + index);
    return day;
  });
}

export function shiftCalendarDate(
  date: Date,
  mode: CalendarMode,
  amount: number,
): Date {
  if (mode === "month") {
    const targetMonth = new Date(
      date.getFullYear(),
      date.getMonth() + amount,
      1,
      12,
    );
    const finalDay = new Date(
      targetMonth.getFullYear(),
      targetMonth.getMonth() + 1,
      0,
      12,
    ).getDate();
    return new Date(
      targetMonth.getFullYear(),
      targetMonth.getMonth(),
      Math.min(date.getDate(), finalDay),
      12,
    );
  }
  const shifted = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    12,
  );
  shifted.setDate(shifted.getDate() + amount * 7);
  return shifted;
}

export function eventsForDate(
  events: CalendarEvent[],
  date: Date,
): CalendarEvent[] {
  const key = formatCalendarDate(date);
  return events
    .filter((event) => event.date === key)
    .sort((a, b) => a.time.localeCompare(b.time));
}

export function getRecordHref(
  event: Pick<CalendarEvent, "kind" | "recordId">,
): string {
  if (event.kind === "task") return `/tasks/${event.recordId}`;
  return event.kind === "milestone"
    ? `/projects/${event.recordId}`
    : // Consultations and follow-ups belong to an opportunity.
      `/opportunities/${event.recordId}`;
}

/** Words for each kind of event, shared by the agenda, the dialog and the summary. */
export const calendarKindLabels: Readonly<
  Record<CalendarEvent["kind"], { name: string; open: string }>
> = {
  milestone: { name: "Project milestone", open: "Open project" },
  task: { name: "Project task", open: "Open task" },
  consultation: { name: "Consultation", open: "Open opportunity" },
  "follow-up": { name: "Follow-up", open: "Open opportunity" },
};
