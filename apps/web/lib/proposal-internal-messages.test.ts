import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessProposalReadiness } from "../../../packages/domain/src/proposal";
import {
  customerTextProblems,
  generatedInternalMessages,
  INTERNAL_MESSAGES,
  validSnapshot,
} from "./proposal-test-support";
import { proposalComparisonPrice } from "./proposal-comparison";
import { PROPOSAL_TO_BE_CONFIRMED } from "./proposal-labels";

describe("internal messages never reach a homeowner", () => {
  it("finds them by running the real code on bad inputs, including the ones a hand list missed", () => {
    expect(
      assessProposalReadiness(validSnapshot(), "contract-ready", true).state,
    ).toBe("Ready");
    const generated = generatedInternalMessages();
    for (const message of [
      "The pool design is not complete yet.",
      "The quantities are not complete yet.",
      "The price is not complete yet.",
      "The prices are not complete yet.",
      "No priced cost lines have been entered yet.",
      "Depth profile must be continuous.",
      "Depth profile lengths must equal the design length.",
      "The selected design revision does not match its pinned source reference.",
      "Takeoff quantity evidence does not match the selected design revision.",
      "BOM quantity evidence does not match the selected takeoff revision.",
      "An allowance has no qualification yet. Complete it before contract-ready generation.",
      "Some allowance lines are not included in the customer estimate. Confirm the contractual allowance treatment before contract-ready generation.",
      "Some tax lines are not included in the customer estimate. Confirm the contractual tax treatment before contract-ready generation.",
      "Link the project property so the proposal names the site.",
    ])
      expect(generated, message).toContain(message);
    expect(generated.length).toBeGreaterThan(25);
  });

  it("flags every one of them, and the literals the modules contain", () => {
    expect(INTERNAL_MESSAGES.length).toBeGreaterThanOrEqual(
      generatedInternalMessages().length,
    );
    for (const message of INTERNAL_MESSAGES)
      expect(
        customerTextProblems(`Hello. ${message} Bye.`),
        message,
      ).not.toEqual([]);
    // The provide-verified-direct-costs text lives in a source adapter, not in the domain.
    expect(INTERNAL_MESSAGES).toContain(
      "Provide verified direct costs, separate allowances, currency and project-specific contractual fee terms.",
    );
  });

  it("keeps the customer document builder from reading any issue, notice or receipt message", () => {
    const source = readFileSync(
      `${process.cwd()}/lib/server/proposals.ts`,
      "utf8",
    );
    const start = source.indexOf("function customerDocument(");
    const body = source.slice(
      start,
      source.indexOf("export async function generateProposal"),
    );
    for (const forbidden of [
      ".issues",
      "notices",
      "validationReceipt",
      ".reason",
    ])
      expect(body, forbidden).not.toContain(forbidden);
  });
});

describe("version comparison price", () => {
  it("shows the total with its cautions, and to be confirmed when a version has no price", () => {
    expect(
      proposalComparisonPrice({
        currency: "USD",
        totalMinor: 143000,
        notes: ["Taxes are not included in this estimate."],
      }),
    ).toEqual({
      total: "Estimated total: USD 1,430.00",
      notes: ["Taxes are not included in this estimate."],
    });
    expect(
      proposalComparisonPrice({ currency: "USD", totalMinor: 100 }).notes,
    ).toEqual([]);
    expect(proposalComparisonPrice(null)).toEqual({
      total: PROPOSAL_TO_BE_CONFIRMED,
      notes: [],
    });
  });
});
