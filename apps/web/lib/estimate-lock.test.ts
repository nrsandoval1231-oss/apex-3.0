import { describe, expect, it } from "vitest";
import {
  isEstimateLocked,
  isLockUnknown,
  mergeContractStates,
} from "./estimate-lock";

describe("mergeContractStates", () => {
  it("lets the newest contract win over an older voided one", () => {
    // The list is newest first: executed, then the voided one it replaced.
    const merged = mergeContractStates(new Map(), [
      { proposalId: "p-a", state: "executed" },
      { proposalId: "p-a", state: "voided" },
    ]);
    expect(merged.get("p-a")).toBe("executed");
    expect(
      isEstimateLocked({
        opportunityId: "opp-a",
        proposals: [{ id: "p-a", opportunityId: "opp-a" }],
        contracts: merged,
      }),
    ).toBe(true);
  });
  it("never overwrites a state the contract panel reported", () => {
    const merged = mergeContractStates(
      new Map([["p-a", "voided"]]),
      [{ proposalId: "p-a", state: "executed" }],
      new Set(["p-a"]),
    );
    expect(merged.get("p-a")).toBe("voided");
  });
  it("keeps what it already knew about other proposals", () => {
    const merged = mergeContractStates(new Map([["p-x", "executed"]]), [
      { proposalId: "p-a", state: "pending-signature" },
      { state: "executed" },
    ]);
    expect([...merged.entries()]).toEqual([
      ["p-x", "executed"],
      ["p-a", "pending-signature"],
    ]);
  });
});

describe("isLockUnknown", () => {
  const base = {
    opportunityId: "opp-a",
    sourcesLoaded: true,
    proposals: [{ id: "p-a", opportunityId: "opp-a" }],
    contracts: new Map<string, string>(),
    contractsStatus: "ready" as const,
    contractsTruncated: false,
  };
  it("is known once the contracts answered", () => {
    expect(isLockUnknown(base)).toBe(false);
  });
  it("is unknown while the sources or contracts are loading or failed", () => {
    expect(isLockUnknown({ ...base, sourcesLoaded: false })).toBe(true);
    expect(isLockUnknown({ ...base, contractsStatus: "loading" })).toBe(true);
    expect(isLockUnknown({ ...base, contractsStatus: "failed" })).toBe(true);
  });
  it("never holds up an opportunity with no proposals", () => {
    expect(
      isLockUnknown({
        ...base,
        proposals: [{ id: "p-b", opportunityId: "opp-b" }],
        contractsStatus: "failed",
      }),
    ).toBe(false);
  });
  it("is unknown for a proposal missing from a capped list", () => {
    expect(isLockUnknown({ ...base, contractsTruncated: true })).toBe(true);
    expect(
      isLockUnknown({
        ...base,
        contractsTruncated: true,
        contracts: new Map([["p-a", "pending-signature"]]),
      }),
    ).toBe(false);
  });
});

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
