import { describe, expect, it } from "vitest";
import {
  ContractError,
  assertContractTransition,
  contractEvidenceDigest,
  createContractFromProposal,
  executeContract,
  isContractMutable,
  voidContract,
  type AcceptanceMethod,
  type Contract,
  type CreateContractInput,
  type SignerEvidence,
} from "./contract";
import type { UserRole } from "./lifecycle";

const HASH = "a".repeat(64);
const HASH_B = "b".repeat(64);
const EVIDENCE_HASH = "c".repeat(64);

function input(
  overrides: Partial<CreateContractInput> = {},
): CreateContractInput {
  return {
    id: "contract-1",
    tenantId: "tenant-1",
    customerId: "customer-1",
    propertyId: "property-1",
    createdBy: "user-1",
    createdAt: "2026-01-01T00:00:00Z",
    termsRevision: "terms-2026-01",
    proposalState: "accepted",
    version: {
      id: "version-1",
      proposalId: "proposal-1",
      contentHash: HASH,
      total: { currency: "USD", amountMinor: 123_450 },
    },
    approval: {
      versionId: "version-1",
      contentHash: HASH,
      actorId: "user-1",
      approvedAt: "2025-12-31T23:00:00Z",
    },
    ...overrides,
  };
}

function pending(): Contract {
  return createContractFromProposal(input());
}

function evidence(overrides: Partial<SignerEvidence> = {}): SignerEvidence {
  return {
    signerName: "Jordan Homeowner",
    signerEmail: "jordan@example.com",
    method: "click-accept",
    acceptedAt: "2026-01-02T10:00:00Z",
    contentHash: HASH,
    evidenceSha256: null,
    ipAddress: "203.0.113.7",
    ...overrides,
  };
}

const NOW = "2026-01-02T12:00:00Z";

describe("createContractFromProposal", () => {
  it("creates a pending-signature contract from an accepted proposal", () => {
    const contract = pending();
    expect(contract).toEqual({
      id: "contract-1",
      tenantId: "tenant-1",
      customerId: "customer-1",
      propertyId: "property-1",
      proposalId: "proposal-1",
      versionId: "version-1",
      contentHash: HASH,
      total: { currency: "USD", amountMinor: 123_450 },
      termsRevision: "terms-2026-01",
      state: "pending-signature",
      createdBy: "user-1",
      createdAt: "2026-01-01T00:00:00Z",
      signer: null,
      executedAt: null,
      voidedAt: null,
      voidReason: null,
    });
  });

  it("accepts a millisecond-precision creation timestamp", () => {
    expect(
      createContractFromProposal(
        input({ createdAt: "2026-01-01T00:00:00.123Z" }),
      ).createdAt,
    ).toBe("2026-01-01T00:00:00.123Z");
  });

  it.each([
    "draft",
    "internal-review",
    "approved",
    "shared",
    "customer-review",
    "revision-requested",
    "declined",
    "expired",
    "superseded",
  ] as const)("rejects a proposal in %s state", (proposalState) => {
    expect(() => createContractFromProposal(input({ proposalState }))).toThrow(
      ContractError,
    );
  });

  it("rejects an approval for a different version", () => {
    expect(() =>
      createContractFromProposal(
        input({
          approval: {
            versionId: "version-2",
            contentHash: HASH,
            actorId: "user-1",
            approvedAt: "2025-12-31T23:00:00Z",
          },
        }),
      ),
    ).toThrow(/approved version/i);
  });

  it("rejects an approval with a different content hash", () => {
    expect(() =>
      createContractFromProposal(
        input({
          approval: {
            versionId: "version-1",
            contentHash: HASH_B,
            actorId: "user-1",
            approvedAt: "2025-12-31T23:00:00Z",
          },
        }),
      ),
    ).toThrow(/approved content hash/i);
  });

  it.each([
    "A".repeat(64),
    "a".repeat(63),
    "a".repeat(65),
    `${"a".repeat(63)}g`,
    "",
  ])("rejects an invalid content hash %#", (contentHash) => {
    expect(() =>
      createContractFromProposal(
        input({
          version: {
            id: "version-1",
            proposalId: "proposal-1",
            contentHash,
            total: { currency: "USD", amountMinor: 100 },
          },
        }),
      ),
    ).toThrow(ContractError);
  });

  it.each([
    { currency: "USD" as const, amountMinor: 0 },
    { currency: "USD" as const, amountMinor: -1 },
    { currency: "USD" as const, amountMinor: 10.5 },
    { currency: "USD" as const, amountMinor: Number.MAX_SAFE_INTEGER + 1 },
    { currency: "USD" as const, amountMinor: Number.NaN },
    { currency: "CHF" as unknown as "USD", amountMinor: 100 },
  ])("rejects an invalid total %#", (total) => {
    expect(() =>
      createContractFromProposal(
        input({
          version: {
            id: "version-1",
            proposalId: "proposal-1",
            contentHash: HASH,
            total,
          },
        }),
      ),
    ).toThrow(ContractError);
  });

  it("accepts one minor unit as the minimum total", () => {
    expect(
      createContractFromProposal(
        input({
          version: {
            id: "version-1",
            proposalId: "proposal-1",
            contentHash: HASH,
            total: { currency: "CAD", amountMinor: 1 },
          },
        }),
      ).total,
    ).toEqual({ currency: "CAD", amountMinor: 1 });
  });

  it("rejects an empty or whitespace-only terms revision", () => {
    expect(() =>
      createContractFromProposal(input({ termsRevision: "   " })),
    ).toThrow(ContractError);
  });

  it.each([
    "2026-01-01T00:00:00",
    "2026-01-01T00:00:00+01:00",
    "2026-01-01",
    "not-a-date",
    "2026-13-01T00:00:00Z",
  ])("rejects a non-ISO-UTC creation time %s", (createdAt) => {
    expect(() => createContractFromProposal(input({ createdAt }))).toThrow(
      ContractError,
    );
  });

  it("rejects empty identities", () => {
    expect(() => createContractFromProposal(input({ id: "" }))).toThrow(
      ContractError,
    );
    expect(() => createContractFromProposal(input({ tenantId: " " }))).toThrow(
      ContractError,
    );
    expect(() => createContractFromProposal(input({ createdBy: "" }))).toThrow(
      ContractError,
    );
  });

  it("carries customer and nullable property identity onto the contract", () => {
    expect(pending().customerId).toBe("customer-1");
    expect(pending().propertyId).toBe("property-1");
    expect(
      createContractFromProposal(input({ propertyId: null })).propertyId,
    ).toBeNull();
  });

  it("rejects an empty customer or blank property identity", () => {
    expect(() => createContractFromProposal(input({ customerId: "" }))).toThrow(
      ContractError,
    );
    expect(() =>
      createContractFromProposal(input({ customerId: "   " })),
    ).toThrow(ContractError);
    expect(() => createContractFromProposal(input({ propertyId: "" }))).toThrow(
      ContractError,
    );
    expect(() =>
      createContractFromProposal(input({ propertyId: "   " })),
    ).toThrow(ContractError);
  });

  it("rejects a malformed approval time", () => {
    expect(() =>
      createContractFromProposal(
        input({
          approval: {
            versionId: "version-1",
            contentHash: HASH,
            actorId: "user-1",
            approvedAt: "2025-12-31",
          },
        }),
      ),
    ).toThrow(ContractError);
  });
});

describe("executeContract", () => {
  it("executes with click acceptance and returns a new contract", () => {
    const before = pending();
    const after = executeContract(before, evidence(), NOW);
    expect(after).not.toBe(before);
    expect(after.state).toBe("executed");
    expect(after.executedAt).toBe(NOW);
    expect(after.signer).toEqual({
      signerName: "Jordan Homeowner",
      signerEmail: "jordan@example.com",
      method: "click-accept",
      acceptedAt: "2026-01-02T10:00:00Z",
      contentHash: HASH,
      evidenceSha256: null,
      ipAddress: "203.0.113.7",
    });
    expect(before.state).toBe("pending-signature");
    expect(before.signer).toBeNull();
    expect(before.executedAt).toBeNull();
  });

  it("executes with e-sign when an evidence digest is present", () => {
    const after = executeContract(
      pending(),
      evidence({
        method: "e-sign",
        evidenceSha256: EVIDENCE_HASH,
        ipAddress: null,
      }),
      NOW,
    );
    expect(after.state).toBe("executed");
    expect(after.signer?.evidenceSha256).toBe(EVIDENCE_HASH);
  });

  it("executes with wet-ink upload when an evidence digest is present", () => {
    const after = executeContract(
      pending(),
      evidence({
        method: "wet-ink-upload",
        evidenceSha256: EVIDENCE_HASH,
        ipAddress: null,
        signerEmail: null,
      }),
      NOW,
    );
    expect(after.state).toBe("executed");
    expect(after.signer?.signerEmail).toBeNull();
  });

  it("accepts acceptance exactly at the execution instant", () => {
    expect(() =>
      executeContract(pending(), evidence({ acceptedAt: NOW }), NOW),
    ).not.toThrow();
  });

  it("trims the signer name", () => {
    const after = executeContract(
      pending(),
      evidence({ signerName: "  Jordan Homeowner  " }),
      NOW,
    );
    expect(after.signer?.signerName).toBe("Jordan Homeowner");
  });

  it("accepts a 200-character signer name and rejects 201", () => {
    expect(() =>
      executeContract(
        pending(),
        evidence({ signerName: "n".repeat(200) }),
        NOW,
      ),
    ).not.toThrow();
    expect(() =>
      executeContract(
        pending(),
        evidence({ signerName: "n".repeat(201) }),
        NOW,
      ),
    ).toThrow(ContractError);
  });

  it("rejects a blank signer name", () => {
    expect(() =>
      executeContract(pending(), evidence({ signerName: "   " }), NOW),
    ).toThrow(ContractError);
  });

  it.each(["jordan.example.com", "a@b@c.com", "", "no-at-sign"])(
    "rejects the malformed signer email %s",
    (signerEmail) => {
      expect(() =>
        executeContract(pending(), evidence({ signerEmail }), NOW),
      ).toThrow(ContractError);
    },
  );

  it("rejects a content hash that differs from the contract", () => {
    expect(() =>
      executeContract(pending(), evidence({ contentHash: HASH_B }), NOW),
    ).toThrow(/different proposal version/i);
  });

  it.each(["", "A".repeat(64), "c".repeat(63)])(
    "rejects a malformed evidence digest %#",
    (evidenceSha256) => {
      expect(() =>
        executeContract(
          pending(),
          evidence({ method: "e-sign", evidenceSha256 }),
          NOW,
        ),
      ).toThrow(ContractError);
    },
  );

  it("requires an evidence digest for e-sign and wet-ink upload", () => {
    for (const method of ["e-sign", "wet-ink-upload"] as AcceptanceMethod[])
      expect(() =>
        executeContract(
          pending(),
          evidence({ method, evidenceSha256: null }),
          NOW,
        ),
      ).toThrow(/requires a 64-character evidence digest/i);
  });

  it("treats the recorded-from IP as optional metadata for click acceptance", () => {
    const executed = executeContract(
      pending(),
      evidence({ ipAddress: null }),
      NOW,
    );
    expect(executed.state).toBe("executed");
    expect(executed.signer?.ipAddress).toBeNull();
    expect(() =>
      executeContract(pending(), evidence({ ipAddress: "  " }), NOW),
    ).toThrow(/IP address/i);
  });

  it("rejects acceptance after the execution instant", () => {
    expect(() =>
      executeContract(
        pending(),
        evidence({ acceptedAt: "2026-01-02T12:00:01Z" }),
        NOW,
      ),
    ).toThrow(/cannot be later/i);
  });

  it("carries customer and property identity through execution and voiding", () => {
    const executed = executeContract(pending(), evidence(), NOW);
    expect(executed.customerId).toBe("customer-1");
    expect(executed.propertyId).toBe("property-1");
    const voided = voidContract(executed, {
      actorId: "owner-1",
      actorRole: "owner",
      reason: "Customer withdrew after signing.",
      now: "2026-01-03T09:00:00Z",
    });
    expect(voided.customerId).toBe("customer-1");
    expect(voided.propertyId).toBe("property-1");
  });

  it("rejects an unknown signature method", () => {
    expect(() =>
      executeContract(
        pending(),
        evidence({ method: "verbal" as AcceptanceMethod }),
        NOW,
      ),
    ).toThrow(ContractError);
  });

  it("rejects an invalid execution timestamp", () => {
    expect(() => executeContract(pending(), evidence(), "2026-01-02")).toThrow(
      ContractError,
    );
  });

  it("rejects executing an already executed contract", () => {
    const executed = executeContract(pending(), evidence(), NOW);
    expect(() => executeContract(executed, evidence(), NOW)).toThrow(
      ContractError,
    );
  });

  it("rejects executing a voided contract", () => {
    const voided = voidContract(pending(), {
      actorId: "owner-1",
      actorRole: "owner",
      reason: "Customer withdrew before signing.",
      now: NOW,
    });
    expect(() => executeContract(voided, evidence(), NOW)).toThrow(
      ContractError,
    );
  });
});

describe("voidContract", () => {
  const reason = "Customer withdrew before signing.";

  it("allows an owner to void a pending contract without mutating it", () => {
    const before = pending();
    const after = voidContract(before, {
      actorId: "owner-1",
      actorRole: "owner",
      reason: `  ${reason}  `,
      now: NOW,
    });
    expect(after).not.toBe(before);
    expect(after.state).toBe("voided");
    expect(after.voidedAt).toBe(NOW);
    expect(after.voidReason).toBe(reason);
    expect(before.state).toBe("pending-signature");
    expect(before.voidedAt).toBeNull();
  });

  it("allows an admin to void an executed contract", () => {
    const executed = executeContract(pending(), evidence(), NOW);
    const after = voidContract(executed, {
      actorId: "admin-1",
      actorRole: "admin",
      reason,
      now: "2026-01-03T09:00:00Z",
    });
    expect(after.state).toBe("voided");
    expect(after.executedAt).toBe(NOW);
    expect(after.signer).toEqual(executed.signer);
  });

  it.each(["estimator", "office", "sales", "field", "customer"] as UserRole[])(
    "rejects role %s",
    (actorRole) => {
      expect(() =>
        voidContract(pending(), {
          actorId: "user-1",
          actorRole,
          reason,
          now: NOW,
        }),
      ).toThrow(/owner or administrator/i);
    },
  );

  it("accepts reasons of 10 and 500 characters and rejects 9 and 501", () => {
    const voidWith = (length: number) =>
      voidContract(pending(), {
        actorId: "owner-1",
        actorRole: "owner",
        reason: "r".repeat(length),
        now: NOW,
      });
    expect(voidWith(10).voidReason).toHaveLength(10);
    expect(voidWith(500).voidReason).toHaveLength(500);
    expect(() => voidWith(9)).toThrow(ContractError);
    expect(() => voidWith(501)).toThrow(ContractError);
  });

  it("rejects a reason that is too short after trimming", () => {
    expect(() =>
      voidContract(pending(), {
        actorId: "owner-1",
        actorRole: "owner",
        reason: "   too short   ",
        now: NOW,
      }),
    ).toThrow(ContractError);
  });

  it("rejects voiding a voided contract (terminal state)", () => {
    const voided = voidContract(pending(), {
      actorId: "owner-1",
      actorRole: "owner",
      reason,
      now: NOW,
    });
    expect(() =>
      voidContract(voided, {
        actorId: "owner-1",
        actorRole: "owner",
        reason,
        now: "2026-01-04T00:00:00Z",
      }),
    ).toThrow(/terminal/i);
  });

  it("rejects a missing actor and an invalid void timestamp", () => {
    expect(() =>
      voidContract(pending(), {
        actorId: "  ",
        actorRole: "owner",
        reason,
        now: NOW,
      }),
    ).toThrow(ContractError);
    expect(() =>
      voidContract(pending(), {
        actorId: "owner-1",
        actorRole: "owner",
        reason,
        now: "yesterday",
      }),
    ).toThrow(ContractError);
  });
});

describe("assertContractTransition", () => {
  it("permits exactly the three legal edges", () => {
    expect(() =>
      assertContractTransition("pending-signature", "executed"),
    ).not.toThrow();
    expect(() =>
      assertContractTransition("pending-signature", "voided"),
    ).not.toThrow();
    expect(() => assertContractTransition("executed", "voided")).not.toThrow();
  });

  it.each([
    ["executed", "pending-signature"],
    ["voided", "pending-signature"],
    ["voided", "executed"],
    ["pending-signature", "pending-signature"],
    ["executed", "executed"],
    ["voided", "voided"],
  ] as const)("rejects %s -> %s", (from, to) => {
    expect(() => assertContractTransition(from, to)).toThrow(ContractError);
  });
});

describe("contractEvidenceDigest", () => {
  it("returns a stable 64-character lowercase hex digest", async () => {
    const contract = pending();
    const first = await contractEvidenceDigest(contract);
    const second = await contractEvidenceDigest(pending());
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toBe(first);
  });

  it("changes when the signer evidence is added", async () => {
    const executed = executeContract(pending(), evidence(), NOW);
    expect(await contractEvidenceDigest(executed)).not.toBe(
      await contractEvidenceDigest(pending()),
    );
  });

  it("changes when the contracted content hash changes", async () => {
    const other = createContractFromProposal(
      input({
        version: {
          id: "version-2",
          proposalId: "proposal-1",
          contentHash: HASH_B,
          total: { currency: "USD", amountMinor: 123_450 },
        },
        approval: {
          versionId: "version-2",
          contentHash: HASH_B,
          actorId: "user-1",
          approvedAt: "2025-12-31T23:00:00Z",
        },
      }),
    );
    expect(await contractEvidenceDigest(other)).not.toBe(
      await contractEvidenceDigest(pending()),
    );
  });

  it("changes when the customer or property identity changes", async () => {
    const contract = pending();
    const digest = await contractEvidenceDigest(contract);
    expect(
      await contractEvidenceDigest({ ...contract, customerId: "customer-2" }),
    ).not.toBe(digest);
    expect(
      await contractEvidenceDigest({ ...contract, propertyId: null }),
    ).not.toBe(digest);
  });

  it("ignores mutable presentation fields not part of the immutable evidence", async () => {
    const contract = pending();
    const copy: Contract = { ...contract, createdBy: "someone-else" };
    expect(await contractEvidenceDigest(copy)).toBe(
      await contractEvidenceDigest(contract),
    );
  });
});

describe("isContractMutable", () => {
  it("is true only for a pending-signature contract", () => {
    const pendingContract = pending();
    expect(isContractMutable(pendingContract)).toBe(true);
    expect(
      isContractMutable(executeContract(pendingContract, evidence(), NOW)),
    ).toBe(false);
    expect(
      isContractMutable(
        voidContract(pendingContract, {
          actorId: "owner-1",
          actorRole: "owner",
          reason: "Customer withdrew before signing.",
          now: NOW,
        }),
      ),
    ).toBe(false);
  });
});
