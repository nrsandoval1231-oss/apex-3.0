import { afterEach, describe, expect, it, vi } from "vitest";
import { localDateKey, localDateTimeToIso, shiftDateKey } from "./local-date";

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

  it("converts datetime-local values to ISO instants and rejects invalid ones", () => {
    const previous = process.env.TZ;
    process.env.TZ = "America/Chicago";
    try {
      expect(localDateTimeToIso("2026-11-24T19:30")).toBe(
        "2026-11-25T01:30:00.000Z",
      );
      expect(localDateTimeToIso("2026-07-04T09:15:30")).toBe(
        "2026-07-04T14:15:30.000Z",
      );
      for (const invalid of [
        "",
        "tomorrow",
        "2026-11-24",
        "2026-02-30T10:00",
        "2026-11-24T24:00",
        "2026-11-24T10:60",
        // Out-of-range seconds must not roll over into the next minute.
        "2026-11-24T10:00:60",
        "2026-11-24T10:00:99",
        // 2:30am does not exist on the spring-forward day in Chicago.
        "2026-03-08T02:30",
      ])
        expect(localDateTimeToIso(invalid)).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it("shifts keys across month and year boundaries", () => {
    expect(shiftDateKey("2026-12-30", 3)).toBe("2027-01-02");
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDateKey("2026-03-08", 7)).toBe("2026-03-15");
  });
});
