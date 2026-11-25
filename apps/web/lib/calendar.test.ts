import { describe, expect, it } from "vitest";
import {
  eventsForDate,
  formatCalendarDate,
  getMonthGrid,
  getRecordHref,
  getWeekDays,
  parseCalendarDate,
  resolveInitialDate,
  shiftCalendarDate,
  startOfWeek,
  type CalendarEvent,
} from "./calendar";

// Fictional calendar fixture; the day under test holds events out of time order.
const demoToday = "2026-11-05";
const fixtureEvent = (
  id: string,
  date: string,
  time: string,
  kind: CalendarEvent["kind"],
  recordId: string,
): CalendarEvent => ({
  id,
  title: `Fixture ${id}`,
  date,
  time,
  kind,
  recordId,
  description: "Fictional calendar fixture.",
});
const events: CalendarEvent[] = [
  fixtureEvent("ev-op-001", demoToday, "10:00", "follow-up", "op-001"),
  fixtureEvent("ev-task-001", demoToday, "08:30", "task", "task-001"),
  fixtureEvent("ev-pr-003", demoToday, "09:00", "milestone", "pr-003"),
  fixtureEvent("ev-pr-001", "2026-11-06", "09:00", "milestone", "pr-001"),
  fixtureEvent("ev-op-002", "2026-11-06", "10:00", "follow-up", "op-002"),
  fixtureEvent("ev-review", "2026-12-15", "13:30", "milestone", "pr-002"),
];

describe("calendar date helpers", () => {
  it("keeps date-only strings on their stated local calendar day", () => {
    const date = parseCalendarDate("2026-11-05");
    expect(formatCalendarDate(date)).toBe("2026-11-05");
    expect(date.getHours()).toBe(12);
  });

  it("accepts valid date deep links and safely falls back for malformed or impossible dates", () => {
    expect(resolveInitialDate("2026-12-03", demoToday)).toBe("2026-12-03");
    expect(resolveInitialDate(undefined, demoToday)).toBe(demoToday);
    expect(resolveInitialDate("2026-2-03", demoToday)).toBe(demoToday);
    expect(resolveInitialDate("2026-02-30", demoToday)).toBe(demoToday);
  });

  it("moves across month and year boundaries without overflowing into the next month", () => {
    expect(
      formatCalendarDate(
        shiftCalendarDate(parseCalendarDate("2026-12-31"), "month", 1),
      ),
    ).toBe("2027-01-31");
    expect(
      formatCalendarDate(
        shiftCalendarDate(parseCalendarDate("2027-01-31"), "month", 1),
      ),
    ).toBe("2027-02-28");
    expect(
      formatCalendarDate(
        shiftCalendarDate(parseCalendarDate("2026-01-01"), "month", -1),
      ),
    ).toBe("2025-12-01");
  });

  it("uses Sunday as the start of a week and returns seven consecutive dates", () => {
    const week = getWeekDays(parseCalendarDate("2026-11-05"));
    expect(week.map(formatCalendarDate)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
    ]);
    expect(
      formatCalendarDate(startOfWeek(parseCalendarDate("2026-11-01"))),
    ).toBe("2026-11-01");
  });

  it("fills complete Sunday-to-Saturday month rows across year boundaries", () => {
    const december = getMonthGrid(parseCalendarDate("2026-12-15"));
    expect(formatCalendarDate(december[0])).toBe("2026-11-29");
    expect(formatCalendarDate(december.at(-1)!)).toBe("2027-01-02");
    expect(december.length % 7).toBe(0);
    expect(december.at(-1)!.getDay()).toBe(6);
  });

  it("shows only events on the selected date in time order with routes to their records", () => {
    const selected = eventsForDate(events, parseCalendarDate(demoToday));
    expect(selected.map((event) => event.time)).toEqual([
      "08:30",
      "09:00",
      "10:00",
    ]);
    expect(getRecordHref(selected[0])).toBe("/tasks/task-001");
    expect(
      getRecordHref(selected.find((event) => event.kind === "follow-up")!),
    ).toBe("/opportunities/op-001");
    const projectEvents = eventsForDate(
      events,
      parseCalendarDate("2026-11-06"),
    );
    expect(
      getRecordHref(projectEvents.find((event) => event.kind === "milestone")!),
    ).toBe("/projects/pr-001");
    expect(eventsForDate(events, parseCalendarDate("2026-11-30"))).toEqual([]);
  });
});
