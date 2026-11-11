import { expect, it } from "vitest";
import { formatProposalMoney } from "./proposal-money";
it("preserves the last cent at the supported safe integer boundary", () => {
  expect(formatProposalMoney(Number.MAX_SAFE_INTEGER, "USD")).toBe("USD 90,071,992,547,409.91");
  expect(formatProposalMoney(1, "CAD")).toBe("CAD 0.01");
  expect(() => formatProposalMoney(0.5, "USD")).toThrow();
});
