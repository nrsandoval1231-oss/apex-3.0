import { describe, expect, it } from "vitest";
import { createContractFromProposal, executeContract } from "./contract.js";
import {
  JobError,
  assertJobTransition,
  canMutateJob,
  jobIdempotencyKey,
  planJobFromContract,
  type JobStatus,
  type PlanJobInput,
} from "./job.js";

const HASH = "a".repeat(64);

function validInput(overrides: Partial<PlanJobInput> = {}): PlanJobInput {
  return {
    tenantId: "tenant-1",
    jobId: "job-1",
    projectId: "project-1",
    createdBy: "user-1",
    createdAt: "2026-11-28T12:00:00.000Z",
    contract: {
      id: "contract-1",
      tenantId: "tenant-1",
      state: "executed",
      proposalId: "proposal-1",
      versionId: "version-3",
      contentHash: HASH,
      customerId: "customer-1",
      propertyId: "property-1",
      total: { currency: "USD", amountMinor: 425_000 },
    },
    existing: null,
    ...overrides,
  };
}

function withContract(patch: Partial<PlanJobInput["contract"]>): PlanJobInput {
  return validInput({ contract: { ...validInput().contract, ...patch } });
}

describe("jobIdempotencyKey", () => {
  it("composes a stable tenant-scoped key", () => {
    expect(jobIdempotencyKey("tenant-1", "contract-9")).toBe(
      "job:tenant-1:contract-9",
    );
  });

  it("rejects empty tenant or contract identifiers", () => {
    expect(() => jobIdempotencyKey("", "contract-9")).toThrow(JobError);
    expect(() => jobIdempotencyKey("   ", "contract-9")).toThrow(JobError);
    expect(() => jobIdempotencyKey("tenant-1", "")).toThrow(JobError);
  });

  it("rejects identifiers containing a colon", () => {
    expect(() => jobIdempotencyKey("tenant:1", "contract-9")).toThrow(JobError);
    expect(() => jobIdempotencyKey("tenant-1", "contract:9")).toThrow(JobError);
  });
});

describe("planJobFromContract", () => {
  it("creates a pending-schedule job pinning the accepted version", () => {
    const result = planJobFromContract(validInput());
    expect(result.action).toBe("create");
    if (result.action !== "create") throw new Error("expected create");

    expect(result.job).toEqual({
      id: "job-1",
      tenantId: "tenant-1",
      contractId: "contract-1",
      proposalId: "proposal-1",
      versionId: "version-3",
      contentHash: HASH,
      customerId: "customer-1",
      propertyId: "property-1",
      projectId: "project-1",
      status: "pending-schedule",
      contractTotalMinor: 425_000,
      currency: "USD",
      createdBy: "user-1",
      createdAt: "2026-11-28T12:00:00.000Z",
    });
  });

  it("allows a missing property", () => {
    const result = planJobFromContract(withContract({ propertyId: null }));
    if (result.action !== "create") throw new Error("expected create");
    expect(result.job.propertyId).toBeNull();
  });

  it("plans a job directly from a real executed Contract", () => {
    const pending = createContractFromProposal({
      id: "contract-real",
      tenantId: "tenant-1",
      customerId: "customer-1",
      propertyId: "property-1",
      createdBy: "user-1",
      createdAt: "2026-01-01T00:00:00Z",
      termsRevision: "terms-2026-01",
      proposalState: "accepted",
      version: {
        id: "version-3",
        proposalId: "proposal-1",
        contentHash: HASH,
        total: { currency: "USD", amountMinor: 425_000 },
      },
      approval: {
        versionId: "version-3",
        contentHash: HASH,
        actorId: "user-1",
        approvedAt: "2025-12-31T23:00:00Z",
      },
    });
    const executed = executeContract(
      pending,
      {
        signerName: "Jordan Homeowner",
        signerEmail: null,
        method: "click-accept",
        acceptedAt: "2026-01-02T10:00:00Z",
        contentHash: HASH,
        evidenceSha256: null,
        ipAddress: "203.0.113.7",
      },
      "2026-01-02T12:00:00Z",
    );
    const result = planJobFromContract(
      validInput({ jobId: "job-real", contract: executed }),
    );
    if (result.action !== "create") throw new Error("expected create");
    expect(result.job.contractId).toBe("contract-real");
    expect(result.job.customerId).toBe("customer-1");
    expect(result.job.propertyId).toBe("property-1");
    expect(result.job.contractTotalMinor).toBe(425_000);
  });

  it("preserves a non-USD currency and exact minor units", () => {
    const result = planJobFromContract(
      withContract({ total: { currency: "CAD", amountMinor: 1 } }),
    );
    if (result.action !== "create") throw new Error("expected create");
    expect(result.job.currency).toBe("CAD");
    expect(result.job.contractTotalMinor).toBe(1);
  });

  it("returns the existing job on an idempotent retry for the same contract", () => {
    const result = planJobFromContract(
      validInput({
        existing: { id: "job-existing", contractId: "contract-1" },
      }),
    );
    expect(result).toEqual({ action: "existing", jobId: "job-existing" });
  });

  it("validates the request before returning an idempotent result", () => {
    const input = validInput({
      existing: { id: "job-existing", contractId: "contract-1" },
      contract: { ...validInput().contract, state: "voided" },
    });
    expect(() => planJobFromContract(input)).toThrow(JobError);
  });

  it("rejects a job already originating from a different contract", () => {
    expect(() =>
      planJobFromContract(
        validInput({ existing: { id: "job-other", contractId: "contract-2" } }),
      ),
    ).toThrow(JobError);
  });

  it("rejects a contract owned by another tenant", () => {
    expect(() =>
      planJobFromContract(withContract({ tenantId: "tenant-2" })),
    ).toThrow(JobError);
  });

  it("rejects contracts that are not executed", () => {
    expect(() =>
      planJobFromContract(withContract({ state: "pending-signature" })),
    ).toThrow(JobError);
    expect(() =>
      planJobFromContract(withContract({ state: "voided" })),
    ).toThrow(JobError);
  });

  it("rejects a contract without a customer", () => {
    expect(() =>
      planJobFromContract(withContract({ customerId: null })),
    ).toThrow(JobError);
    expect(() =>
      planJobFromContract(withContract({ customerId: "   " })),
    ).toThrow(JobError);
  });

  it("rejects a non-positive contract total", () => {
    expect(() =>
      planJobFromContract(
        withContract({ total: { currency: "USD", amountMinor: 0 } }),
      ),
    ).toThrow(JobError);
    expect(() =>
      planJobFromContract(
        withContract({ total: { currency: "USD", amountMinor: -1 } }),
      ),
    ).toThrow(JobError);
  });

  it("rejects a non-integer or unsafe contract total", () => {
    expect(() =>
      planJobFromContract(
        withContract({ total: { currency: "USD", amountMinor: 1.5 } }),
      ),
    ).toThrow(JobError);
    expect(() =>
      planJobFromContract(
        withContract({
          total: { currency: "USD", amountMinor: Number.MAX_SAFE_INTEGER + 1 },
        }),
      ),
    ).toThrow(JobError);
  });

  it("accepts the maximum safe integer total", () => {
    const result = planJobFromContract(
      withContract({
        total: { currency: "GBP", amountMinor: Number.MAX_SAFE_INTEGER },
      }),
    );
    if (result.action !== "create") throw new Error("expected create");
    expect(result.job.contractTotalMinor).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("rejects an unsupported currency", () => {
    expect(() =>
      planJobFromContract(
        withContract({ total: { currency: "JPY" as never, amountMinor: 100 } }),
      ),
    ).toThrow(JobError);
  });

  it("rejects malformed content hashes", () => {
    for (const contentHash of [
      "",
      "a".repeat(63),
      "a".repeat(65),
      "A".repeat(64),
      "g".repeat(64),
      "a".repeat(63) + "-",
    ]) {
      expect(() => planJobFromContract(withContract({ contentHash }))).toThrow(
        JobError,
      );
    }
  });

  it("rejects blank required identifiers", () => {
    expect(() => planJobFromContract(validInput({ tenantId: " " }))).toThrow(
      JobError,
    );
    expect(() => planJobFromContract(validInput({ jobId: "" }))).toThrow(
      JobError,
    );
    expect(() => planJobFromContract(validInput({ projectId: "" }))).toThrow(
      JobError,
    );
    expect(() => planJobFromContract(validInput({ createdBy: "" }))).toThrow(
      JobError,
    );
    expect(() => planJobFromContract(validInput({ createdAt: "" }))).toThrow(
      JobError,
    );
  });

  it("throws a JobError (not a bare RangeError) for rejected input", () => {
    try {
      planJobFromContract(withContract({ state: "voided" }));
      throw new Error("expected throw");
    } catch (error) {
      expect(error).toBeInstanceOf(JobError);
      expect(error).toBeInstanceOf(RangeError);
      expect((error as Error).name).toBe("JobError");
    }
  });
});

const ALL_STATUSES: readonly JobStatus[] = [
  "pending-schedule",
  "scheduled",
  "in-progress",
  "on-hold",
  "substantially-complete",
  "closed",
  "cancelled",
];

const ALLOWED: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  "pending-schedule": ["scheduled", "cancelled", "on-hold"],
  scheduled: ["in-progress", "on-hold", "cancelled", "pending-schedule"],
  "in-progress": ["on-hold", "substantially-complete"],
  "on-hold": ["scheduled", "in-progress", "cancelled"],
  "substantially-complete": ["closed", "in-progress"],
  closed: [],
  cancelled: [],
};

describe("assertJobTransition", () => {
  it("permits every listed transition", () => {
    for (const from of ALL_STATUSES) {
      for (const to of ALLOWED[from]) {
        expect(() => assertJobTransition(from, to)).not.toThrow();
      }
    }
  });

  it("rejects every unlisted transition including self transitions", () => {
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        if (ALLOWED[from].includes(to)) continue;
        expect(() => assertJobTransition(from, to)).toThrow(JobError);
      }
    }
  });

  it("treats closed and cancelled as terminal", () => {
    for (const to of ALL_STATUSES) {
      expect(() => assertJobTransition("closed", to)).toThrow(JobError);
      expect(() => assertJobTransition("cancelled", to)).toThrow(JobError);
    }
  });

  it("rejects unknown statuses", () => {
    expect(() => assertJobTransition("open" as JobStatus, "closed")).toThrow(
      JobError,
    );
    expect(() => assertJobTransition("scheduled", "open" as JobStatus)).toThrow(
      JobError,
    );
  });
});

describe("canMutateJob", () => {
  it("allows mutation everywhere except closed and cancelled", () => {
    for (const status of ALL_STATUSES) {
      expect(canMutateJob(status)).toBe(
        status !== "closed" && status !== "cancelled",
      );
    }
  });
});
