import { expect, it } from "vitest";
import { formatProposalMoney } from "./proposal-money";
it("preserves the last cent at the supported safe integer boundary", () => {
  expect(formatProposalMoney(Number.MAX_SAFE_INTEGER, "USD")).toBe(
    "USD 90,071,992,547,409.91",
  );
  expect(formatProposalMoney(1, "CAD")).toBe("CAD 0.01");
  expect(() => formatProposalMoney(0.5, "USD")).toThrow();
});
it("formats signed credits exactly, including the safe integer boundary", () => {
  expect(formatProposalMoney(-1000, "USD")).toBe("USD -10.00");
  expect(formatProposalMoney(-1, "GBP")).toBe("GBP -0.01");
  expect(formatProposalMoney(-Number.MAX_SAFE_INTEGER, "EUR")).toBe(
    "EUR -90,071,992,547,409.91",
  );
  expect(formatProposalMoney(-0, "USD")).toBe("USD 0.00");
  expect(() =>
    formatProposalMoney(-Number.MAX_SAFE_INTEGER - 1, "USD"),
  ).toThrow();
});
