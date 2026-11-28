import { describe, expect, it } from "vitest";
import { canCreateProject, canMutateProject } from "./lifecycle.js";
import type { ProposalWorkflowState } from "./proposal.js";

describe("lifecycle invariants", () => {
  it("requires an accepted proposal and an executed contract", () => {
    expect(
      canCreateProject({
        proposalState: "accepted",
        contractState: "executed",
      }),
    ).toBe(true);
  });

  it("rejects an accepted proposal without an executed contract", () => {
    expect(
      canCreateProject({
        proposalState: "accepted",
        contractState: "pending-signature",
      }),
    ).toBe(false);
    expect(
      canCreateProject({ proposalState: "accepted", contractState: "voided" }),
    ).toBe(false);
  });

  it("rejects an executed contract without an accepted proposal", () => {
    const nonAccepted: ProposalWorkflowState[] = [
      "draft",
      "internal-review",
      "approved",
      "shared",
      "customer-review",
      "revision-requested",
      "declined",
      "expired",
      "superseded",
    ];
    for (const proposalState of nonAccepted) {
      expect(
        canCreateProject({ proposalState, contractState: "executed" }),
      ).toBe(false);
    }
  });

  it("makes completed, closed, and cancelled records read-only", () => {
    expect(canMutateProject("active")).toBe(true);
    expect(canMutateProject("on-hold")).toBe(true);
    expect(canMutateProject("complete")).toBe(false);
    expect(canMutateProject("closed")).toBe(false);
    expect(canMutateProject("cancelled")).toBe(false);
  });
});
