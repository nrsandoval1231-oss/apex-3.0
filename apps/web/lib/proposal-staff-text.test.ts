import { describe, expect, it } from "vitest";
import { issueText, readinessText } from "./proposal-staff-text";

describe("proposal staff wording", () => {
  it("says what each readiness means", () => {
    expect(readinessText("Ready")).toBe("Contract-ready");
    expect(readinessText("ready")).toBe("Contract-ready");
    expect(readinessText("Preliminary")).toBe(
      "Preliminary, not contract-ready",
    );
    expect(readinessText("blocked")).toBe("Blocked");
    expect(readinessText("something-else")).toBe("something-else");
  });

  it("explains an unconfirmed or out-of-date source in words, not codes", () => {
    expect(
      issueText({
        code: "takeoff-unverified",
        message: "takeoff source requires explicit verification.",
      }),
    ).toBe(
      "Not confirmed yet: the quantities (takeoff). Complete and confirm it in the estimate, then generate a new version.",
    );
    expect(
      issueText({
        code: "pricing-expired",
        message: "pricing source is outside its effective dates.",
      }),
    ).toMatch(/^The price list is outside its effective dates\./);
  });

  it("shows any other message exactly as recorded", () => {
    const issue = {
      code: "site-missing",
      message: "Link the project property so the proposal names the site.",
    };
    expect(issueText(issue)).toBe(issue.message);
    expect(
      issueText({ code: "design-unavailable", message: "No design linked." }),
    ).toBe("No design linked.");
  });
});
