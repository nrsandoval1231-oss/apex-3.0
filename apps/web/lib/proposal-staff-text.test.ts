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

  it("rewords the recorded developer-style messages for display only", () => {
    expect(
      issueText({
        code: "design-unavailable",
        message:
          "Select or create a sourced design revision; measured geometry is unavailable.",
      }),
    ).toBe(
      "No design is linked yet, so the measurements aren't confirmed. Link or create a design for this opportunity.",
    );
    for (const message of [
      "Validated construction takeoff integration is unavailable; provide verified quantity evidence.",
      "Versioned BOM integration is unavailable; provide a verified assembly/material schedule.",
      "Material Atelier selections are unavailable; confirm genuine products and provenance.",
      "Effective-dated supplier pricing is unavailable; provide verified quote records.",
    ]) {
      const text = issueText({ message });
      expect(text).not.toMatch(/integration|BOM|Atelier|Effective-dated/);
      expect(text).not.toBe(message);
    }
  });
});
