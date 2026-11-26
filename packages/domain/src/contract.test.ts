import { describe, expect, it } from "vitest";
import {
  ACCEPTANCE_METHODS,
  CHANGE_ORDER_STATUSES,
  CONTRACT_STATUSES,
  CONTRACTABLE_PROPOSAL_STATUSES,
  JOB_STATUSES,
  ContractRuleError,
  adjustedContractTotalMinor,
  tryAdjustedContractTotalMinor,
  changeOrderApprovalDuties,
  assertChangeOrderTransition,
  assertContractTransition,
  assertJobTransition,
  contractAcceptanceFingerprintSource,
  contractReference,
  decideContractAcceptance,
  jobReference,
  projectNameForContract,
  validateChangeOrderInput,
  type ContractAcceptanceCommand,
  type ContractableFacts,
} from "./contract";
import { assertProposalTransition, proposalApprovalDuties } from "./proposal";

const hash = "a".repeat(64);
const command: ContractAcceptanceCommand = {
  proposalId: "00000000-0000-4000-8000-000000000001",
  versionId: "00000000-0000-4000-8000-000000000002",
  contentHash: hash,
  signerName: "Fictional Homeowner",
  signerRole: "owner",
  method: "wet-signature",
  executedOn: "2026-11-20",
  documentReference: "Binder 4, tab 2",
};
function facts(over: Partial<ContractableFacts> = {}): ContractableFacts {
  return {
    role: "manager",
    now: "2026-11-25T12:00:00.000Z",
    command,
    proposal: {
      status: "approved",
      currentVersion: 2,
      lockVersion: 5,
      customerId: "c1",
    },
    version: {
      id: command.versionId,
      version: 2,
      contentHash: hash,
      readiness: "ready",
      financialAvailable: true,
      createdAt: "2026-11-10T09:00:00.000Z",
      expiresAt: "2026-12-31",
      totalMinor: 143000,
      currency: "USD",
    },
    opportunity: { stage: "proposal", customerId: "c1" },
    existing: null,
    fingerprint: "f".repeat(64),
    ...over,
  };
}
const reject = (over: Partial<ContractableFacts>) => {
  const decision = decideContractAcceptance(facts(over));
  expect(decision.outcome).toBe("reject");
  return decision as Extract<typeof decision, { outcome: "reject" }>;
};

describe("contract acceptance decision", () => {
  it("creates for an exact, current, ready, approved version", () => {
    expect(decideContractAcceptance(facts())).toEqual({ outcome: "create" });
  });

  it("is contractable from every approved-or-later customer-facing state, but never customer-only evidence", () => {
    for (const status of CONTRACTABLE_PROPOSAL_STATUSES)
      expect(
        decideContractAcceptance(
          facts({ proposal: { ...facts().proposal, status } }),
        ).outcome,
      ).toBe("create");
    for (const status of [
      "draft",
      "internal-review",
      "revision-requested",
      "declined",
      "expired",
      "contracted",
    ])
      expect(reject({ proposal: { ...facts().proposal, status } }).status).toBe(
        409,
      );
    expect(
      reject({ proposal: { ...facts().proposal, status: "expired" } }).code,
    ).toBe("expired");
    expect(
      reject({ proposal: { ...facts().proposal, status: "declined" } }).code,
    ).toBe("not-contractable");
  });

  it("denies anyone who is not an administrator or manager before reading any record", () => {
    const denied = reject({ role: "member", version: null });
    expect(denied).toMatchObject({ code: "unauthorized", status: 403 });
    expect(decideContractAcceptance(facts({ role: "admin" })).outcome).toBe(
      "create",
    );
  });

  it("rejects a version that is not this proposal's, a wrong hash, and a superseded version with 409", () => {
    expect(reject({ version: null })).toMatchObject({
      code: "wrong-version",
      status: 409,
    });
    expect(reject({ version: { ...facts().version!, id: "other" } }).code).toBe(
      "wrong-version",
    );
    expect(
      reject({ version: { ...facts().version!, contentHash: "b".repeat(64) } }),
    ).toMatchObject({ code: "wrong-version", status: 409 });
    expect(
      reject({ proposal: { ...facts().proposal, currentVersion: 3 } }),
    ).toMatchObject({ code: "stale-version", status: 409 });
  });

  it("rejects a stale proposal lock but accepts an omitted one", () => {
    expect(
      reject({ command: { ...command, expectedLockVersion: 4 } }),
    ).toMatchObject({ code: "stale-proposal", status: 409 });
    expect(
      decideContractAcceptance(
        facts({ command: { ...command, expectedLockVersion: 5 } }),
      ).outcome,
    ).toBe("create");
  });

  it("contracts a priced version whatever its readiness label, and requires a customer and available pricing", () => {
    expect(
      decideContractAcceptance(
        facts({ version: { ...facts().version!, readiness: "preliminary" } }),
      ).outcome,
    ).toBe("create");
    expect(
      reject({ version: { ...facts().version!, financialAvailable: false } }),
    ).toMatchObject({ code: "no-priced-total", status: 422 });
    expect(
      reject({ proposal: { ...facts().proposal, customerId: null } }).code,
    ).toBe("no-customer");
    expect(
      reject({ version: { ...facts().version!, totalMinor: null } }).code,
    ).toBe("no-priced-total");
    expect(
      reject({ version: { ...facts().version!, totalMinor: 1.5 } }).code,
    ).toBe("no-priced-total");
  });

  it("validates the execution date against now, issue and expiry", () => {
    expect(
      reject({ command: { ...command, executedOn: "2026-11-30" } }).code,
    ).toBe("future-executed-date");
    expect(
      reject({ command: { ...command, executedOn: "2026-11-27" } }).code,
    ).toBe("future-executed-date");
    expect(
      reject({ command: { ...command, executedOn: "2026-02-30" } }).code,
    ).toBe("invalid-executed-date");
  });

  it("allows one calendar day of slack for the execution date", () => {
    expect(
      decideContractAcceptance(
        facts({ command: { ...command, executedOn: "2026-11-26" } }),
      ).outcome,
    ).toBe("create");
  });

  it("rejects execution before the version existed and after it expired (whole expiry day counts)", () => {
    expect(
      reject({ command: { ...command, executedOn: "2026-11-01" } }).code,
    ).toBe("executed-before-issue");
    const expiring = {
      ...facts().version!,
      expiresAt: "2026-11-20",
    };
    expect(decideContractAcceptance(facts({ version: expiring })).outcome).toBe(
      "create",
    );
    expect(
      reject({
        version: { ...expiring, expiresAt: "2026-11-19" },
      }),
    ).toMatchObject({ code: "expired", status: 409 });
  });

  it("refuses a lost opportunity and a customer mismatch", () => {
    expect(
      reject({ opportunity: { stage: "lost", customerId: "c1" } }).code,
    ).toBe("opportunity-lost");
    expect(
      reject({ opportunity: { stage: "proposal", customerId: "c2" } }).code,
    ).toBe("customer-mismatch");
    expect(
      decideContractAcceptance(
        facts({ opportunity: { stage: "won", customerId: null } }),
      ).outcome,
    ).toBe("create");
  });

  it("replays an exact repeat of a recorded contract (even after the proposal became terminal)", () => {
    const existing = {
      contractId: "ct",
      versionId: command.versionId,
      fingerprint: "f".repeat(64),
    };
    const terminal = {
      ...facts().proposal,
      status: "contracted",
      lockVersion: 9,
    };
    expect(
      decideContractAcceptance(
        facts({
          existing,
          proposal: terminal,
          command: { ...command, expectedLockVersion: 5 },
        }),
      ),
    ).toEqual({ outcome: "replay", contractId: "ct" });
  });

  it("refuses different evidence or another version once a contract exists", () => {
    const existing = {
      contractId: "ct",
      versionId: command.versionId,
      fingerprint: "e".repeat(64),
    };
    expect(reject({ existing })).toMatchObject({
      code: "already-contracted",
      status: 409,
    });
    expect(
      reject({
        existing: { ...existing, fingerprint: "f".repeat(64), versionId: "v0" },
      }).code,
    ).toBe("already-contracted");
  });

  it("denies a member even for a replay", () => {
    expect(
      reject({
        role: "member",
        existing: {
          contractId: "ct",
          versionId: command.versionId,
          fingerprint: "f".repeat(64),
        },
      }).code,
    ).toBe("unauthorized");
  });
});

describe("fingerprint, references and project identity", () => {
  it("is stable across key order and whitespace, and sensitive to every evidence field", () => {
    const base = contractAcceptanceFingerprintSource(command);
    expect(
      contractAcceptanceFingerprintSource({
        ...command,
        signerName: "  Fictional Homeowner ",
        documentReference: "Binder 4, tab 2 ",
      }),
    ).toBe(base);
    for (const change of [
      { signerName: "Someone Else" },
      { signerRole: "co-owner" as const },
      { method: "external-e-sign" as const },
      { executedOn: "2026-11-21" },
      { documentReference: "Binder 5" },
      { contentHash: "c".repeat(64) },
      { notes: "Added note" },
    ])
      expect(
        contractAcceptanceFingerprintSource({ ...command, ...change }),
      ).not.toBe(base);
    expect(base).not.toContain("expectedLockVersion");
  });

  it("derives short stable references and refuses a non-UUID", () => {
    expect(contractReference("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d")).toBe(
      "CT-0A1B2C3D4E",
    );
    expect(jobReference("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d")).toBe(
      "JB-0A1B2C3D4E",
    );
    expect(() => contractReference("nope")).toThrow(ContractRuleError);
  });

  it("names the project from canonical customer and proposal title, bounded", () => {
    expect(projectNameForContract("Ada Owner", "Pool proposal")).toBe(
      "Ada Owner — Pool proposal",
    );
    expect(projectNameForContract("Ada Owner", " ")).toBe("Ada Owner");
    expect(projectNameForContract("", "")).toBe("Contracted project");
    expect(projectNameForContract("x".repeat(300), "y")).toHaveLength(200);
  });

  it("knows every acceptance method", () => {
    expect([...ACCEPTANCE_METHODS]).toEqual([
      "wet-signature",
      "external-e-sign",
      "recorded-by-staff",
    ]);
  });
});

describe("status machines", () => {
  const legal = (
    statuses: readonly string[],
    assert: (a: never, b: never) => void,
    pairs: [string, string][],
  ) => {
    for (const from of statuses)
      for (const to of statuses) {
        const expected = pairs.some(([a, b]) => a === from && b === to);
        const run = () => assert(from as never, to as never);
        if (expected) expect(run).not.toThrow();
        else expect(run).toThrow(ContractRuleError);
      }
  };
  it("contract: executed may complete or terminate; both are terminal", () => {
    legal([...CONTRACT_STATUSES], assertContractTransition, [
      ["executed", "completed"],
      ["executed", "terminated"],
    ]);
  });
  it("job: legal lifecycle only", () => {
    legal([...JOB_STATUSES], assertJobTransition, [
      ["contracted", "in-progress"],
      ["contracted", "cancelled"],
      ["in-progress", "on-hold"],
      ["in-progress", "completed"],
      ["in-progress", "cancelled"],
      ["on-hold", "in-progress"],
      ["on-hold", "cancelled"],
    ]);
  });
  it("change order: decided exactly once", () => {
    legal([...CHANGE_ORDER_STATUSES], assertChangeOrderTransition, [
      ["draft", "approved"],
      ["draft", "rejected"],
    ]);
  });
  it("the proposal workflow reaches contracted from approved-or-later states only, then is read-only", () => {
    const context = {
      role: "manager" as const,
      currentVersionId: "v",
      expectedVersionId: "v",
      customerAuthorized: false,
      readiness: "Ready" as const,
      expiresAt: null,
      now: "2026-11-20",
    };
    for (const from of CONTRACTABLE_PROPOSAL_STATUSES)
      expect(() =>
        assertProposalTransition(from, "contracted", context),
      ).not.toThrow();
    for (const from of [
      "draft",
      "internal-review",
      "declined",
      "revision-requested",
    ] as const)
      expect(() =>
        assertProposalTransition(from, "contracted", context),
      ).toThrow();
    expect(() =>
      assertProposalTransition("contracted", "superseded", context),
    ).toThrow(/read-only/);
    expect(() =>
      assertProposalTransition("approved", "contracted", {
        ...context,
        role: "customer",
        customerAuthorized: true,
      }),
    ).toThrow();
  });
});

describe("change order foundation", () => {
  const valid = {
    title: "Add a spa",
    description: "Customer requested an attached spa.",
    priceDeltaMinor: 1250000,
    sourceReference: "Signed change request CR-1",
  };
  it("accepts documented signed integer minor units (charge or credit)", () => {
    expect(() => validateChangeOrderInput(valid)).not.toThrow();
    expect(() =>
      validateChangeOrderInput({ ...valid, priceDeltaMinor: -5000 }),
    ).not.toThrow();
  });
  it("rejects fractions, blank documentation and unbounded amounts", () => {
    for (const bad of [
      { priceDeltaMinor: 10.5 },
      { priceDeltaMinor: Number.NaN },
      { priceDeltaMinor: 1e15 },
      { sourceReference: " " },
      { title: "" },
      { description: "x".repeat(4001) },
    ])
      expect(() => validateChangeOrderInput({ ...valid, ...bad })).toThrow(
        ContractRuleError,
      );
  });
  it("reports, rather than throws, an out-of-range adjusted value", () => {
    expect(tryAdjustedContractTotalMinor(1000, [-500])).toEqual({
      ok: true,
      totalMinor: 500,
    });
    expect(tryAdjustedContractTotalMinor(1000, [-1001])).toEqual({
      ok: false,
      reason: "out-of-range",
    });
    expect(tryAdjustedContractTotalMinor(1000, [-1000])).toEqual({
      ok: true,
      totalMinor: 0,
    });
  });
  it("adjusts the contract value by approved deltas only, without float math", () => {
    expect(adjustedContractTotalMinor(143000, [])).toBe(143000);
    expect(adjustedContractTotalMinor(143000, [1250000, -3000])).toBe(1390000);
    expect(() => adjustedContractTotalMinor(1000, [-2000])).toThrow(
      ContractRuleError,
    );
  });
});

describe("separation of duties on proposal approval", () => {
  const base = {
    approverId: "m1",
    approverRole: "manager" as const,
    authorId: "a1",
    submitterId: "s1" as string | null,
    selfApproval: false,
  };
  it("lets a different manager or administrator approve", () => {
    expect(proposalApprovalDuties(base)).toEqual({
      ok: true,
      selfApproved: false,
    });
    expect(proposalApprovalDuties({ ...base, approverRole: "admin" })).toEqual({
      ok: true,
      selfApproved: false,
    });
  });
  it("refuses the author and the submitter, whatever their role, without the exception", () => {
    for (const own of [{ authorId: "m1" }, { submitterId: "m1" }])
      for (const approverRole of ["manager", "admin"] as const)
        expect(
          proposalApprovalDuties({ ...base, ...own, approverRole }),
        ).toMatchObject({ ok: false, status: 403 });
  });
  it("allows only an administrator to approve their own version, as a recorded exception", () => {
    expect(
      proposalApprovalDuties({
        ...base,
        approverId: "d1",
        approverRole: "admin",
        authorId: "d1",
        selfApproval: true,
      }),
    ).toEqual({ ok: true, selfApproved: true });
    expect(
      proposalApprovalDuties({ ...base, authorId: "m1", selfApproval: true }),
    ).toMatchObject({ ok: false, status: 403 });
  });
  it("rejects a self-approval flag on someone else's version", () => {
    expect(
      proposalApprovalDuties({
        ...base,
        approverRole: "admin",
        selfApproval: true,
      }),
    ).toMatchObject({ ok: false, status: 400 });
  });
});

describe("separation of duties on change-order approval", () => {
  const base = {
    decision: "approve" as const,
    deciderId: "m1",
    deciderRole: "manager" as const,
    proposerId: "p1",
    selfApproval: false,
  };
  it("lets a different person approve and anyone reject", () => {
    expect(changeOrderApprovalDuties(base)).toEqual({
      ok: true,
      selfApproved: false,
    });
    expect(
      changeOrderApprovalDuties({
        ...base,
        deciderId: "p1",
        decision: "reject",
      }),
    ).toEqual({ ok: true, selfApproved: false });
  });
  it("refuses the proposer, and only an administrator may use the recorded exception", () => {
    expect(
      changeOrderApprovalDuties({ ...base, deciderId: "p1" }),
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      changeOrderApprovalDuties({
        ...base,
        deciderId: "p1",
        selfApproval: true,
      }),
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      changeOrderApprovalDuties({
        ...base,
        deciderId: "p1",
        deciderRole: "admin",
        selfApproval: true,
      }),
    ).toEqual({ ok: true, selfApproved: true });
    expect(
      changeOrderApprovalDuties({
        ...base,
        deciderRole: "admin",
        selfApproval: true,
      }),
    ).toMatchObject({ ok: false, status: 400 });
  });
});
