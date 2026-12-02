import { describe, expect, it } from "vitest";
import type { ChangeOrderState } from "../../../packages/domain/src/change-order";
import {
  allowedChangeOrderActions,
  changeOrderActionLabel,
  changeOrderNeedsConfirmation,
  formatMinorAmount,
  formatMinorSigned,
} from "./billing-panel";
import { mapChangeOrdersResponse } from "./project-billing";

const STATES: readonly ChangeOrderState[] = [
  "draft",
  "internal-review",
  "approved",
  "customer-accepted",
  "rejected",
  "voided",
];

describe("change-order action labels", () => {
  it("names every allowed move for what it does", () => {
    const labels = STATES.flatMap((from) =>
      allowedChangeOrderActions(from).map(
        (to) => `${from}>${to}=${changeOrderActionLabel(from, to)}`,
      ),
    );
    expect(labels).toEqual([
      "draft>internal-review=Send for internal review",
      "draft>voided=Void change order",
      "internal-review>approved=Approve",
      "internal-review>draft=Send back to draft",
      "internal-review>rejected=Reject",
      "approved>customer-accepted=Record customer acceptance",
      "approved>voided=Void change order",
    ]);
  });

  it("refuses a move the workflow does not have", () => {
    expect(() => changeOrderActionLabel("draft", "approved")).toThrow();
  });

  it("asks for confirmation only when the move ends the change order", () => {
    expect(changeOrderNeedsConfirmation("voided")).toBe(true);
    expect(changeOrderNeedsConfirmation("rejected")).toBe(true);
    for (const to of [
      "internal-review",
      "approved",
      "draft",
      "customer-accepted",
    ] as const)
      expect(changeOrderNeedsConfirmation(to)).toBe(false);
  });
});

describe("revised contract total", () => {
  it("has no leading plus while deltas keep their sign", () => {
    expect(formatMinorAmount(1125000, "USD")).toBe("$11,250.00");
    expect(formatMinorSigned(125000, "USD")).toBe("+$1,250.00");
    expect(formatMinorAmount(-5, "USD")).toBe("-$0.05");
  });
});

describe("change-order member names", () => {
  const payload = (extra: Record<string, unknown>) => ({
    changeOrders: [
      {
        id: "co-1",
        sequence: 1,
        state: "approved",
        reason: "Added spa",
        delta: { currency: "USD", amountMinor: 125000 },
        createdBy: "user-1",
        approvedBy: "user-2",
        lockVersion: 3,
        contentHash: "a".repeat(64),
        ...extra,
      },
    ],
    revisedTotal: { currency: "USD", amountMinor: 1125000 },
  });

  it("carries the names the server sent", () => {
    const view = mapChangeOrdersResponse(
      payload({ createdByName: "Mia Manager", approvedByName: "Omar Owner" }),
    );
    expect(view.changeOrders[0]).toMatchObject({
      createdByName: "Mia Manager",
      approvedByName: "Omar Owner",
    });
  });

  it("has no names when the server withheld them", () => {
    const view = mapChangeOrdersResponse(payload({}));
    expect(view.changeOrders[0]?.createdByName).toBeNull();
    expect(view.changeOrders[0]?.approvedByName).toBeNull();
  });
});
