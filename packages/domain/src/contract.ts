// Contract execution and customer acceptance. Pure and deterministic: callers inject all times.
import type { UserRole } from "./lifecycle";
import type { Money, ProposalWorkflowState } from "./proposal";
import { canonicalProposalJson } from "./proposal";

/**
 * The only error type the contract domain throws. Every rejected input or illegal
 * transition raises ContractError so callers can distinguish expected validation
 * failures from programming errors.
 */
export class ContractError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "ContractError";
  }
}

export type ContractState = "pending-signature" | "executed" | "voided";
export type AcceptanceMethod = "click-accept" | "e-sign" | "wet-ink-upload";

export interface SignerEvidence {
  readonly signerName: string;
  readonly signerEmail: string | null;
  readonly method: AcceptanceMethod;
  readonly acceptedAt: string;
  readonly contentHash: string;
  readonly evidenceSha256: string | null;
  readonly ipAddress: string | null;
}

export interface Contract {
  readonly id: string;
  readonly tenantId: string;
  /** The customer who owns the accepted proposal; required to plan a job. */
  readonly customerId: string;
  /** The serviced property, or null when the customer has none on file. */
  readonly propertyId: string | null;
  readonly proposalId: string;
  readonly versionId: string;
  readonly contentHash: string;
  readonly total: Money;
  readonly termsRevision: string;
  readonly state: ContractState;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly signer: SignerEvidence | null;
  readonly executedAt: string | null;
  readonly voidedAt: string | null;
  readonly voidReason: string | null;
}

export interface CreateContractInput {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly propertyId: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly termsRevision: string;
  readonly proposalState: ProposalWorkflowState;
  readonly version: {
    readonly id: string;
    readonly proposalId: string;
    readonly contentHash: string;
    readonly total: Money;
  };
  readonly approval: {
    readonly versionId: string;
    readonly contentHash: string;
    readonly actorId: string;
    readonly approvedAt: string;
  };
}

export interface VoidContractContext {
  readonly actorId: string;
  readonly actorRole: UserRole;
  readonly reason: string;
  readonly now: string;
}

const currencies: readonly string[] = ["USD", "CAD", "EUR", "GBP"];
const methods: readonly string[] = ["click-accept", "e-sign", "wet-ink-upload"];
const states: readonly string[] = ["pending-signature", "executed", "voided"];
const SHA256_HEX = /^[a-f0-9]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const MAX_SIGNER_NAME = 200;
const MIN_VOID_REASON = 10;
const MAX_VOID_REASON = 500;

const VOID_ROLES: readonly UserRole[] = ["owner", "admin"];

/** Epoch milliseconds for an ISO-8601 UTC instant; rejects anything else. */
function isoInstant(value: unknown, label: string): number {
  if (typeof value !== "string" || !ISO_UTC.test(value))
    throw new ContractError(
      `${label} must be an ISO-8601 UTC timestamp ending in Z.`,
    );
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed))
    throw new ContractError(`${label} is not a valid instant.`);
  return parsed;
}

function requireText(value: unknown, label: string, max = 500): string {
  if (typeof value !== "string" || !value.trim())
    throw new ContractError(`${label} must be non-empty text.`);
  if (value.trim().length > max)
    throw new ContractError(`${label} must be at most ${max} characters.`);
  return value.trim();
}

function requireHash(value: unknown, label: string): string {
  if (typeof value !== "string" || !SHA256_HEX.test(value))
    throw new ContractError(
      `${label} must be 64 lowercase hexadecimal characters.`,
    );
  return value;
}

function requirePositiveMoney(value: unknown, label: string): Money {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ContractError(`${label} must be a money value.`);
  const money = value as Partial<Money>;
  if (
    typeof money.currency !== "string" ||
    !currencies.includes(money.currency)
  )
    throw new ContractError(`${label} currency must be USD, CAD, EUR or GBP.`);
  if (
    typeof money.amountMinor !== "number" ||
    !Number.isSafeInteger(money.amountMinor) ||
    money.amountMinor <= 0
  )
    throw new ContractError(
      `${label} must be a positive safe integer of minor units.`,
    );
  return { currency: money.currency, amountMinor: money.amountMinor };
}

function requireState(value: unknown, label: string): ContractState {
  if (typeof value !== "string" || !states.includes(value))
    throw new ContractError(`${label} is not a known contract state.`);
  return value as ContractState;
}

/**
 * Freezes an approved proposal version into a pending-signature contract. The
 * approval must reference exactly the version being contracted.
 */
export function createContractFromProposal(
  input: CreateContractInput,
): Contract {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new ContractError("Contract input must be an object.");
  const id = requireText(input.id, "Contract identity");
  const tenantId = requireText(input.tenantId, "Tenant identity");
  const customerId = requireText(input.customerId, "Customer identity");
  const propertyId =
    input.propertyId === null
      ? null
      : requireText(input.propertyId, "Property identity");
  const createdBy = requireText(input.createdBy, "Contract author");
  const termsRevision = requireText(input.termsRevision, "Terms revision");
  const createdAt = requireText(input.createdAt, "Contract creation time");
  isoInstant(createdAt, "Contract creation time");
  if (input.proposalState !== "accepted")
    throw new ContractError(
      "A contract can only be created from a proposal the customer accepted.",
    );
  const version = input.version;
  if (!version || typeof version !== "object" || Array.isArray(version))
    throw new ContractError("Proposal version must be an object.");
  const versionId = requireText(version.id, "Proposal version identity");
  const proposalId = requireText(version.proposalId, "Proposal identity");
  const contentHash = requireHash(version.contentHash, "Proposal content hash");
  const total = requirePositiveMoney(version.total, "Contract total");
  const approval = input.approval;
  if (!approval || typeof approval !== "object" || Array.isArray(approval))
    throw new ContractError("Proposal approval must be an object.");
  const approvalVersionId = requireText(
    approval.versionId,
    "Approved version identity",
  );
  const approvalHash = requireHash(
    approval.contentHash,
    "Approved content hash",
  );
  requireText(approval.actorId, "Approval actor");
  isoInstant(approval.approvedAt, "Approval time");
  if (approvalVersionId !== versionId)
    throw new ContractError(
      "The approved version is not the proposal version being contracted.",
    );
  if (approvalHash !== contentHash)
    throw new ContractError(
      "The approved content hash does not match the proposal version.",
    );
  return {
    id,
    tenantId,
    customerId,
    propertyId,
    proposalId,
    versionId,
    contentHash,
    total,
    termsRevision,
    state: "pending-signature",
    createdBy,
    createdAt,
    signer: null,
    executedAt: null,
    voidedAt: null,
    voidReason: null,
  };
}

/** Validates the signed-evidence rules and returns a normalized, frozen copy. */
function requireEvidence(
  evidence: SignerEvidence,
  contract: Contract,
  nowMs: number,
): SignerEvidence {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence))
    throw new ContractError("Signer evidence must be an object.");
  const signerName = requireText(
    evidence.signerName,
    "Signer name",
    MAX_SIGNER_NAME,
  );
  const signerEmail = evidence.signerEmail;
  if (signerEmail !== null) {
    if (typeof signerEmail !== "string" || signerEmail.split("@").length !== 2)
      throw new ContractError(
        "Signer email must contain exactly one @ or be null.",
      );
  }
  const method = evidence.method;
  if (typeof method !== "string" || !methods.includes(method))
    throw new ContractError(
      "Signature method must be click-accept, e-sign or wet-ink-upload.",
    );
  const contentHash = requireHash(evidence.contentHash, "Signed content hash");
  if (contentHash !== contract.contentHash)
    throw new ContractError(
      "The customer signed a different proposal version than this contract.",
    );
  const acceptedAt = requireText(evidence.acceptedAt, "Acceptance time");
  const acceptedAtMs = isoInstant(acceptedAt, "Acceptance time");
  if (acceptedAtMs > nowMs)
    throw new ContractError(
      "Acceptance time cannot be later than the execution time.",
    );
  let evidenceSha256: string | null = null;
  if (evidence.evidenceSha256 !== null && evidence.evidenceSha256 !== undefined)
    evidenceSha256 = requireHash(
      evidence.evidenceSha256,
      "Signature evidence digest",
    );
  if (
    (method === "e-sign" || method === "wet-ink-upload") &&
    evidenceSha256 === null
  )
    throw new ContractError(
      `Signature method ${method} requires a 64-character evidence digest.`,
    );
  let ipAddress: string | null = null;
  if (evidence.ipAddress !== null && evidence.ipAddress !== undefined) {
    if (typeof evidence.ipAddress !== "string" || !evidence.ipAddress.trim())
      throw new ContractError(
        "Signer IP address must be non-empty text or null.",
      );
    ipAddress = evidence.ipAddress.trim();
  }
  // The IP is the network address the acceptance was recorded from (staff
  // device behind Cloudflare), not signer evidence, so it is optional. A click
  // acceptance is evidenced by the recording member's attestation and the
  // exact content hash, both persisted with the acceptance.
  return Object.freeze({
    signerName,
    signerEmail,
    method,
    acceptedAt,
    contentHash,
    evidenceSha256,
    ipAddress,
  });
}

/**
 * Records customer acceptance. Returns a new contract; the input is never mutated.
 * Only a pending-signature contract can be executed.
 */
export function executeContract(
  contract: Contract,
  evidence: SignerEvidence,
  now: string,
): Contract {
  if (!contract || typeof contract !== "object")
    throw new ContractError("Contract must be an object.");
  const state = requireState(contract.state, "Contract state");
  if (state !== "pending-signature")
    throw new ContractError(
      "Only a pending-signature contract can be executed.",
    );
  const nowMs = isoInstant(now, "Execution time");
  const signer = requireEvidence(evidence, contract, nowMs);
  return {
    ...contract,
    total: { ...contract.total },
    state: "executed",
    signer,
    executedAt: now,
  };
}

/**
 * Voids a pending or executed contract. Voiding is terminal and requires an
 * owner or administrator plus a documented reason.
 */
export function voidContract(
  contract: Contract,
  ctx: VoidContractContext,
): Contract {
  if (!contract || typeof contract !== "object")
    throw new ContractError("Contract must be an object.");
  if (!ctx || typeof ctx !== "object")
    throw new ContractError("Void context must be an object.");
  const from = requireState(contract.state, "Contract state");
  if (from === "voided")
    throw new ContractError(
      "A voided contract is terminal and cannot be voided again.",
    );
  requireText(ctx.actorId, "Voiding actor");
  if (!VOID_ROLES.includes(ctx.actorRole))
    throw new ContractError(
      "Only an owner or administrator may void a contract.",
    );
  if (typeof ctx.reason !== "string")
    throw new ContractError("A void reason is required.");
  const reason = ctx.reason.trim();
  if (reason.length < MIN_VOID_REASON || reason.length > MAX_VOID_REASON)
    throw new ContractError(
      `Void reason must be ${MIN_VOID_REASON}–${MAX_VOID_REASON} characters after trimming.`,
    );
  const now = requireText(ctx.now, "Void time");
  isoInstant(now, "Void time");
  assertContractTransition(from, "voided");
  return {
    ...contract,
    total: { ...contract.total },
    state: "voided",
    voidedAt: now,
    voidReason: reason,
  };
}

const LEGAL_EDGES: Readonly<Record<ContractState, readonly ContractState[]>> = {
  "pending-signature": ["executed", "voided"],
  executed: ["voided"],
  voided: [],
};

/** The complete contract state machine; every other edge is illegal. */
export function assertContractTransition(
  from: ContractState,
  to: ContractState,
): void {
  const source = requireState(from, "Source contract state");
  const target = requireState(to, "Target contract state");
  if (!LEGAL_EDGES[source].includes(target))
    throw new ContractError(
      `Illegal contract transition from ${source} to ${target}.`,
    );
}

/**
 * SHA-256 over the canonical immutable contract fields. The digest is a stable
 * fingerprint of the executed agreement, including signer evidence.
 */
export async function contractEvidenceDigest(
  contract: Contract,
): Promise<string> {
  if (!contract || typeof contract !== "object")
    throw new ContractError("Contract must be an object.");
  const canonical = canonicalProposalJson({
    id: contract.id,
    tenantId: contract.tenantId,
    customerId: contract.customerId,
    propertyId: contract.propertyId,
    proposalId: contract.proposalId,
    versionId: contract.versionId,
    contentHash: contract.contentHash,
    total: contract.total,
    termsRevision: contract.termsRevision,
    signer: contract.signer,
    executedAt: contract.executedAt,
  });
  const platform = globalThis as unknown as {
    TextEncoder: new () => { encode(value: string): Uint8Array };
    crypto: {
      subtle: {
        digest(algorithm: string, value: Uint8Array): Promise<ArrayBuffer>;
      };
    };
  };
  const digest = await platform.crypto.subtle.digest(
    "SHA-256",
    new platform.TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Only a pending-signature contract may have its commercial terms modified. */
export function isContractMutable(contract: Contract): boolean {
  if (!contract || typeof contract !== "object") return false;
  return contract.state === "pending-signature";
}
