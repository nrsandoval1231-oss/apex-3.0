import { describe, expect, it } from "vitest";
import { isEstimateLocked } from "./estimate-lock";

const proposals = [
  { id: "p-a", opportunityId: "opp-a" },
  { id: "p-b", opportunityId: "opp-b" },
];
const lock = (opportunityId: string, contracts: [string, string][]) =>
  isEstimateLocked({
    opportunityId,
    proposals,
    contracts: new Map(contracts),
  });

describe("isEstimateLocked", () => {
  it("locks an opportunity whose proposal has an executed contract", () => {
    expect(lock("opp-a", [["p-a", "executed"]])).toBe(true);
  });
  it("does not lock another opportunity because of a proposal selected earlier", () => {
    expect(lock("opp-b", [["p-a", "executed"]])).toBe(false);
  });
  it("does not lock for a voided or unsigned contract", () => {
    expect(lock("opp-a", [["p-a", "voided"]])).toBe(false);
    expect(lock("opp-a", [["p-a", "pending-signature"]])).toBe(false);
  });
  it("does not lock a manually won opportunity with no contract", () => {
    expect(lock("opp-a", [])).toBe(false);
  });
  it("does not lock when no opportunity is chosen", () => {
    expect(lock("", [["p-a", "executed"]])).toBe(false);
  });
});
