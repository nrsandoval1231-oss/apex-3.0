"use client";
// Client container for the contract panel: it owns fetch, idempotency keys and
// the contract state. ContractPanel stays presentational, so every server row
// crosses this module's only mapper, toContractView, before it is displayed.
import { useCallback, useEffect, useRef, useState } from "react";
import { readJsonBody } from "../lib/read-json";
import {
  ContractPanel,
  type AcceptanceDefaults,
  type AcceptanceMethod,
  type ContractState,
  type ContractView,
  type RecordAcceptanceInput,
} from "./contract-panel";
import type { Currency } from "../../../packages/domain/src/proposal";
import { BillingScheduleForm } from "./billing-schedule-form";

/** The only error this module throws for a rejected row or an invalid version. */
export class ProposalContractError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "ProposalContractError";
  }
}

export interface ContractAcceptanceRow {
  readonly signerName: string;
  readonly signerEmail: string | null;
  readonly method: AcceptanceMethod;
  readonly acceptedAt: string;
  readonly evidenceSha256: string | null;
}

/** The API row shape for GET /api/contracts and every contract mutation. */
export interface ContractRow {
  readonly id: string;
  readonly state: ContractState;
  readonly versionId: string;
  readonly contentHash: string;
  readonly totalMinor: number;
  readonly currency: string;
  readonly termsRevision: string;
  readonly createdAt: string;
  readonly executedAt: string | null;
  readonly voidedAt: string | null;
  readonly voidReason: string | null;
  readonly acceptance: ContractAcceptanceRow | null;
}

const STATES: readonly string[] = ["pending-signature", "executed", "voided"];
const METHODS: readonly string[] = ["click-accept", "e-sign", "wet-ink-upload"];
const CURRENCIES: readonly string[] = ["USD", "CAD", "EUR", "GBP"];
const SHA256_HEX = /^[a-f0-9]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const MAX_SIGNER_NAME = 200;
const MAX_VOID_REASON = 500;

export const DEFAULT_TERMS_REVISION = "standard-v1";

function requireText(value: unknown, label: string, max = 500): string {
  if (typeof value !== "string" || !value.trim())
    throw new ProposalContractError(`${label} must be non-empty text.`);
  const trimmed = value.trim();
  if (trimmed.length > max)
    throw new ProposalContractError(
      `${label} must be at most ${max} characters.`,
    );
  return trimmed;
}

function requireInstant(value: unknown, label: string): string {
  if (typeof value !== "string" || !ISO_UTC.test(value))
    throw new ProposalContractError(
      `${label} must be an ISO-8601 UTC timestamp ending in Z.`,
    );
  const parsed = Date.parse(value);
  const instant = new Date(parsed);
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const [hour, minute, second] = value.slice(11, 19).split(":").map(Number);
  if (
    !Number.isFinite(parsed) ||
    instant.getUTCFullYear() !== year ||
    instant.getUTCMonth() !== month - 1 ||
    instant.getUTCDate() !== day ||
    instant.getUTCHours() !== hour ||
    instant.getUTCMinutes() !== minute ||
    instant.getUTCSeconds() !== second
  )
    throw new ProposalContractError(
      `${label} is not a real calendar instant in UTC.`,
    );
  return value;
}

function requireState(value: unknown): ContractState {
  if (typeof value !== "string" || !STATES.includes(value))
    throw new ProposalContractError("Contract state is not a known state.");
  return value as ContractState;
}

function requireAcceptance(row: ContractAcceptanceRow): ContractView["signer"] {
  if (!row || typeof row !== "object" || Array.isArray(row))
    throw new ProposalContractError("Contract acceptance must be an object.");
  const signerName = requireText(
    row.signerName,
    "Signer name",
    MAX_SIGNER_NAME,
  );
  const signerEmail =
    row.signerEmail === null
      ? null
      : requireText(row.signerEmail, "Signer email", 254);
  if (typeof row.method !== "string" || !METHODS.includes(row.method))
    throw new ProposalContractError(
      "Signature method must be click-accept, e-sign or wet-ink-upload.",
    );
  const acceptedAt = requireInstant(row.acceptedAt, "Acceptance time");
  let evidenceSha256: string | null = null;
  if (row.evidenceSha256 !== null) {
    if (
      typeof row.evidenceSha256 !== "string" ||
      !SHA256_HEX.test(row.evidenceSha256)
    )
      throw new ProposalContractError(
        "Signature evidence digest must be 64 lowercase hexadecimal characters.",
      );
    evidenceSha256 = row.evidenceSha256;
  }
  return {
    signerName,
    signerEmail,
    method: row.method,
    acceptedAt,
    evidenceSha256,
  };
}

/**
 * Maps one API contract row to the panel view. Pure and total over valid input:
 * every invalid field throws ProposalContractError so the container never hands
 * the panel a row it would crash on while rendering.
 */
export function toContractView(
  row: ContractRow,
  versionNumber: number,
): ContractView {
  if (!row || typeof row !== "object" || Array.isArray(row))
    throw new ProposalContractError("Contract row must be an object.");
  if (
    typeof versionNumber !== "number" ||
    !Number.isSafeInteger(versionNumber) ||
    versionNumber < 1
  )
    throw new ProposalContractError(
      "Contract version number must be a positive integer.",
    );
  const id = requireText(row.id, "Contract identity");
  const state = requireState(row.state);
  requireText(row.versionId, "Pinned proposal version identity");
  if (typeof row.contentHash !== "string" || !SHA256_HEX.test(row.contentHash))
    throw new ProposalContractError(
      "Contract content hash must be 64 lowercase hexadecimal characters.",
    );
  if (
    typeof row.totalMinor !== "number" ||
    !Number.isSafeInteger(row.totalMinor)
  )
    throw new ProposalContractError(
      "Contract total must be a safe integer of minor units.",
    );
  if (typeof row.currency !== "string" || !CURRENCIES.includes(row.currency))
    throw new ProposalContractError(
      "Contract currency must be USD, CAD, EUR or GBP.",
    );
  const termsRevision = requireText(row.termsRevision, "Terms revision", 100);
  const createdAt = requireInstant(row.createdAt, "Contract creation time");
  const executedAt =
    row.executedAt === null
      ? null
      : requireInstant(row.executedAt, "Execution time");
  const voidedAt =
    row.voidedAt === null ? null : requireInstant(row.voidedAt, "Void time");
  const voidReason =
    row.voidReason === null
      ? null
      : requireText(row.voidReason, "Void reason", MAX_VOID_REASON);
  const signer =
    row.acceptance === null ? null : requireAcceptance(row.acceptance);
  return {
    id,
    state,
    versionNumber,
    contentHash: row.contentHash,
    totalMinor: row.totalMinor,
    currency: row.currency,
    termsRevision,
    createdAt,
    signer,
    executedAt,
    voidedAt,
    voidReason,
  };
}

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export interface ProposalContractProps {
  readonly proposalId: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly termsRevision?: string;
  /** Manager or administrator; gates contract creation and voiding. */
  readonly canManage: boolean;
  /** Signer details already known (customer and online acknowledgment). */
  readonly acceptanceDefaults?: AcceptanceDefaults;
  /** Told the contract's state whenever it is loaded or changes (null: no contract). */
  readonly onContractState?: (state: ContractState | null) => void;
}

export function ProposalContract({
  proposalId,
  versionId,
  versionNumber,
  termsRevision = DEFAULT_TERMS_REVISION,
  canManage,
  acceptanceDefaults,
  onContractState,
}: ProposalContractProps) {
  const [contract, setContract] = useState<ContractView | null>(null);
  const reportState = useRef(onContractState);
  useEffect(() => {
    reportState.current = onContractState;
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  // Only a loaded answer is reported, so a reload never looks like "no contract".
  const contractState = contract?.state ?? null;
  const failedWithoutContract = error !== null && contract === null;
  useEffect(() => {
    if (!loading && !failedWithoutContract)
      reportState.current?.(contractState);
  }, [contractState, loading, failedWithoutContract]);

  const load = useCallback(async () => {
    const response = await fetch(
      `/api/contracts?proposalId=${encodeURIComponent(proposalId)}`,
      { cache: "no-store" },
    );
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(result.error ?? "Contract information is unavailable.");
    const row = result.contract as ContractRow | null | undefined;
    return row === null || row === undefined
      ? null
      : toContractView(row, versionNumber);
  }, [proposalId, versionNumber]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setContract(null);
    void load()
      .then((view) => {
        if (alive) setContract(view);
      })
      .catch((cause) => {
        if (alive) setError(messageOf(cause, "Could not load the contract."));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [load]);

  /** One idempotency key per distinct payload until that payload succeeds. */
  function keyFor(value: unknown): string {
    const signature = JSON.stringify(value);
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    return attempt.current.key;
  }

  async function send(
    path: string,
    payload: Record<string, unknown>,
  ): Promise<ContractView> {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(
        result.error ?? "The contract could not be updated. Please retry.",
      );
    attempt.current = null;
    const row = result.contract as ContractRow | undefined;
    if (!row)
      throw new Error("The server did not return the updated contract.");
    return toContractView(row, versionNumber);
  }

  async function mutate(path: string, payload: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setContract(await send(path, payload));
    } catch (cause) {
      setError(messageOf(cause, "The contract could not be updated."));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    const body = { proposalId, versionId, termsRevision };
    await mutate("/api/contracts", {
      ...body,
      idempotencyKey: keyFor(body),
    });
  }

  async function recordAcceptance(input: RecordAcceptanceInput) {
    if (!contract) return;
    const body = {
      action: "execute",
      signerName: input.signerName,
      signerEmail: input.signerEmail,
      method: input.method,
      acceptedAt: input.acceptedAt,
      contentHash: contract.contentHash,
      evidenceSha256: input.evidenceSha256,
    };
    await mutate(`/api/contracts/${encodeURIComponent(contract.id)}/actions`, {
      ...body,
      idempotencyKey: keyFor(body),
    });
  }

  async function voidContract(reason: string) {
    if (!contract) return;
    const body = { action: "void", reason };
    await mutate(`/api/contracts/${encodeURIComponent(contract.id)}/actions`, {
      ...body,
      idempotencyKey: keyFor(body),
    });
  }

  return (
    <>
      <ContractPanel
        contract={contract}
        canCreate={canManage}
        canVoid={canManage}
        busy={busy || loading}
        error={error}
        acceptanceDefaults={acceptanceDefaults}
        onCreate={() => void create()}
        onRecordAcceptance={(input) => void recordAcceptance(input)}
        onVoid={(reason) => void voidContract(reason)}
      />
      {contract?.state === "executed" && canManage && (
        <BillingScheduleForm
          contractId={contract.id}
          totalMinor={contract.totalMinor}
          currency={contract.currency as Currency}
        />
      )}
    </>
  );
}
