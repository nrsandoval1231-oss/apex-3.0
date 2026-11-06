import { describe, expect, it } from "vitest";
import { activity, demoToday, events, opportunities, projects } from "./demo";

describe("central demonstration data", () => {
  it("has stable unique IDs and balanced record links", () => {
    expect(new Set(opportunities.map((item) => item.id)).size).toBe(6);
    expect(new Set(projects.map((item) => item.id)).size).toBe(4);
    expect(
      events.every((event) => event.date.match(/^2026-(11|12)-\d{2}$/)),
    ).toBe(true);
    const recordIds = new Set(
      [...opportunities, ...projects].map((item) => item.id),
    );
    expect(events.every((event) => recordIds.has(event.recordId))).toBe(true);
    expect(activity.every((item) => recordIds.has(item.recordId))).toBe(true);
    expect(activity.every((item) => item.date <= demoToday)).toBe(true);
  });

  it("keeps follow-up and milestone dates synchronized with their source record", () => {
    for (const opportunity of opportunities) {
      expect(
        events.find((event) => event.recordId === opportunity.id)?.date,
      ).toBe(opportunity.followUp);
    }
    for (const project of projects) {
      expect(events.find((event) => event.recordId === project.id)?.date).toBe(
        project.milestoneDate,
      );
    }
  });
});
