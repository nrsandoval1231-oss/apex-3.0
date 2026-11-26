// Commercial conversion rules: an exact issued proposal version becomes ONE contract, ONE job and ONE project.
// Pure and framework-free. Persistence, authentication and the clock are supplied by the caller.
import {
  canonicalProposalJson,
  isProposalDate,
  proposalExpiryTime,
} from "./proposal";

/**
 * Product rule: a customer's review-link acknowledgment is a review receipt, never an executed
 * construction contract. Contract acceptance is a staff-recorded fact about an externally executed
 * contract (wet signature, an external e-sign provider, or a documented staff attestation). Native
 * e-signature is out of scope and an open owner decision.
 */
export type ContractStatus = "executed" | "completed" | "terminated";
export type JobStatus =
  "contracted" | "in-progress" | "on-hold" | "completed" | "cancelled";
export type ChangeOrderStatus = "draft" | "approved" | "rejected";

export const CONTRACT_STATUSES: readonly ContractStatus[] = [
  "executed",
  "completed",
  "terminated",
];
export const JOB_STATUSES: readonly JobStatus[] = [
  "contracted",
  "in-progress",
  "on-hold",
  "completed",
  "cancelled",
];
export const CHANGE_ORDER_STATUSES: readonly ChangeOrderStatus[] = [
  "draft",
  "approved",
  "rejected",
];

/** A contract exists only once executed; "completed" and "terminated" are terminal. */
export const CONTRACT_TRANSITIONS: Readonly<
  Record<ContractStatus, readonly ContractStatus[]>
> = {
  executed: ["completed", "terminated"],
  completed: [],
  terminated: [],
};
export const JOB_TRANSITIONS: Readonly<
  Record<JobStatus, readonly JobStatus[]>
> = {
  contracted: ["in-progress", "cancelled"],
  "in-progress": ["on-hold", "completed", "cancelled"],
  "on-hold": ["in-progress", "cancelled"],
  completed: [],
  cancelled: [],
};
/** A change order's content never changes; it is decided exactly once. */
export const CHANGE_ORDER_TRANSITIONS: Readonly<
  Record<ChangeOrderStatus, readonly ChangeOrderStatus[]>
> = {
  draft: ["approved", "rejected"],
  approved: [],
  rejected: [],
};

export class ContractRuleError extends RangeError {
  constructor(
    message: string,
    readonly code: ContractRejection | "illegal-transition" | "invalid-input",
    readonly httpStatus: 403 | 404 | 409 | 422 = 409,
  ) {
    super(message);
    this.name = "ContractRuleError";
  }
}

function assertTransition<S extends string>(
  table: Readonly<Record<S, readonly S[]>>,
  label: string,
  from: S,
  to: S,
): void {
  if (!(from in table) || !(to in table) || !table[from].includes(to))
    throw new ContractRuleError(
      `${label} cannot move from ${from} to ${to}.`,
      "illegal-transition",
    );
}
export const assertContractTransition = (
  from: ContractStatus,
  to: ContractStatus,
) => assertTransition(CONTRACT_TRANSITIONS, "A contract", from, to);
export const assertJobTransition = (from: JobStatus, to: JobStatus) =>
  assertTransition(JOB_TRANSITIONS, "A job", from, to);
export const assertChangeOrderTransition = (
  from: ChangeOrderStatus,
  to: ChangeOrderStatus,
) => assertTransition(CHANGE_ORDER_TRANSITIONS, "A change order", from, to);

/**
 * Proposal statuses from which an executed contract may be recorded against the CURRENT version.
 * A version must also be PRICED (financial source available with a total); its readiness label
 * ("ready" or "preliminary") is recorded on the contract but does not block contracting.
 * - approved / shared / customer-review / accepted: the version was approved by staff, so a contract
 *   can have been executed on it outside the customer link (paper, or an external e-sign provider).
 *   Customer acknowledgment ("accepted") is therefore NOT required and NOT sufficient evidence.
 * Not contractable: draft and internal-review (never approved), revision-requested and declined
 * (the customer rejected this version; a new version must be generated and approved), expired
 * (staff withdrew it), and contracted (terminal; only an exact replay is allowed).
 */
export const CONTRACTABLE_PROPOSAL_STATUSES = [
  "approved",
  "shared",
  "customer-review",
  "accepted",
] as const;

export const ACCEPTANCE_METHODS = [
  "wet-signature",
  "external-e-sign",
  "recorded-by-staff",
] as const;
export type AcceptanceMethod = (typeof ACCEPTANCE_METHODS)[number];
export const SIGNER_ROLES = [
  "owner",
  "co-owner",
  "authorized-representative",
] as const;
export type SignerRole = (typeof SIGNER_ROLES)[number];

export type ContractRejection =
  | "unauthorized"
  | "wrong-version"
  | "stale-version"
  | "stale-proposal"
  | "not-contractable"
  | "expired"
  | "no-customer"
  | "no-priced-total"
  | "invalid-executed-date"
  | "future-executed-date"
  | "executed-before-issue"
  | "already-contracted"
  | "opportunity-lost"
  | "customer-mismatch";

/** The command the staff form submits. Everything that identifies WHAT is accepted is explicit. */
export interface ContractAcceptanceCommand {
  proposalId: string;
  versionId: string;
  contentHash: string;
  expectedLockVersion?: number;
  signerName: string;
  signerRole: SignerRole;
  method: AcceptanceMethod;
  /** Calendar date (YYYY-MM-DD) the contract was executed; evidence, not the recording time. */
  executedOn: string;
  documentReference: string;
  notes?: string;
}

/** Idempotent replays compare this canonical form; the idempotency key itself is excluded. */
export function contractAcceptanceFingerprintSource(
  command: ContractAcceptanceCommand,
): string {
  return canonicalProposalJson({
    proposalId: command.proposalId,
    versionId: command.versionId,
    contentHash: command.contentHash,
    signerName: command.signerName.trim(),
    signerRole: command.signerRole,
    method: command.method,
    executedOn: command.executedOn,
    documentReference: command.documentReference.trim(),
    notes: command.notes?.trim() ?? "",
  });
}

export interface ContractableFacts {
  role: "admin" | "manager" | "member";
  now: string;
  command: ContractAcceptanceCommand;
  proposal: {
    status: string;
    currentVersion: number;
    lockVersion: number;
    customerId: string | null;
  };
  /** The version the command names, only when it belongs to this proposal. */
  version: {
    id: string;
    version: number;
    contentHash: string;
    /** Recorded on the contract. A preliminary label does not block contracting a priced version. */
    readiness: "ready" | "preliminary";
    /** The snapshot's financial source is available (verified pricing exists), not merely a number. */
    financialAvailable: boolean;
    createdAt: string;
    expiresAt: string | null;
    totalMinor: number | null;
    currency: string | null;
  } | null;
  opportunity: { stage: string; customerId: string | null };
  /** The contract already recorded for this proposal, if any. */
  existing: {
    contractId: string;
    versionId: string;
    fingerprint: string;
  } | null;
  /** SHA-256 of contractAcceptanceFingerprintSource(command), computed by the caller. */
  fingerprint: string;
}

export type ContractDecision =
  | { outcome: "create" }
  | { outcome: "replay"; contractId: string }
  | {
      outcome: "reject";
      code: ContractRejection;
      status: 403 | 409 | 422;
      message: string;
    };

const reject = (
  code: ContractRejection,
  status: 403 | 409 | 422,
  message: string,
): ContractDecision => ({ outcome: "reject", code, status, message });

const dayMs = 86_400_000;
const utcDay = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`);

/**
 * Decides, without side effects, whether this command may create a contract (and therefore the job
 * and project), is an exact replay of one already recorded, or must be refused. Order matters: an
 * exact replay is recognised before any check that the recording itself invalidated (the proposal is
 * terminal and its lock advanced), so retries stay idempotent.
 */
export function decideContractAcceptance(
  facts: ContractableFacts,
): ContractDecision {
  const { command, proposal, version, opportunity, existing } = facts;
  if (facts.role !== "admin" && facts.role !== "manager")
    return reject(
      "unauthorized",
      403,
      "A manager or administrator must record contract acceptance.",
    );
  if (existing) {
    if (
      existing.versionId === command.versionId &&
      existing.fingerprint === facts.fingerprint
    )
      return { outcome: "replay", contractId: existing.contractId };
    return reject(
      "already-contracted",
      409,
      "A contract is already recorded for this proposal. Executed contract evidence is immutable; use a change order for later changes.",
    );
  }
  if (!version || version.id !== command.versionId)
    return reject(
      "wrong-version",
      409,
      "That proposal version does not belong to this proposal.",
    );
  if (version.contentHash !== command.contentHash)
    return reject(
      "wrong-version",
      409,
      "The content hash does not match the stored proposal version. Reload and confirm the exact version that was executed.",
    );
  if (version.version !== proposal.currentVersion)
    return reject(
      "stale-version",
      409,
      "This proposal version was superseded. Record acceptance only for the current approved version.",
    );
  if (
    command.expectedLockVersion !== undefined &&
    command.expectedLockVersion !== proposal.lockVersion
  )
    return reject(
      "stale-proposal",
      409,
      "The proposal changed since you opened it. Reload and review it before recording acceptance.",
    );
  if (
    !(CONTRACTABLE_PROPOSAL_STATUSES as readonly string[]).includes(
      proposal.status,
    )
  )
    return reject(
      proposal.status === "expired" ? "expired" : "not-contractable",
      409,
      `A proposal that is ${proposal.status.replaceAll("-", " ")} cannot be recorded as contracted. Only an approved, shared, in-review or acknowledged current version can.`,
    );
  if (!proposal.customerId)
    return reject(
      "no-customer",
      422,
      "Link a canonical customer to the proposal before recording a contract.",
    );
  if (
    !version.financialAvailable ||
    version.totalMinor === null ||
    !Number.isSafeInteger(version.totalMinor) ||
    version.totalMinor < 0 ||
    !version.currency
  )
    return reject(
      "no-priced-total",
      422,
      "Pricing is unavailable for this proposal version, so it cannot be contracted. Generate a version with verified pricing.",
    );
  if (!isProposalDate(command.executedOn) || command.executedOn.length !== 10)
    return reject(
      "invalid-executed-date",
      422,
      "Enter the contract execution date as a calendar date.",
    );
  // One day of slack covers local calendars ahead of UTC.
  if (utcDay(command.executedOn) > utcDay(facts.now) + dayMs)
    return reject(
      "future-executed-date",
      422,
      "The execution date cannot be in the future.",
    );
  if (utcDay(command.executedOn) < utcDay(version.createdAt) - dayMs)
    return reject(
      "executed-before-issue",
      422,
      "The contract cannot have been executed before this proposal version existed.",
    );
  // The contract must have been executed while the proposal was still valid (the whole expiry day counts).
  if (
    version.expiresAt &&
    utcDay(command.executedOn) > proposalExpiryTime(version.expiresAt)
  )
    return reject(
      "expired",
      409,
      "The contract was executed after this proposal expired. Generate and approve a new version.",
    );
  if (opportunity.stage === "lost")
    return reject(
      "opportunity-lost",
      409,
      "The opportunity is marked lost. Reopen it in Opportunities before recording a contract.",
    );
  if (opportunity.customerId && opportunity.customerId !== proposal.customerId)
    return reject(
      "customer-mismatch",
      409,
      "The opportunity customer no longer matches the proposal customer. Generate a new proposal.",
    );
  return { outcome: "create" };
}

/** Short, stable, human-quotable references derived from the record id (numbering policy is an owner decision). */
export function contractReference(id: string): string {
  return `CT-${shortId(id)}`;
}
export function jobReference(id: string): string {
  return `JB-${shortId(id)}`;
}
function shortId(id: string): string {
  const hex = id.replaceAll("-", "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex))
    throw new ContractRuleError("Record id must be a UUID.", "invalid-input");
  return hex.slice(0, 10).toUpperCase();
}

/** The project a contract creates takes its identity from canonical records; nothing is retyped. */
export function projectNameForContract(
  customerName: string,
  proposalTitle: string,
): string {
  const customer = customerName.trim();
  const title = proposalTitle.trim();
  const joined =
    title && customer ? `${customer} — ${title}` : customer || title;
  return (joined || "Contracted project").slice(0, 200);
}

export interface ChangeOrderInput {
  title: string;
  description: string;
  /** Signed integer minor units (credit or charge) in the contract currency; documented, not calculated. */
  priceDeltaMinor: number;
  /** Where the amount comes from (quote, email, signed form). No pricing engine exists. */
  sourceReference: string;
}
export function validateChangeOrderInput(input: ChangeOrderInput): void {
  const bad = (message: string): never => {
    throw new ContractRuleError(message, "invalid-input", 422);
  };
  if (!input.title.trim() || input.title.length > 200)
    bad("A change order needs a title of 1 to 200 characters.");
  if (!input.description.trim() || input.description.length > 4000)
    bad("Describe the change in 1 to 4000 characters.");
  if (!input.sourceReference.trim() || input.sourceReference.length > 500)
    bad("Cite the document that supports this amount (1 to 500 characters).");
  if (
    !Number.isSafeInteger(input.priceDeltaMinor) ||
    Math.abs(input.priceDeltaMinor) > 1_000_000_000_00
  )
    bad("The price change must be a whole number of minor currency units.");
}

/**
 * Contract value including APPROVED change orders only. The contract and the issued proposal version
 * are never mutated; this is a read model.
 */
export function adjustedContractTotalMinor(
  baseMinor: number,
  approvedDeltasMinor: readonly number[],
): number {
  let total = BigInt(baseMinor);
  for (const delta of approvedDeltasMinor) total += BigInt(delta);
  if (total < BigInt(0) || total > BigInt(Number.MAX_SAFE_INTEGER))
    throw new ContractRuleError(
      "Approved change orders would take the contract value outside the supported range.",
      "invalid-input",
      422,
    );
  return Number(total);
}

export type ChangeOrderApprovalDuties =
  | { ok: true; selfApproved: boolean }
  | { ok: false; status: 400 | 403; message: string };
/**
 * Separation of duties on change-order approval, the same rule as proposal and marketing approval:
 * the person who proposed it cannot approve it; a workspace administrator may approve their own as a
 * recorded owner exception; managers never can. Rejection is open to any manager or administrator.
 */
export function changeOrderApprovalDuties(input: {
  decision: "approve" | "reject";
  deciderId: string;
  deciderRole: "admin" | "manager" | "member";
  proposerId: string;
  selfApproval: boolean;
}): ChangeOrderApprovalDuties {
  if (input.decision === "reject")
    return input.selfApproval
      ? {
          ok: false,
          status: 400,
          message:
            "An owner exception applies only to approving a change order",
        }
      : { ok: true, selfApproved: false };
  const own = input.deciderId === input.proposerId;
  if (input.selfApproval && !own)
    return {
      ok: false,
      status: 400,
      message: "A self-approval applies only to a change order you proposed",
    };
  if (own && !input.selfApproval)
    return {
      ok: false,
      status: 403,
      message:
        input.deciderRole === "admin"
          ? "You proposed this change order. Approve it as an owner exception, or ask another manager or administrator to approve it"
          : "Another manager or administrator must approve a change order you proposed",
    };
  if (input.selfApproval && input.deciderRole !== "admin")
    return {
      ok: false,
      status: 403,
      message:
        "Only a workspace administrator may approve their own change order",
    };
  return { ok: true, selfApproved: input.selfApproval };
}

export type AdjustedContractTotal =
  { ok: true; totalMinor: number } | { ok: false; reason: "out-of-range" };
/** Never throws: an out-of-range sum is reported so a record that is already affected still renders. */
export function tryAdjustedContractTotalMinor(
  baseMinor: number,
  approvedDeltasMinor: readonly number[],
): AdjustedContractTotal {
  try {
    return {
      ok: true,
      totalMinor: adjustedContractTotalMinor(baseMinor, approvedDeltasMinor),
    };
  } catch (error) {
    if (error instanceof ContractRuleError)
      return { ok: false, reason: "out-of-range" };
    throw error;
  }
}
