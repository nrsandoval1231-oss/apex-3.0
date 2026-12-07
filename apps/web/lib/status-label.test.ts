import { describe, expect, it } from "vitest";
import { statusLabel } from "./status-label";

describe("statusLabel", () => {
  it("turns stored values into sentence case", () => {
    expect(statusLabel("accepted")).toBe("Accepted");
    expect(statusLabel("on_hold")).toBe("On hold");
    expect(statusLabel("in_progress")).toBe("In progress");
    expect(statusLabel("customer-review")).toBe("Customer review");
    expect(statusLabel("change-order")).toBe("Change order");
    expect(statusLabel("")).toBe("");
  });
});
