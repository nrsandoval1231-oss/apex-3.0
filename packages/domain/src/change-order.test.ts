import { describe, it, expect } from "vitest";
import type { Money } from "./proposal";
import {
  ChangeOrderError,
  calculateChangeOrderDelta,
  canOpenChangeOrder,
  changeOrderContentHash,
  editDraftChangeOrder,
  nextChangeOrderSequence,
  revisedContractTotal,
  transitionChangeOrder,
  type ChangeOrder,
  type ChangeOrderLine,
  type ChangeOrderState,
} from "./change-order";

const CONTRACT_HASH = "a".repeat(64);
const COMPUTED_HASH = "b".repeat(64);

function usd(amountMinor: number): Money {
  return { currency: "USD", amountMinor };
}

function line(
  id: string,
  kind: "add" | "credit",
  amountMinor: number,
  description = `Line ${id}`,
): ChangeOrderLine {
  return { id, description, kind, amount: usd(amountMinor) };
}

function makeChangeOrder(overrides: Partial<ChangeOrder> = {}): ChangeOrder {
  return {
    id: "co-1",
    contractId: "contract-9",
    contractContentHash: CONTRACT_HASH,
    sequence: 1,
    state: "draft",
    reason: "Add spa",
    lines: [line("l1", "add", 250000)],
    createdBy: "creator-1",
    approvedBy: null,
    selfApproved: false,
    customerAcceptance: null,
    ...overrides,
  };
}

function inState(state: ChangeOrderState): ChangeOrder {
  return makeChangeOrder({
    state,
    approvedBy: ["approved", "customer-accepted"].includes(state)
      ? "approver-1"
      : null,
  });
}

describe("canOpenChangeOrder", () => {
  it("allows change orders only for executed contracts", () => {
    expect(canOpenChangeOrder("executed")).toBe(true);
  });

  it("rejects pending-signature and voided contracts", () => {
    expect(canOpenChangeOrder("pending-signature")).toBe(false);
    expect(canOpenChangeOrder("voided")).toBe(false);
  });

  it("throws for an undocumented contract state", () => {
    expect(() => canOpenChangeOrder("draft" as never)).toThrow(
      ChangeOrderError,
    );
  });
});

describe("nextChangeOrderSequence", () => {
  it("starts at 1 when there are no change orders", () => {
    expect(nextChangeOrderSequence([])).toBe(1);
  });

  it("returns max + 1", () => {
    expect(nextChangeOrderSequence([1])).toBe(2);
    expect(nextChangeOrderSequence([2, 5, 4])).toBe(6);
    expect(nextChangeOrderSequence([1, 2, 3])).toBe(4);
  });

  it("accepts non-contiguous sequences", () => {
    expect(nextChangeOrderSequence([7])).toBe(8);
  });

  it("rejects duplicate sequences", () => {
    expect(() => nextChangeOrderSequence([1, 1])).toThrow(ChangeOrderError);
  });

  it("rejects non-positive, fractional and unsafe sequences", () => {
    expect(() => nextChangeOrderSequence([0])).toThrow(ChangeOrderError);
    expect(() => nextChangeOrderSequence([-1])).toThrow(ChangeOrderError);
    expect(() => nextChangeOrderSequence([1.5])).toThrow(ChangeOrderError);
    expect(() => nextChangeOrderSequence([Number.NaN])).toThrow(
      ChangeOrderError,
    );
    expect(() => nextChangeOrderSequence([Number.MAX_SAFE_INTEGER])).toThrow(
      ChangeOrderError,
    );
  });

  it("rejects a non-list input", () => {
    expect(() => nextChangeOrderSequence(null as never)).toThrow(
      ChangeOrderError,
    );
  });
});

describe("calculateChangeOrderDelta", () => {
  it("adds additions", () => {
    expect(
      calculateChangeOrderDelta([line("l1", "add", 250000)], "USD"),
    ).toEqual(usd(250000));
  });

  it("subtracts credits from additions", () => {
    expect(
      calculateChangeOrderDelta(
        [line("l1", "add", 250000), line("l2", "credit", 50000)],
        "USD",
      ),
    ).toEqual(usd(200000));
  });

  it("returns a negative delta when credits dominate", () => {
    expect(
      calculateChangeOrderDelta(
        [line("l1", "add", 1000), line("l2", "credit", 4000)],
        "USD",
      ),
    ).toEqual(usd(-3000));
  });

  it("supports the 1 and 100 line boundaries", () => {
    expect(calculateChangeOrderDelta([line("l1", "add", 1)], "USD")).toEqual(
      usd(1),
    );
    const many = Array.from({ length: 100 }, (_, index) =>
      line(`l${index}`, "add", 100),
    );
    expect(calculateChangeOrderDelta(many, "USD")).toEqual(usd(10000));
  });

  it("rejects zero lines and more than 100 lines", () => {
    expect(() => calculateChangeOrderDelta([], "USD")).toThrow(
      ChangeOrderError,
    );
    const tooMany = Array.from({ length: 101 }, (_, index) =>
      line(`l${index}`, "add", 100),
    );
    expect(() => calculateChangeOrderDelta(tooMany, "USD")).toThrow(
      ChangeOrderError,
    );
  });

  it("rejects duplicate line identities", () => {
    expect(() =>
      calculateChangeOrderDelta(
        [line("l1", "add", 100), line("l1", "credit", 50)],
        "USD",
      ),
    ).toThrow(ChangeOrderError);
  });

  it("requires non-empty descriptions of at most 500 characters", () => {
    expect(() =>
      calculateChangeOrderDelta([line("l1", "add", 100, "")], "USD"),
    ).toThrow(ChangeOrderError);
    expect(() =>
      calculateChangeOrderDelta([line("l1", "add", 100, "   ")], "USD"),
    ).toThrow(ChangeOrderError);
    expect(
      calculateChangeOrderDelta(
        [line("l1", "add", 100, "x".repeat(500))],
        "USD",
      ),
    ).toEqual(usd(100));
    expect(() =>
      calculateChangeOrderDelta(
        [line("l1", "add", 100, "x".repeat(501))],
        "USD",
      ),
    ).toThrow(ChangeOrderError);
  });

  it("rejects line amounts that are not positive safe integers", () => {
    for (const amount of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() =>
        calculateChangeOrderDelta([line("l1", "add", amount)], "USD"),
      ).toThrow(ChangeOrderError);
  });

  it("rejects a line currency that differs from the change-order currency", () => {
    expect(() =>
      calculateChangeOrderDelta(
        [
          {
            id: "l1",
            description: "Spa",
            kind: "add",
            amount: { currency: "CAD", amountMinor: 100 },
          },
        ],
        "USD",
      ),
    ).toThrow(ChangeOrderError);
  });

  it("rejects mixed currencies across lines", () => {
    expect(() =>
      calculateChangeOrderDelta(
        [
          line("l1", "add", 100),
          {
            id: "l2",
            description: "Credit",
            kind: "credit",
            amount: { currency: "CAD", amountMinor: 10 },
          },
        ],
        "CAD",
      ),
    ).toThrow(ChangeOrderError);
  });

  it("rejects an unsupported currency", () => {
    expect(() =>
      calculateChangeOrderDelta([line("l1", "add", 100)], "JPY" as never),
    ).toThrow(ChangeOrderError);
  });

  it("rejects an invalid line kind", () => {
    expect(() =>
      calculateChangeOrderDelta(
        [{ ...line("l1", "add", 100), kind: "discount" as never }],
        "USD",
      ),
    ).toThrow(ChangeOrderError);
  });

  it("rejects a zero net delta", () => {
    expect(() =>
      calculateChangeOrderDelta(
        [line("l1", "add", 500), line("l2", "credit", 500)],
        "USD",
      ),
    ).toThrow(ChangeOrderError);
  });

  it("throws ChangeOrderError, which extends RangeError", () => {
    const error = (() => {
      try {
        calculateChangeOrderDelta([], "USD");
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(ChangeOrderError);
    expect(error).toBeInstanceOf(RangeError);
    expect((error as ChangeOrderError).name).toBe("ChangeOrderError");
  });
});

describe("changeOrderContentHash", () => {
  const fixture = makeChangeOrder({
    lines: [
      line("l1", "add", 250000, "Spa"),
      line("l2", "credit", 50000, "Credit bench"),
    ],
  });

  it("hashes the canonical change-order content", async () => {
    await expect(changeOrderContentHash(fixture)).resolves.toBe(
      "20c13aa6515af95116e7574bd15afcb3249ee017e6a3eba2114d3e41566b21cb",
    );
  });

  it("returns a stable lowercase sha256 hex digest", async () => {
    const hash = await changeOrderContentHash(fixture);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await changeOrderContentHash(fixture)).toBe(hash);
  });

  it("changes when the reason changes", async () => {
    const other = await changeOrderContentHash({
      ...fixture,
      reason: "Add spa and heater",
    });
    expect(other).not.toBe(await changeOrderContentHash(fixture));
  });

  it("changes when a line changes", async () => {
    const other = await changeOrderContentHash({
      ...fixture,
      lines: [line("l1", "add", 250001, "Spa")],
    });
    expect(other).not.toBe(await changeOrderContentHash(fixture));
  });

  it("ignores workflow fields that are not part of the signed content", async () => {
    const accepted = await changeOrderContentHash({
      ...fixture,
      state: "customer-accepted",
      approvedBy: "approver-1",
    });
    expect(accepted).toBe(await changeOrderContentHash(fixture));
  });

  it("rejects malformed change orders", async () => {
    await expect(
      changeOrderContentHash({ ...fixture, sequence: 0 }),
    ).rejects.toThrow(ChangeOrderError);
    await expect(
      changeOrderContentHash({ ...fixture, contractContentHash: "nope" }),
    ).rejects.toThrow(ChangeOrderError);
    await expect(
      changeOrderContentHash({ ...fixture, lines: [] }),
    ).rejects.toThrow(ChangeOrderError);
  });
});

describe("transitionChangeOrder", () => {
  it("lets the creator submit a draft for internal review", () => {
    const next = transitionChangeOrder(makeChangeOrder(), "internal-review", {
      actorId: "creator-1",
      actorRole: "sales",
      now: "2026-11-28T12:00:00Z",
    });
    expect(next.state).toBe("internal-review");
    expect(next.approvedBy).toBeNull();
    expect(next).not.toBe(makeChangeOrder());
    expect(next.id).toBe("co-1");
  });

  it("lets an estimator or manager submit someone else's draft", () => {
    for (const actorRole of ["estimator", "owner", "admin"] as const)
      expect(
        transitionChangeOrder(makeChangeOrder(), "internal-review", {
          actorId: "someone-else",
          actorRole,
          now: "2026-11-28T12:00:00Z",
        }).state,
      ).toBe("internal-review");
  });

  it("refuses unrelated or customer actors submitting a draft", () => {
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "internal-review", {
        actorId: "sales-2",
        actorRole: "sales",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "internal-review", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
  });

  it("approves only with an owner/admin who is not the creator", () => {
    const approved = transitionChangeOrder(
      inState("internal-review"),
      "approved",
      {
        actorId: "approver-1",
        actorRole: "admin",
        now: "2026-11-28T12:00:00Z",
      },
    );
    expect(approved.state).toBe("approved");
    expect(approved.approvedBy).toBe("approver-1");
  });

  it("lets a workspace administrator self-approve and records it", () => {
    const approved = transitionChangeOrder(
      inState("internal-review"),
      "approved",
      {
        actorId: "creator-1",
        actorRole: "owner",
        now: "2026-11-28T12:00:00Z",
      },
    );
    expect(approved.state).toBe("approved");
    expect(approved.approvedBy).toBe("creator-1");
    expect(approved.selfApproved).toBe(true);
  });

  it("never lets a manager approve their own change order", () => {
    expect(() =>
      transitionChangeOrder(inState("internal-review"), "approved", {
        actorId: "creator-1",
        actorRole: "admin",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(
      "Separation of duties: the change-order creator cannot approve it.",
    );
  });

  it("does not flag an approval by someone other than the creator", () => {
    for (const actorRole of ["owner", "admin"] as const) {
      const approved = transitionChangeOrder(
        inState("internal-review"),
        "approved",
        {
          actorId: "approver-1",
          actorRole,
          now: "2026-11-28T12:00:00Z",
        },
      );
      expect(approved.selfApproved).toBe(false);
    }
  });

  it("compares trimmed identities so padding cannot bypass separation of duties", () => {
    expect(() =>
      transitionChangeOrder(
        makeChangeOrder({ state: "internal-review", createdBy: "alice" }),
        "approved",
        {
          actorId: "alice ",
          actorRole: "admin",
          now: "2026-11-28T12:00:00Z",
        },
      ),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(
        makeChangeOrder({ state: "internal-review", createdBy: "alice " }),
        "approved",
        {
          actorId: " alice",
          actorRole: "admin",
          now: "2026-11-28T12:00:00Z",
        },
      ),
    ).toThrow(ChangeOrderError);
  });

  it("rejects empty or whitespace actor identities", () => {
    for (const actorId of ["", "   "])
      expect(() =>
        transitionChangeOrder(makeChangeOrder(), "internal-review", {
          actorId,
          actorRole: "owner",
          now: "2026-11-28T12:00:00Z",
        }),
      ).toThrow(ChangeOrderError);
  });

  it("refuses approval by a non-manager", () => {
    for (const actorRole of ["estimator", "office", "sales", "field"] as const)
      expect(() =>
        transitionChangeOrder(inState("internal-review"), "approved", {
          actorId: "approver-1",
          actorRole,
          now: "2026-11-28T12:00:00Z",
        }),
      ).toThrow(ChangeOrderError);
  });

  it("sends an internal-review change order back to draft", () => {
    expect(
      transitionChangeOrder(inState("internal-review"), "draft", {
        actorId: "office-1",
        actorRole: "office",
        now: "2026-11-28T12:00:00Z",
      }).state,
    ).toBe("draft");
  });

  it("rejects from internal review", () => {
    expect(
      transitionChangeOrder(inState("internal-review"), "rejected", {
        actorId: "approver-1",
        actorRole: "admin",
        now: "2026-11-28T12:00:00Z",
      }).state,
    ).toBe("rejected");
  });

  it("refuses customer actors sending back or rejecting internal review", () => {
    for (const to of ["draft", "rejected"] as const)
      expect(() =>
        transitionChangeOrder(inState("internal-review"), to, {
          actorId: "customer-1",
          actorRole: "customer",
          now: "2026-11-28T12:00:00Z",
        }),
      ).toThrow(ChangeOrderError);
  });

  it("records customer acceptance that matches the computed hash", () => {
    const accepted = transitionChangeOrder(
      inState("approved"),
      "customer-accepted",
      {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
        customerAcceptance: {
          signerName: "Dana Homeowner",
          acceptedAt: "2026-11-28T11:59:00Z",
          contentHash: COMPUTED_HASH,
        },
      },
    );
    expect(accepted.state).toBe("customer-accepted");
    expect(accepted.customerAcceptance).toEqual({
      signerName: "Dana Homeowner",
      acceptedAt: "2026-11-28T11:59:00Z",
      contentHash: COMPUTED_HASH,
    });
    expect(accepted.approvedBy).toBe("approver-1");
  });

  it("requires acceptance evidence for customer acceptance", () => {
    expect(() =>
      transitionChangeOrder(inState("approved"), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
      }),
    ).toThrow(ChangeOrderError);
  });

  it("refuses acceptance whose hash differs from the computed content", () => {
    expect(() =>
      transitionChangeOrder(inState("approved"), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
        customerAcceptance: {
          signerName: "Dana Homeowner",
          acceptedAt: "2026-11-28T11:59:00Z",
          contentHash: "c".repeat(64),
        },
      }),
    ).toThrow(ChangeOrderError);
  });

  it("requires a computed hash from the caller", () => {
    expect(() =>
      transitionChangeOrder(inState("approved"), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        customerAcceptance: {
          signerName: "Dana Homeowner",
          acceptedAt: "2026-11-28T11:59:00Z",
          contentHash: COMPUTED_HASH,
        },
      }),
    ).toThrow(ChangeOrderError);
  });

  it("requires a non-empty signer name and a valid timestamp", () => {
    expect(() =>
      transitionChangeOrder(inState("approved"), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
        customerAcceptance: {
          signerName: "  ",
          acceptedAt: "2026-11-28T11:59:00Z",
          contentHash: COMPUTED_HASH,
        },
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(inState("approved"), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
        customerAcceptance: {
          signerName: "Dana Homeowner",
          acceptedAt: "yesterday",
          contentHash: COMPUTED_HASH,
        },
      }),
    ).toThrow(ChangeOrderError);
  });

  it("rejects acceptance recorded after the transition time", () => {
    expect(() =>
      transitionChangeOrder(inState("approved"), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
        customerAcceptance: {
          signerName: "Dana Homeowner",
          acceptedAt: "2026-11-28T12:00:01Z",
          contentHash: COMPUTED_HASH,
        },
      }),
    ).toThrow(ChangeOrderError);
  });

  it("rejects customer acceptance of a zero net change", () => {
    expect(() =>
      transitionChangeOrder(
        makeChangeOrder({
          state: "approved",
          approvedBy: "approver-1",
          lines: [line("l1", "add", 500), line("l2", "credit", 500)],
        }),
        "customer-accepted",
        {
          actorId: "customer-1",
          actorRole: "customer",
          now: "2026-11-28T12:00:00Z",
          computedContentHash: COMPUTED_HASH,
          customerAcceptance: {
            signerName: "Dana Homeowner",
            acceptedAt: "2026-11-28T11:59:00Z",
            contentHash: COMPUTED_HASH,
          },
        },
      ),
    ).toThrow(ChangeOrderError);
  });

  it("voids only with owner or admin", () => {
    for (const actorRole of ["owner", "admin"] as const) {
      expect(
        transitionChangeOrder(inState("approved"), "voided", {
          actorId: "approver-2",
          actorRole,
          now: "2026-11-28T12:00:00Z",
        }).state,
      ).toBe("voided");
      expect(
        transitionChangeOrder(makeChangeOrder(), "voided", {
          actorId: "approver-2",
          actorRole,
          now: "2026-11-28T12:00:00Z",
        }).state,
      ).toBe("voided");
    }
    expect(() =>
      transitionChangeOrder(inState("approved"), "voided", {
        actorId: "estimator-1",
        actorRole: "estimator",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
  });

  it("refuses skipping workflow steps", () => {
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "approved", {
        actorId: "approver-1",
        actorRole: "admin",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(inState("approved"), "rejected", {
        actorId: "approver-1",
        actorRole: "admin",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "customer-accepted", {
        actorId: "customer-1",
        actorRole: "customer",
        now: "2026-11-28T12:00:00Z",
        computedContentHash: COMPUTED_HASH,
        customerAcceptance: {
          signerName: "Dana Homeowner",
          acceptedAt: "2026-11-28T11:59:00Z",
          contentHash: COMPUTED_HASH,
        },
      }),
    ).toThrow(ChangeOrderError);
  });

  it("treats accepted, rejected and voided as terminal", () => {
    for (const state of ["customer-accepted", "rejected", "voided"] as const)
      for (const to of ["internal-review", "approved", "voided"] as const)
        expect(() =>
          transitionChangeOrder(inState(state), to, {
            actorId: "approver-1",
            actorRole: "owner",
            now: "2026-11-28T12:00:00Z",
          }),
        ).toThrow(ChangeOrderError);
  });

  it("throws for an undocumented target state", () => {
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "accepted" as never, {
        actorId: "creator-1",
        actorRole: "owner",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
  });

  it("validates the actor identity and timestamp", () => {
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "internal-review", {
        actorId: " ",
        actorRole: "owner",
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "internal-review", {
        actorId: "creator-1",
        actorRole: "owner",
        now: "not-a-time",
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      transitionChangeOrder(makeChangeOrder(), "internal-review", {
        actorId: "creator-1",
        actorRole: "wizard" as never,
        now: "2026-11-28T12:00:00Z",
      }),
    ).toThrow(ChangeOrderError);
  });

  it("never mutates the input change order", () => {
    const original = inState("internal-review");
    const snapshot = JSON.parse(JSON.stringify(original));
    transitionChangeOrder(original, "approved", {
      actorId: "approver-1",
      actorRole: "admin",
      now: "2026-11-28T12:00:00Z",
    });
    expect(original).toEqual(snapshot);
    expect(original.state).toBe("internal-review");
  });
});

describe("editDraftChangeOrder", () => {
  it("edits the reason of a draft", () => {
    expect(
      editDraftChangeOrder(makeChangeOrder(), { reason: "Add spa and cover" })
        .reason,
    ).toBe("Add spa and cover");
  });

  it("replaces the lines of a draft without mutating the input", () => {
    const original = makeChangeOrder();
    const edited = editDraftChangeOrder(original, {
      lines: [line("l2", "credit", 25000)],
    });
    expect(edited.lines).toEqual([line("l2", "credit", 25000)]);
    expect(edited).not.toBe(original);
    expect(original.lines).toHaveLength(1);
  });

  it("keeps untouched fields", () => {
    const edited = editDraftChangeOrder(makeChangeOrder(), {});
    expect(edited).toEqual(makeChangeOrder());
    expect(edited).not.toBe(makeChangeOrder());
  });

  it("refuses edits outside draft", () => {
    for (const state of [
      "internal-review",
      "approved",
      "customer-accepted",
      "rejected",
      "voided",
    ] as const)
      expect(() =>
        editDraftChangeOrder(inState(state), { reason: "New reason" }),
      ).toThrow(ChangeOrderError);
  });

  it("validates the patch contents", () => {
    expect(() =>
      editDraftChangeOrder(makeChangeOrder(), { reason: "  " }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      editDraftChangeOrder(makeChangeOrder(), {
        lines: [line("l1", "add", 100), line("l1", "credit", 100)],
      }),
    ).toThrow(ChangeOrderError);
    expect(() =>
      editDraftChangeOrder(makeChangeOrder(), { lines: [] }),
    ).toThrow(ChangeOrderError);
  });
});

describe("revisedContractTotal", () => {
  const original: Money = usd(1000000);
  const ACCEPTANCE = {
    signerName: "Dana Homeowner",
    acceptedAt: "2026-11-28T11:00:00Z",
    contentHash: COMPUTED_HASH,
  };
  const accepted = (
    lines: readonly ChangeOrderLine[],
    id = "co-accepted",
    sequence = 1,
  ) =>
    makeChangeOrder({
      id,
      sequence,
      state: "customer-accepted",
      customerAcceptance: ACCEPTANCE,
      lines,
    });

  it("returns the original total without accepted change orders", () => {
    expect(revisedContractTotal(original, [])).toEqual(original);
    const ignored = (["approved", "rejected", "voided", "draft"] as const).map(
      (state, index) =>
        makeChangeOrder({ id: `co-${index}`, sequence: index + 1, state }),
    );
    expect(revisedContractTotal(original, ignored)).toEqual(original);
  });

  it("adds accepted additions and credits", () => {
    expect(
      revisedContractTotal(original, [
        accepted([line("l1", "add", 250000)]),
        accepted(
          [line("l1", "add", 10000), line("l2", "credit", 60000)],
          "co-2",
          2,
        ),
      ]),
    ).toEqual(usd(1200000));
  });

  it("rejects a currency mismatch", () => {
    expect(() =>
      revisedContractTotal(original, [
        accepted([
          {
            id: "l1",
            description: "Spa",
            kind: "add",
            amount: { currency: "CAD", amountMinor: 100 },
          },
        ]),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("ignores non-accepted change orders with another currency", () => {
    expect(
      revisedContractTotal(original, [
        makeChangeOrder({
          state: "internal-review",
          lines: [
            {
              id: "l1",
              description: "Spa",
              kind: "add",
              amount: { currency: "CAD", amountMinor: 100 },
            },
          ],
        }),
      ]),
    ).toEqual(original);
  });

  it("keeps the revised total above zero", () => {
    expect(() =>
      revisedContractTotal(usd(1000), [accepted([line("l1", "credit", 1000)])]),
    ).toThrow(ChangeOrderError);
    expect(() =>
      revisedContractTotal(usd(1000), [accepted([line("l1", "credit", 2000)])]),
    ).toThrow(ChangeOrderError);
  });

  it("accepts a total that lands exactly on one minor unit above zero", () => {
    expect(
      revisedContractTotal(usd(1000), [accepted([line("l1", "credit", 999)])]),
    ).toEqual(usd(1));
  });

  it("validates the original total", () => {
    for (const amountMinor of [-1, 1.5, Number.NaN])
      expect(() => revisedContractTotal(usd(amountMinor), [])).toThrow(
        ChangeOrderError,
      );
  });

  it("validates accepted change-order lines", () => {
    expect(
      revisedContractTotal(original, [accepted([line("l1", "add", 100)])]),
    ).toEqual(usd(1000100));
    expect(() =>
      revisedContractTotal(original, [
        accepted([{ ...line("l1", "add", 100), kind: "gift" as never }]),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("rejects a duplicate change-order identity", () => {
    expect(() =>
      revisedContractTotal(original, [
        accepted([line("l1", "add", 100)], "co-dup", 1),
        accepted([line("l1", "add", 100)], "co-dup", 2),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("rejects a duplicate change-order sequence", () => {
    expect(() =>
      revisedContractTotal(original, [
        accepted([line("l1", "add", 100)], "co-a", 1),
        accepted([line("l1", "add", 100)], "co-b", 1),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("rejects a customer-accepted order without acceptance evidence", () => {
    expect(() =>
      revisedContractTotal(original, [
        makeChangeOrder({
          id: "co-no-evidence",
          state: "customer-accepted",
          customerAcceptance: null,
          lines: [line("l1", "add", 100)],
        }),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("rejects change orders from more than one contract", () => {
    expect(() =>
      revisedContractTotal(original, [
        accepted([line("l1", "add", 100)], "co-a", 1),
        makeChangeOrder({
          id: "co-b",
          sequence: 2,
          contractId: "contract-other",
          state: "customer-accepted",
          customerAcceptance: ACCEPTANCE,
          lines: [line("l1", "add", 100)],
        }),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("rejects an accepted change order with a zero net delta", () => {
    expect(() =>
      revisedContractTotal(original, [
        accepted([line("l1", "add", 500), line("l2", "credit", 500)]),
      ]),
    ).toThrow(ChangeOrderError);
  });

  it("rejects a result beyond the safe integer range", () => {
    expect(() =>
      revisedContractTotal(usd(Number.MAX_SAFE_INTEGER), [
        accepted([line("l1", "add", 1)]),
      ]),
    ).toThrow(ChangeOrderError);
  });
});
