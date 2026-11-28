import { describe, expect, it } from "vitest";
import {
  ProposalContractError,
  toContractView,
  type ContractRow,
} from "./proposal-contract";

const digest = "a".repeat(64);

const pending: ContractRow = {
  id: "contract-1",
  state: "pending-signature",
  versionId: "version-1",
  contentHash: digest,
  totalMinor: 123456,
  currency: "USD",
  termsRevision: "standard-v1",
  createdAt: "2026-11-28T14:30:00.000Z",
  executedAt: null,
  voidedAt: null,
  voidReason: null,
  acceptance: null,
};

const accepted = {
  signerName: "Dana Reed",
  signerEmail: "dana@example.test",
  method: "e-sign" as const,
  acceptedAt: "2026-11-28T15:00:00Z",
  evidenceSha256: digest,
};

const executed: ContractRow = {
  ...pending,
  state: "executed",
  executedAt: "2026-11-28T15:05:00Z",
  acceptance: accepted,
};

const voided: ContractRow = {
  ...executed,
  state: "voided",
  voidedAt: "2026-11-29T09:00:00Z",
  voidReason: "Customer signed the wrong property address.",
};

const states = { pending, executed, voided };

describe("toContractView", () => {
  it("maps a pending-signature row with no signer evidence", () => {
    expect(toContractView(pending, 3)).toEqual({
      id: "contract-1",
      state: "pending-signature",
      versionNumber: 3,
      contentHash: digest,
      totalMinor: 123456,
      currency: "USD",
      termsRevision: "standard-v1",
      createdAt: "2026-11-28T14:30:00.000Z",
      signer: null,
      executedAt: null,
      voidedAt: null,
      voidReason: null,
    });
  });

  it("maps an executed row with signer evidence", () => {
    const view = toContractView(executed, 1);
    expect(view.state).toBe("executed");
    expect(view.executedAt).toBe("2026-11-28T15:05:00Z");
    expect(view.voidedAt).toBeNull();
    expect(view.signer).toEqual({
      signerName: "Dana Reed",
      signerEmail: "dana@example.test",
      method: "e-sign",
      acceptedAt: "2026-11-28T15:00:00Z",
      evidenceSha256: digest,
    });
  });

  it("maps a voided row with its reason and time", () => {
    const view = toContractView(voided, 2);
    expect(view.state).toBe("voided");
    expect(view.voidedAt).toBe("2026-11-29T09:00:00Z");
    expect(view.voidReason).toBe("Customer signed the wrong property address.");
    expect(view.signer).not.toBeNull();
  });

  it("accepts a click-accept signer with no email or evidence digest", () => {
    const view = toContractView(
      {
        ...executed,
        acceptance: {
          signerName: "Dana Reed",
          signerEmail: null,
          method: "click-accept",
          acceptedAt: "2026-11-28T15:00:00Z",
          evidenceSha256: null,
        },
      },
      1,
    );
    expect(view.signer).toEqual({
      signerName: "Dana Reed",
      signerEmail: null,
      method: "click-accept",
      acceptedAt: "2026-11-28T15:00:00Z",
      evidenceSha256: null,
    });
  });

  it("accepts every supported currency and the safe-integer boundaries", () => {
    for (const currency of ["USD", "CAD", "EUR", "GBP"])
      expect(toContractView({ ...pending, currency }, 1).currency).toBe(
        currency,
      );
    for (const totalMinor of [0, 1, Number.MAX_SAFE_INTEGER])
      expect(toContractView({ ...pending, totalMinor }, 1).totalMinor).toBe(
        totalMinor,
      );
  });

  it("trims text fields without changing evidence", () => {
    const view = toContractView(
      {
        ...pending,
        id: "  contract-1  ",
        voidReason: null,
        termsRevision: "  standard-v1  ",
      },
      1,
    );
    expect(view.id).toBe("contract-1");
    expect(view.termsRevision).toBe("standard-v1");
  });

  it("accepts the maximum signer name and void reason lengths", () => {
    const view = toContractView(
      {
        ...voided,
        voidReason: "r".repeat(500),
        acceptance: { ...accepted, signerName: "n".repeat(200) },
      },
      1,
    );
    expect(view.signer?.signerName).toHaveLength(200);
    expect(view.voidReason).toHaveLength(500);
  });

  it("throws ProposalContractError, a RangeError, for every rejected row", () => {
    const cases: unknown[] = [
      null,
      undefined,
      "contract",
      [],
      { ...pending, id: "" },
      { ...pending, id: "   " },
      { ...pending, state: "draft" },
      { ...pending, versionId: "" },
      { ...pending, contentHash: "A".repeat(64) },
      { ...pending, contentHash: digest.slice(0, 63) },
      { ...pending, totalMinor: 1.5 },
      { ...pending, totalMinor: Number.NaN },
      { ...pending, totalMinor: Number.MAX_SAFE_INTEGER + 2 },
      { ...pending, totalMinor: "100" },
      { ...pending, currency: "JPY" },
      { ...pending, termsRevision: "" },
      { ...pending, termsRevision: "t".repeat(101) },
      { ...pending, createdAt: "2026-11-28 14:30:00" },
      { ...pending, createdAt: "2026-02-30T00:00:00Z" },
      { ...pending, executedAt: "tomorrow" },
      { ...pending, voidedAt: "2026-11-29T09:00:00" },
      { ...pending, voidReason: "" },
      { ...pending, voidReason: "r".repeat(501) },
      { ...pending, acceptance: {} },
      { ...pending, acceptance: { ...accepted, signerName: "" } },
      {
        ...pending,
        acceptance: { ...accepted, signerName: "n".repeat(201) },
      },
      { ...pending, acceptance: { ...accepted, signerEmail: "  " } },
      {
        ...pending,
        acceptance: { ...accepted, method: "verbal" },
      },
      {
        ...pending,
        acceptance: { ...accepted, acceptedAt: "2026-13-01T00:00:00Z" },
      },
      {
        ...pending,
        acceptance: { ...accepted, evidenceSha256: "abc" },
      },
      {
        ...pending,
        acceptance: { ...accepted, evidenceSha256: "A".repeat(64) },
      },
    ];
    for (const row of cases)
      expect(() => toContractView(row as ContractRow, 1)).toThrow(
        ProposalContractError,
      );
    expect(() => toContractView(pending, 1)).not.toThrow();
  });

  it("rejects a version number that is not a positive safe integer", () => {
    for (const versionNumber of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.MAX_SAFE_INTEGER + 2,
    ])
      expect(() => toContractView(pending, versionNumber)).toThrow(
        ProposalContractError,
      );
    expect(() => toContractView(pending, 1)).not.toThrow();
  });

  it("exposes an error name that identifies the module", () => {
    try {
      toContractView(states.pending, 0);
    } catch (cause) {
      expect(cause).toBeInstanceOf(RangeError);
      expect((cause as ProposalContractError).name).toBe(
        "ProposalContractError",
      );
    }
  });
});
