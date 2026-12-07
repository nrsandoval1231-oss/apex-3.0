import { describe, expect, it } from "vitest";
import type { Money } from "../../../packages/domain/src/proposal";
import {
  BillingScheduleFormError,
  milestoneHeading,
  milestoneKindLabel,
  DEFAULT_TERM_ROWS,
  parseDollarsToMinor,
  parsePercentToBps,
  previewBillingSchedule,
  toBillingTerms,
  type BillingTermRow,
} from "./billing-schedule-form";

const USD_TOTAL: Money = { currency: "USD", amountMinor: 1_000_000 };

function row(overrides: Partial<BillingTermRow>): BillingTermRow {
  return {
    id: "term-1",
    label: "Progress",
    kind: "progress",
    basis: "percent",
    value: "100",
    trigger: "substantial-completion",
    ...overrides,
  };
}

describe("milestoneHeading", () => {
  it("shows the kind only when it adds something", () => {
    expect(milestoneHeading("Deposit", "Deposit")).toBe("Deposit");
    expect(milestoneHeading(" deposit ", "Deposit")).toBe(" deposit ");
    expect(milestoneHeading("Start of work", "Deposit")).toBe(
      "Start of work · Deposit",
    );
  });
  it("matches the kind as a whole word only", () => {
    expect(milestoneHeading("Finalization", "Final")).toBe(
      "Finalization · Final",
    );
    expect(milestoneHeading("Final walkthrough", "Final")).toBe(
      "Final walkthrough",
    );
  });
  it("does not repeat the kind after a change-order label", () => {
    expect(
      milestoneHeading("Change order #1", milestoneKindLabel("change-order")),
    ).toBe("Change order #1");
  });
});

describe("milestoneKindLabel", () => {
  it("never shows a raw stored kind", () => {
    expect(milestoneKindLabel("deposit")).toBe("Deposit");
    expect(milestoneKindLabel("change-order")).toBe("Change order");
    expect(milestoneKindLabel("some-new-kind")).toBe("Some new kind");
  });
});

describe("parseDollarsToMinor", () => {
  it.each([
    ["0", 0],
    ["1", 100],
    ["0.05", 5],
    ["0.5", 50],
    ["12.34", 1234],
    ["1234.56", 123456],
    [" 12.34 ", 1234],
    ["00012.30", 1230],
  ])("parses %s into %i cents", (value, expected) => {
    expect(parseDollarsToMinor(value)).toBe(expected);
  });

  it.each([
    ["an empty string", ""],
    ["only whitespace", "   "],
    ["a negative amount", "-1.00"],
    ["a leading decimal point", ".50"],
    ["three decimal places", "1.234"],
    ["a trailing decimal point", "1."],
    ["thousands separators", "1,000.00"],
    ["currency symbols", "$10.00"],
    ["exponent notation", "1e3"],
    ["non-numeric text", "ten"],
  ])("rejects %s", (_label, value) => {
    expect(() => parseDollarsToMinor(value)).toThrow(BillingScheduleFormError);
  });

  it("rejects an amount beyond the safe integer range", () => {
    expect(() => parseDollarsToMinor("90071992547410.00")).toThrow(
      BillingScheduleFormError,
    );
  });

  it("parses the largest exact cents amount", () => {
    // 90_071_992_547_409.91 is Number.MAX_SAFE_INTEGER cents.
    expect(parseDollarsToMinor("90071992547409.91")).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });
});

describe("parsePercentToBps", () => {
  it.each([
    ["0", 0],
    ["1", 100],
    ["30", 3000],
    ["30.5", 3050],
    ["33.33", 3333],
    ["100", 10000],
    ["100.00", 10000],
    [" 40 ", 4000],
  ])("parses %s into %i basis points", (value, expected) => {
    expect(parsePercentToBps(value)).toBe(expected);
  });

  it.each([
    ["an empty string", ""],
    ["a negative percent", "-10"],
    ["a leading decimal point", ".5"],
    ["three decimal places", "30.123"],
    ["more than 100 percent", "100.01"],
    ["a large percent", "101"],
    ["non-numeric text", "thirty"],
  ])("rejects %s", (_label, value) => {
    expect(() => parsePercentToBps(value)).toThrow(BillingScheduleFormError);
  });
});

describe("toBillingTerms", () => {
  it("maps the default rows to percent terms totalling 100 percent", () => {
    const terms = toBillingTerms(DEFAULT_TERM_ROWS);
    expect(terms).toHaveLength(3);
    expect(terms.map((term) => term.id)).toEqual([
      "deposit",
      "progress",
      "final",
    ]);
    expect(
      terms.map((term) =>
        term.basis.type === "percent" ? term.basis.bps : -1,
      ),
    ).toEqual([3000, 4000, 3000]);
    expect(terms[0]?.trigger).toEqual({ type: "contract-executed" });
    expect(terms[1]?.trigger).toEqual({ type: "substantial-completion" });
  });

  it("maps a fixed-dollar row to exact minor units", () => {
    const terms = toBillingTerms([
      row({ id: "fixed", basis: "fixed", value: "250.75" }),
    ]);
    expect(terms[0]?.basis).toEqual({ type: "fixed", amountMinor: 25075 });
  });

  it("trims the label and keeps the declared kind", () => {
    const terms = toBillingTerms([
      row({ id: "final", label: "  Final payment  ", kind: "final" }),
    ]);
    expect(terms[0]?.label).toBe("Final payment");
    expect(terms[0]?.kind).toBe("final");
  });

  it("rejects an empty schedule", () => {
    expect(() => toBillingTerms([])).toThrow(BillingScheduleFormError);
  });

  it("rejects more than twenty terms", () => {
    const rows = Array.from({ length: 21 }, (_value, index) =>
      row({ id: `term-${index + 1}` }),
    );
    expect(() => toBillingTerms(rows)).toThrow(BillingScheduleFormError);
  });

  it("accepts exactly twenty terms", () => {
    const rows = Array.from({ length: 20 }, (_value, index) =>
      row({ id: `term-${index + 1}` }),
    );
    expect(toBillingTerms(rows)).toHaveLength(20);
  });

  it("rejects duplicate term ids", () => {
    expect(() =>
      toBillingTerms([row({ id: "same" }), row({ id: "same" })]),
    ).toThrow(BillingScheduleFormError);
  });

  it("rejects an empty label", () => {
    expect(() => toBillingTerms([row({ label: "   " })])).toThrow(
      BillingScheduleFormError,
    );
  });

  it("rejects an unknown basis", () => {
    expect(() =>
      toBillingTerms([row({ basis: "royalty" as BillingTermRow["basis"] })]),
    ).toThrow(BillingScheduleFormError);
  });

  it("rejects an unknown trigger", () => {
    expect(() =>
      toBillingTerms([
        row({ trigger: "on-delivery" as BillingTermRow["trigger"] }),
      ]),
    ).toThrow(BillingScheduleFormError);
  });

  it("surfaces a bad percent value as the term error", () => {
    expect(() => toBillingTerms([row({ value: "ten" })])).toThrow(
      BillingScheduleFormError,
    );
  });
});

describe("previewBillingSchedule", () => {
  it("sums the default schedule exactly to the contract total", () => {
    const preview = previewBillingSchedule(DEFAULT_TERM_ROWS, USD_TOTAL);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.totalMinor).toBe(USD_TOTAL.amountMinor);
    expect(preview.milestones.map((m) => m.amount.amountMinor)).toEqual([
      300000, 400000, 300000,
    ]);
    expect(preview.milestones.map((m) => m.amount.currency)).toEqual([
      "USD",
      "USD",
      "USD",
    ]);
  });

  it("allocates leftover cents deterministically", () => {
    const preview = previewBillingSchedule(DEFAULT_TERM_ROWS, {
      currency: "USD",
      amountMinor: 100001,
    });
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.totalMinor).toBe(100001);
    expect(preview.milestones.map((m) => m.amount.amountMinor)).toEqual([
      30000, 40001, 30000,
    ]);
  });

  it("surfaces the domain error when percent terms do not total 10000 bps", () => {
    const rows = [
      row({ id: "deposit", kind: "deposit", value: "30" }),
      row({ id: "progress", value: "40" }),
      row({ id: "final", kind: "final", value: "20" }),
    ];
    const preview = previewBillingSchedule(rows, USD_TOTAL);
    expect(preview.ok).toBe(false);
    if (preview.ok) throw new Error("expected an invalid schedule");
    expect(preview.error).toContain("10000 basis points");
  });

  it("surfaces the domain error when the deposit is not first", () => {
    const rows = [
      row({ id: "progress", value: "70" }),
      row({ id: "deposit", kind: "deposit", value: "30" }),
      row({ id: "final", kind: "final", value: "0" }),
    ];
    const preview = previewBillingSchedule(rows, USD_TOTAL);
    expect(preview.ok).toBe(false);
    if (preview.ok) throw new Error("expected an invalid schedule");
    expect(preview.error).toContain("must be first");
  });

  it("surfaces the domain error when fixed amounts exceed the total", () => {
    const rows = [
      row({ id: "fixed", basis: "fixed", value: "20000.00" }),
      row({ id: "final", kind: "final", value: "100" }),
    ];
    const preview = previewBillingSchedule(rows, USD_TOTAL);
    expect(preview.ok).toBe(false);
    if (preview.ok) throw new Error("expected an invalid schedule");
    expect(preview.error).toContain("exceed the contract total");
  });

  it("surfaces a parser error for an unparsable row value", () => {
    const preview = previewBillingSchedule(
      [row({ value: "not-a-number" })],
      USD_TOTAL,
    );
    expect(preview.ok).toBe(false);
    if (preview.ok) throw new Error("expected an invalid schedule");
    expect(preview.error).toContain("Percent");
  });
});
