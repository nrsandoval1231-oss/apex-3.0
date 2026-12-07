import { describe, expect, it } from "vitest";
import type { ChangeOrderState } from "../../../packages/domain/src/change-order";
import {
  allowedChangeOrderActions,
  BillingPanel,
  BillingPanelInputError,
  formatMinorSigned,
  milestoneNumberLabel,
} from "./billing-panel";

describe("formatMinorSigned", () => {
  it("formats zero without a sign", () => {
    expect(formatMinorSigned(0, "USD")).toBe("$0.00");
  });

  it("shows an explicit plus for positive amounts", () => {
    expect(formatMinorSigned(123456, "USD")).toBe("+$1,234.56");
  });

  it("shows a minus for credits", () => {
    expect(formatMinorSigned(-250000, "EUR")).toBe("-€2,500.00");
  });

  it("keeps sub-dollar values in integer cents", () => {
    expect(formatMinorSigned(5, "USD")).toBe("+$0.05");
    expect(formatMinorSigned(99, "USD")).toBe("+$0.99");
    expect(formatMinorSigned(100, "USD")).toBe("+$1.00");
    expect(formatMinorSigned(-1, "USD")).toBe("-$0.01");
  });

  it("treats negative zero as zero", () => {
    expect(formatMinorSigned(-0, "USD")).toBe("$0.00");
  });

  it("formats every supported currency with its own symbol", () => {
    for (const currency of ["USD", "CAD", "EUR", "GBP"] as const) {
      const formatted = formatMinorSigned(100, currency);
      expect(formatted).toContain("+");
      expect(formatted).toContain("1.00");
    }
  });

  it("handles the largest safe integer", () => {
    expect(formatMinorSigned(Number.MAX_SAFE_INTEGER, "USD")).toContain("+");
    expect(formatMinorSigned(-Number.MAX_SAFE_INTEGER, "USD")).toContain("-");
  });

  it("handles the most negative safe integer", () => {
    expect(formatMinorSigned(Number.MIN_SAFE_INTEGER, "USD")).toBe(
      "-$90,071,992,547,409.91",
    );
  });

  it.each([
    ["a fractional number", 1.5],
    ["NaN", Number.NaN],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["an unsafe integer", Number.MAX_SAFE_INTEGER + 1],
    ["a non-number", "100" as unknown as number],
  ])("rejects %s as an amount", (_label, value) => {
    expect(() => formatMinorSigned(value, "USD")).toThrow(
      BillingPanelInputError,
    );
    expect(() => formatMinorSigned(value, "USD")).toThrow(RangeError);
    expect(() => formatMinorSigned(value, "USD")).toThrow(/safe integer/);
  });

  it("rejects an unsupported currency", () => {
    expect(() => formatMinorSigned(100, "JPY" as never)).toThrow(
      BillingPanelInputError,
    );
    expect(() => formatMinorSigned(100, "JPY" as never)).toThrow(/currency/);
  });

  it("uses a range error with a specific name", () => {
    try {
      formatMinorSigned(1.5, "USD");
      expect.unreachable("expected a rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError);
      expect((error as BillingPanelInputError).name).toBe(
        "BillingPanelInputError",
      );
    }
  });
});

describe("BillingPanel", () => {
  it("exports a client component function", () => {
    expect(typeof BillingPanel).toBe("function");
  });
});

describe("allowedChangeOrderActions", () => {
  it("allows draft to move to internal review or voided", () => {
    expect(allowedChangeOrderActions("draft")).toEqual([
      "internal-review",
      "voided",
    ]);
  });

  it("allows internal review to be approved, sent back to draft, or rejected", () => {
    expect(allowedChangeOrderActions("internal-review")).toEqual([
      "approved",
      "draft",
      "rejected",
    ]);
  });

  it("allows approved orders to be customer-accepted or voided", () => {
    expect(allowedChangeOrderActions("approved")).toEqual([
      "customer-accepted",
      "voided",
    ]);
  });

  it.each(["customer-accepted", "rejected", "voided"] as const)(
    "treats %s as terminal",
    (state) => {
      expect(allowedChangeOrderActions(state)).toEqual([]);
    },
  );

  it("covers every documented state", () => {
    const states: readonly ChangeOrderState[] = [
      "draft",
      "internal-review",
      "approved",
      "customer-accepted",
      "rejected",
      "voided",
    ];
    for (const state of states)
      expect(() => allowedChangeOrderActions(state)).not.toThrow();
  });

  it("returns a mutable copy so callers cannot corrupt the rules", () => {
    const first = allowedChangeOrderActions("draft");
    first.push("approved");
    first.splice(0, first.length);
    expect(allowedChangeOrderActions("draft")).toEqual([
      "internal-review",
      "voided",
    ]);
  });

  it("rejects an undocumented state", () => {
    expect(() => allowedChangeOrderActions("archived" as never)).toThrow(
      BillingPanelInputError,
    );
    expect(() => allowedChangeOrderActions("archived" as never)).toThrow(
      /change-order state/,
    );
  });
});

describe("milestoneNumberLabel", () => {
  it("numbers scheduled milestones with a hash", () => {
    expect(milestoneNumberLabel("deposit", 1)).toBe("#1");
    expect(milestoneNumberLabel("final", 3)).toBe("#3");
  });

  it("reads change-order milestones as CO n, not #1001", () => {
    expect(milestoneNumberLabel("change-order", 1001)).toBe("CO 1");
    expect(milestoneNumberLabel("change-order", 1012)).toBe("CO 12");
  });
});
