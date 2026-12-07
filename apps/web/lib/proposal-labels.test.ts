import { describe, expect, it } from "vitest";
import { ACKNOWLEDGMENT_NOTICE } from "./proposal-labels";

describe("homeowner acknowledgment notice", () => {
  it("leads warmly and keeps the not-a-contract disclaimer", () => {
    expect(ACKNOWLEDGMENT_NOTICE.startsWith("Thank you")).toBe(true);
    expect(ACKNOWLEDGMENT_NOTICE).toContain("follow up");
    expect(ACKNOWLEDGMENT_NOTICE).toContain(
      "Acknowledgment recorded for this proposal version.",
    );
    expect(
      ACKNOWLEDGMENT_NOTICE.endsWith(
        "No construction contract has been signed.",
      ),
    ).toBe(true);
  });
});
