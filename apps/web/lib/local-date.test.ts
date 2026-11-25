import { afterEach, describe, expect, it, vi } from "vitest";
import { localDateKey, shiftDateKey } from "./local-date";

describe("local calendar-day keys", () => {
  afterEach(() => vi.useRealTimers());

  it("uses the local calendar day, not the UTC day", () => {
    // 11:30pm local is already the next UTC day in every US time zone.
    const lateEvening = new Date(2026, 10, 24, 23, 30);
    expect(localDateKey(lateEvening)).toBe("2026-11-24");
    vi.useFakeTimers();
    vi.setSystemTime(lateEvening);
    expect(localDateKey()).toBe("2026-11-24");
  });

  it("keeps a Texas evening on the Texas calendar day", () => {
    const previous = process.env.TZ;
    process.env.TZ = "America/Chicago";
    try {
      // 7:30pm CST on Nov 24 is 01:30 UTC on Nov 25.
      const instant = new Date("2026-11-25T01:30:00Z");
      expect(instant.toISOString().slice(0, 10)).toBe("2026-11-25");
      expect(localDateKey(instant)).toBe("2026-11-24");
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it("pads single-digit months and days", () => {
    expect(localDateKey(new Date(2026, 0, 5, 0, 0))).toBe("2026-01-05");
  });

  it("shifts keys across month and year boundaries", () => {
    expect(shiftDateKey("2026-12-30", 3)).toBe("2027-01-02");
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDateKey("2026-03-08", 7)).toBe("2026-03-15");
  });
});
