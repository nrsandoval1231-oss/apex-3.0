import { describe, expect, it } from "vitest";
import { formatStaffDate, formatStaffDateTime } from "./staff-time";

describe("formatStaffDate", () => {
  it("shows the local day of an instant", () => {
    expect(formatStaffDate("2026-12-08T03:30:00Z", "America/Chicago")).toBe(
      "Dec 7, 2026",
    );
    expect(formatStaffDate("nope")).toBe("Unknown date");
  });
});

describe("formatStaffDateTime", () => {
  it("shows local time with a short zone", () => {
    expect(formatStaffDateTime("2026-12-07T13:48:19Z", "America/Chicago")).toBe(
      "Dec 7, 2026, 7:48 AM CST",
    );
    expect(formatStaffDateTime("2026-07-07T13:48:19Z", "America/Chicago")).toBe(
      "Jul 7, 2026, 8:48 AM CDT",
    );
  });
  it("labels UTC the same way", () => {
    expect(formatStaffDateTime("2026-12-07T13:48:00Z", "UTC")).toBe(
      "Dec 7, 2026, 1:48 PM UTC",
    );
  });
  it("does not throw on an unreadable value", () => {
    expect(formatStaffDateTime("not a date")).toBe("Unknown time");
  });
});
