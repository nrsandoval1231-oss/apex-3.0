import { describe, expect, it } from "vitest";
import {
  bpsFromPercent,
  centsFromDollars,
  dollarsFromCents,
  formatCents,
  percentFromBps,
} from "./estimate-form";

describe("estimate form conversions", () => {
  it("parses dollars exactly, without floating point", () => {
    expect(centsFromDollars("12")).toBe(1200);
    expect(centsFromDollars("12.5")).toBe(1250);
    expect(centsFromDollars("0.07")).toBe(7);
    expect(centsFromDollars("1,234.56")).toBe(123456);
    expect(centsFromDollars(" 4250.00 ")).toBe(425000);
    // 19.99 x 100 is 1998.9999999999998 in doubles; the text path is exact
    expect(centsFromDollars("19.99")).toBe(1999);
    expect(centsFromDollars("0.29")).toBe(29);
  });
  it("rejects anything that is not exact money", () => {
    for (const bad of [
      "",
      "abc",
      "-5",
      "1.234",
      "1,23",
      "1e3",
      ".5",
      "5.",
      "$5",
      "123456789012",
      "1,2345",
    ])
      expect(centsFromDollars(bad), bad).toBeNull();
  });
  it("formats cents back to dollars", () => {
    expect(dollarsFromCents(123456)).toBe("1234.56");
    expect(dollarsFromCents(7)).toBe("0.07");
    expect(formatCents(428157300)).toBe("$4,281,573.00");
    expect(formatCents(5)).toBe("$0.05");
  });
  it("converts percent to integer basis points and back", () => {
    expect(bpsFromPercent("15")).toBe(1500);
    expect(bpsFromPercent("12.75")).toBe(1275);
    expect(bpsFromPercent("0.5")).toBe(50);
    expect(bpsFromPercent("100")).toBe(10000);
    for (const bad of ["", "-1", "12.345", "1,5", "abc"])
      expect(bpsFromPercent(bad), bad).toBeNull();
    expect(percentFromBps(1500)).toBe("15");
    expect(percentFromBps(1275)).toBe("12.75");
    expect(percentFromBps(50)).toBe("0.5");
  });
});
