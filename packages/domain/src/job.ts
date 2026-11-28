/**
 * Job creation from an executed contract. A job pins the exact accepted
 * proposal version so later proposal revisions can never alter issued work.
 * Pure: all times and identifiers arrive from the caller.
 */
import type { Currency, Money } from "./proposal.js";

export class JobError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "JobError";
  }
}

export type JobStatus =
  | "pending-schedule"
  | "scheduled"
  | "in-progress"
  | "on-hold"
  | "substantially-complete"
  | "closed"
  | "cancelled";

export interface Job {
  readonly id: string;
  readonly tenantId: string;
  readonly contractId: string;
  readonly proposalId: string;
  readonly versionId: string;
  readonly contentHash: string;
  readonly customerId: string;
  readonly propertyId: string | null;
  readonly projectId: string;
  readonly status: JobStatus;
  readonly contractTotalMinor: number;
  readonly currency: Currency;
  readonly createdBy: string;
  readonly createdAt: string;
}

const CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];
const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;

function assertRecord(value: unknown, name: string): void {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new JobError(`${name} must be an object.`);
}

function requireIdentifier(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new JobError(`${name} must be a non-empty string.`);
}

function requireColonFree(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new JobError(`${name} must be a non-empty string.`);
  if (value.includes(":"))
    throw new JobError(
      `${name} must not contain ':' so idempotency keys stay unambiguous.`,
    );
}

/** Stable key: one contract can never originate more than one job in a tenant. */
export function jobIdempotencyKey(
  tenantId: string,
  contractId: string,
): string {
  requireColonFree(tenantId, "tenantId");
  requireColonFree(contractId, "contractId");
  return "job:" + tenantId + ":" + contractId;
}

export interface ContractForJob {
  readonly id: string;
  readonly tenantId: string;
  readonly state: "pending-signature" | "executed" | "voided";
  readonly proposalId: string;
  readonly versionId: string;
  readonly contentHash: string;
  readonly customerId: string | null;
  readonly propertyId: string | null;
  readonly total: Money;
}

export interface ExistingJobOrigin {
  readonly id: string;
  readonly contractId: string;
}

export interface PlanJobInput {
  readonly tenantId: string;
  readonly jobId: string;
  readonly projectId: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly contract: ContractForJob;
  readonly existing: ExistingJobOrigin | null;
}

export type PlanJobResult =
  | { readonly action: "create"; readonly job: Job }
  | { readonly action: "existing"; readonly jobId: string };

/**
 * Decide whether an executed contract yields a new job. A retry for the same
 * contract returns the existing job; any other existing origin is a conflict.
 */
export function planJobFromContract(input: PlanJobInput): PlanJobResult {
  const { contract, existing } = input;

  // Validate every input before consulting idempotency: a retry must never
  // short-circuit validation and return a job for an illegal request.
  requireIdentifier(input.tenantId, "tenantId");
  requireIdentifier(input.jobId, "jobId");
  requireIdentifier(input.projectId, "projectId");
  requireIdentifier(input.createdBy, "createdBy");
  requireIdentifier(input.createdAt, "createdAt");
  assertRecord(contract, "Contract");
  requireIdentifier(contract.id, "contract.id");

  if (contract.tenantId !== input.tenantId)
    throw new JobError(
      `Contract ${contract.id} belongs to tenant ${contract.tenantId}, not ${input.tenantId}.`,
    );

  if (contract.state !== "executed")
    throw new JobError(
      `Contract ${contract.id} is ${contract.state}; a job requires an executed contract.`,
    );

  if (
    typeof contract.customerId !== "string" ||
    contract.customerId.trim().length === 0
  )
    throw new JobError(
      `Contract ${contract.id} has no customer; a job requires a customer.`,
    );

  const total = contract.total.amountMinor;
  if (!Number.isSafeInteger(total) || total <= 0)
    throw new JobError(
      `Contract total must be a positive safe integer of minor units, received ${total}.`,
    );

  if (!CURRENCIES.includes(contract.total.currency))
    throw new JobError(
      `Unsupported contract currency: ${String(contract.total.currency)}.`,
    );

  if (!CONTENT_HASH_PATTERN.test(contract.contentHash))
    throw new JobError(
      "Contract content hash must be 64 lowercase hexadecimal characters.",
    );

  if (existing !== null && existing.contractId === contract.id)
    return { action: "existing", jobId: existing.id };

  if (existing !== null)
    throw new JobError(
      `Contract ${contract.id} cannot create a job: a job already exists for contract ${existing.contractId}.`,
    );

  return {
    action: "create",
    job: {
      id: input.jobId,
      tenantId: input.tenantId,
      contractId: contract.id,
      proposalId: contract.proposalId,
      versionId: contract.versionId,
      contentHash: contract.contentHash,
      customerId: contract.customerId,
      propertyId: contract.propertyId,
      projectId: input.projectId,
      status: "pending-schedule",
      contractTotalMinor: total,
      currency: contract.total.currency,
      createdBy: input.createdBy,
      createdAt: input.createdAt,
    },
  };
}

const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  "pending-schedule": ["scheduled", "cancelled", "on-hold"],
  scheduled: ["in-progress", "on-hold", "cancelled", "pending-schedule"],
  "in-progress": ["on-hold", "substantially-complete"],
  "on-hold": ["scheduled", "in-progress", "cancelled"],
  "substantially-complete": ["closed", "in-progress"],
  closed: [],
  cancelled: [],
};

/** Closed and cancelled jobs are terminal; every other move is listed explicitly. */
export function assertJobTransition(from: JobStatus, to: JobStatus): void {
  if (!Object.prototype.hasOwnProperty.call(JOB_TRANSITIONS, from))
    throw new JobError(`Unknown job status: ${String(from)}.`);
  if (!Object.prototype.hasOwnProperty.call(JOB_TRANSITIONS, to))
    throw new JobError(`Unknown job status: ${String(to)}.`);
  if (!JOB_TRANSITIONS[from].includes(to))
    throw new JobError(`Illegal job transition from ${from} to ${to}.`);
}

/** Closed and cancelled jobs accept no further mutation. */
export function canMutateJob(status: JobStatus): boolean {
  return status !== "closed" && status !== "cancelled";
}
