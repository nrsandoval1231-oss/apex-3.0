"use client";
// Presentational contract panel: no fetching, no clocks. Every fact comes from props
// and every timestamp the caller supplies is an ISO-8601 UTC instant. Instants are shown
// in the viewer's local time with the UTC time beside it, matching the UTC acceptance input.
import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import type {
  AcceptanceMethod,
  ContractState,
} from "../../../packages/domain/src/contract";
import { Button, EmptyState, StatusBadge } from "./ui";
import { formatStaffDateTime } from "../lib/staff-time";
import "./contract-panel.css";

export type { AcceptanceMethod, ContractState };

/** The only error this module throws for rejected input or an illegal form value. */
export class ContractPanelError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "ContractPanelError";
  }
}

export const ACCEPTANCE_METHODS: readonly AcceptanceMethod[] = [
  "click-accept",
  "e-sign",
  "wet-ink-upload",
];

const MAX_SIGNER_NAME = 200;
const MIN_VOID_REASON = 10;
const MAX_VOID_REASON = 500;
const SHA256_HEX = /^[a-f0-9]{64}$/;
/** Largest signed document the browser will fingerprint (it is read into memory once). */
export const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;

/** Lowercase hex SHA-256 of a file's bytes, computed in the browser. */
export async function sha256OfFile(file: Blob): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle)
    throw new ContractPanelError(
      "This browser cannot fingerprint files here. Open the page over a secure connection.",
    );
  const bytes = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Plain-language file size for the chosen document. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Null when the file can be fingerprinted, otherwise the message to show. */
export function evidenceFileProblem(file: {
  readonly size: number;
}): string | null {
  if (file.size === 0) return "That file is empty. Choose the signed document.";
  if (file.size > MAX_EVIDENCE_BYTES)
    return `That file is ${formatFileSize(file.size)}. Choose a PDF or scan under ${formatFileSize(MAX_EVIDENCE_BYTES)}.`;
  return null;
}

type EvidenceState =
  | { readonly status: "none" }
  | { readonly status: "reading"; readonly name: string; readonly size: number }
  | {
      readonly status: "ready";
      readonly name: string;
      readonly size: number;
      readonly digest: string;
    }
  | {
      readonly status: "error";
      readonly name: string;
      readonly message: string;
    };
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export interface ContractSignerView {
  readonly signerName: string;
  readonly signerEmail: string | null;
  readonly method: AcceptanceMethod;
  readonly acceptedAt: string;
  readonly evidenceSha256: string | null;
}

export interface ContractView {
  readonly id: string;
  readonly state: ContractState;
  readonly versionNumber: number;
  readonly contentHash: string;
  readonly totalMinor: number;
  readonly currency: string;
  readonly termsRevision: string;
  readonly createdAt: string;
  readonly signer: ContractSignerView | null;
  readonly executedAt: string | null;
  readonly voidedAt: string | null;
  readonly voidReason: string | null;
}

export interface RecordAcceptanceInput {
  readonly signerName: string;
  readonly signerEmail: string | null;
  readonly method: AcceptanceMethod;
  readonly acceptedAt: string;
  readonly evidenceSha256: string | null;
}

export interface AcceptanceForm {
  readonly signerName: string;
  readonly signerEmail: string;
  readonly method: AcceptanceMethod;
  readonly acceptedAt: string;
  readonly evidenceSha256: string;
}

export interface AcceptanceDefaults {
  readonly signerName?: string;
  readonly signerEmail?: string | null;
}

/**
 * The current UTC minute as a datetime-local value. Seconds are dropped, so the value is
 * never in the future.
 */
export function currentUtcMinute(now: Date): string {
  return now.toISOString().slice(0, 16);
}

/** The acceptance form before staff type anything, from what is already known. */
export function initialAcceptanceForm(
  defaults?: AcceptanceDefaults,
): AcceptanceForm {
  return {
    signerName: defaults?.signerName?.trim() ?? "",
    signerEmail: defaults?.signerEmail?.trim() ?? "",
    method: "click-accept",
    // The online acknowledgment is not a signature, so its time is never reused here.
    acceptedAt: "",
    evidenceSha256: "",
  };
}

/** Only a signed document has a fingerprint to show; click-to-accept has none. */
export function showsDocumentFingerprint(signer: {
  readonly method: AcceptanceMethod;
  readonly evidenceSha256: string | null;
}): boolean {
  return isEvidenceMethod(signer.method) || signer.evidenceSha256 !== null;
}

export type AcceptanceFieldErrors = Partial<
  Record<keyof AcceptanceForm, string>
>;

export interface ContractPanelProps {
  readonly contract: ContractView | null;
  readonly canCreate: boolean;
  readonly canVoid: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  /** Known facts that start the acceptance form; staff can still change every field. */
  readonly acceptanceDefaults?: AcceptanceDefaults;
  onCreate(): void;
  onRecordAcceptance(input: RecordAcceptanceInput): void;
  onVoid(reason: string): void;
}

const SUPPORTED_CURRENCIES: readonly string[] = ["USD", "CAD", "EUR", "GBP"];

/**
 * Formats integer minor units as a currency string with Intl.NumberFormat. The
 * currency's own fraction digits drive the major-unit value, so cents are never
 * silently dropped for two-decimal currencies (USD, CAD, EUR, GBP).
 */
export function formatMinor(amountMinor: number, currency: string): string {
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor))
    throw new ContractPanelError(
      "Contract total must be a safe integer of minor units.",
    );
  if (typeof currency !== "string" || !SUPPORTED_CURRENCIES.includes(currency))
    throw new ContractPanelError(
      `Currency ${String(currency)} is not supported; use USD, CAD, EUR or GBP.`,
    );
  const digits =
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amountMinor / 10 ** digits);
}

/**
 * Converts a datetime-local form value (interpreted as UTC wall-clock time) to an
 * ISO-8601 UTC instant. No ambient clock or timezone is consulted.
 */
export function localInputToIsoUtc(value: string): string {
  const match = typeof value === "string" ? LOCAL_INPUT.exec(value) : null;
  if (!match)
    throw new ContractPanelError(
      "Acceptance time must be entered as UTC in YYYY-MM-DDTHH:mm form.",
    );
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const instant = new Date(ms);
  if (
    Number.isNaN(ms) ||
    instant.getUTCFullYear() !== year ||
    instant.getUTCMonth() !== month - 1 ||
    instant.getUTCDate() !== day ||
    instant.getUTCHours() !== hour ||
    instant.getUTCMinutes() !== minute ||
    instant.getUTCSeconds() !== second
  )
    throw new ContractPanelError(
      "Acceptance time is not a real calendar instant.",
    );
  return instant.toISOString();
}

/**
 * Validates an ISO-8601 UTC instant and shows it in the staff display (local time with a
 * short zone, then the UTC time); never consults the clock. `timeZone` is for tests.
 */
export function formatContractInstant(iso: string, timeZone?: string): string {
  if (typeof iso !== "string" || !ISO_UTC.test(iso))
    throw new ContractPanelError(
      "Timestamp must be an ISO-8601 UTC instant ending in Z.",
    );
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed))
    throw new ContractPanelError("Timestamp is not a valid instant.");
  // Date.parse normalizes impossible calendar values (e.g. Feb 30 -> Mar 2),
  // so the formatted output must round-trip to the same wall-clock fields.
  const instant = new Date(parsed);
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const [hour, minute, second] = iso.slice(11, 19).split(":").map(Number);
  if (
    instant.getUTCFullYear() !== year ||
    instant.getUTCMonth() !== month - 1 ||
    instant.getUTCDate() !== day ||
    instant.getUTCHours() !== hour ||
    instant.getUTCMinutes() !== minute ||
    instant.getUTCSeconds() !== second
  )
    throw new ContractPanelError(
      "Timestamp is not a real calendar instant in UTC.",
    );
  const local = formatStaffDateTime(parsed, timeZone);
  // The evidence is UTC: show that time too, unless the local zone already is UTC.
  return local.endsWith(" UTC") ? local : `${local} (${iso.slice(11, 16)} UTC)`;
}

function isEvidenceMethod(method: AcceptanceMethod): boolean {
  return method === "e-sign" || method === "wet-ink-upload";
}

/** The missing-file message shows only after a submit attempt or once the file input was used. */
export function showEvidenceError(
  attempted: boolean,
  touched: boolean,
): boolean {
  return attempted || touched;
}

/** Every acceptance-field rule; an empty object means the form is submittable. */
export function acceptanceErrors(form: AcceptanceForm): AcceptanceFieldErrors {
  const errors: AcceptanceFieldErrors = {};
  const signerName = form.signerName.trim();
  if (!signerName) errors.signerName = "Signer name is required.";
  else if (signerName.length > MAX_SIGNER_NAME)
    errors.signerName = `Signer name must be at most ${MAX_SIGNER_NAME} characters.`;
  const signerEmail = form.signerEmail.trim();
  if (signerEmail) {
    if (/\s/.test(signerEmail) || signerEmail.split("@").length !== 2)
      errors.signerEmail = "Signer email must contain exactly one @.";
  }
  if (!ACCEPTANCE_METHODS.includes(form.method))
    errors.method = "Choose click-accept, e-sign or wet-ink-upload.";
  if (!form.acceptedAt) errors.acceptedAt = "Acceptance time is required.";
  else {
    try {
      localInputToIsoUtc(form.acceptedAt);
    } catch (cause) {
      errors.acceptedAt =
        cause instanceof ContractPanelError
          ? cause.message
          : "Acceptance time is invalid.";
    }
  }
  if (isEvidenceMethod(form.method)) {
    const digest = form.evidenceSha256.trim();
    if (!digest)
      errors.evidenceSha256 = `Choose the ${EVIDENCE_NOUN[form.method].toLowerCase()} so its fingerprint can be recorded.`;
    else if (!SHA256_HEX.test(digest))
      errors.evidenceSha256 =
        "Evidence digest must be 64 lowercase hexadecimal characters.";
  }
  return errors;
}

/** The validated callback payload, or null when any field is invalid. */
export function toAcceptanceInput(
  form: AcceptanceForm,
): RecordAcceptanceInput | null {
  if (Object.keys(acceptanceErrors(form)).length > 0) return null;
  return {
    signerName: form.signerName.trim(),
    signerEmail: form.signerEmail.trim() || null,
    method: form.method,
    acceptedAt: localInputToIsoUtc(form.acceptedAt),
    evidenceSha256: isEvidenceMethod(form.method)
      ? form.evidenceSha256.trim()
      : null,
  };
}

/** Null when the void reason is acceptable, otherwise the message to display. */
export function voidReasonError(reason: string): string | null {
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < MIN_VOID_REASON)
    return `Void reason must be at least ${MIN_VOID_REASON} characters.`;
  if (trimmed.length > MAX_VOID_REASON)
    return `Void reason must be at most ${MAX_VOID_REASON} characters.`;
  return null;
}

/** What the evidence file is called for each method that needs one. */
const EVIDENCE_NOUN: Readonly<Record<AcceptanceMethod, string>> = {
  "click-accept": "Acceptance record",
  "e-sign": "Completed e-sign document",
  "wet-ink-upload": "Signed original",
};

const METHOD_LABELS: Readonly<Record<AcceptanceMethod, string>> = {
  "click-accept": "Click to accept",
  "e-sign": "E-sign",
  "wet-ink-upload": "Wet-ink upload",
};

const STATE_LABELS: Readonly<Record<ContractState, string>> = {
  "pending-signature": "Pending signature",
  executed: "Executed",
  voided: "Voided",
};

export function ContractPanel({
  contract,
  canCreate,
  canVoid,
  busy,
  error,
  acceptanceDefaults,
  onCreate,
  onRecordAcceptance,
  onVoid,
}: ContractPanelProps) {
  const [form, setForm] = useState<AcceptanceForm>(() =>
    initialAcceptanceForm(acceptanceDefaults),
  );
  const [attempted, setAttempted] = useState(false);
  // The missing-file message waits until the file input has been used or left.
  const [evidenceTouched, setEvidenceTouched] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [evidence, setEvidence] = useState<EvidenceState>({ status: "none" });
  // Each pick or method change bumps this so a slow read of an earlier file is ignored.
  const readToken = useRef(0);
  const errors = useMemo(() => acceptanceErrors(form), [form]);
  const invalid = Object.keys(errors).length > 0;
  const voidError = voidReason.trim() ? voidReasonError(voidReason) : null;

  function update<K extends keyof AcceptanceForm>(
    field: K,
    value: AcceptanceForm[K],
  ) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function changeMethod(method: AcceptanceMethod) {
    // A fingerprint belongs to one document for one method; never carry it over.
    readToken.current += 1;
    setEvidence({ status: "none" });
    setEvidenceTouched(false);
    setForm((current) => ({ ...current, method, evidenceSha256: "" }));
  }

  async function chooseEvidence(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    setEvidenceTouched(true);
    const token = (readToken.current += 1);
    setForm((current) => ({ ...current, evidenceSha256: "" }));
    if (!file) {
      setEvidence({ status: "none" });
      return;
    }
    const problem = evidenceFileProblem(file);
    if (problem) {
      setEvidence({ status: "error", name: file.name, message: problem });
      return;
    }
    setEvidence({ status: "reading", name: file.name, size: file.size });
    try {
      const digest = await sha256OfFile(file);
      if (token !== readToken.current) return;
      setForm((current) => ({ ...current, evidenceSha256: digest }));
      setEvidence({
        status: "ready",
        name: file.name,
        size: file.size,
        digest,
      });
    } catch (cause) {
      if (token !== readToken.current) return;
      setEvidence({
        status: "error",
        name: file.name,
        message:
          cause instanceof ContractPanelError
            ? cause.message
            : "That file could not be read. It may have changed or moved; choose it again.",
      });
    }
  }

  function submitAcceptance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (busy) return;
    if (invalid) {
      // Move focus to the first field that needs attention so the message is read out.
      const first = (
        [
          ["signerName", "contract-signer-name"],
          ["signerEmail", "contract-signer-email"],
          ["method", "contract-method"],
          ["acceptedAt", "contract-accepted-at"],
          ["evidenceSha256", "contract-evidence"],
        ] as const
      ).find(([field]) => errors[field]);
      if (first) document.getElementById(first[1])?.focus();
      return;
    }
    const input = toAcceptanceInput(form);
    if (input) onRecordAcceptance(input);
  }

  function show(field: keyof AcceptanceForm): boolean {
    return attempted || form[field].trim().length > 0;
  }

  const voided = contract?.state === "voided";
  const canShowVoid = canVoid && !!contract && !voided;

  return (
    <section className="contract-panel" aria-busy={busy || undefined}>
      <div className="contract-panel-head">
        <h2>Contract</h2>
        {contract && <StatusBadge>{STATE_LABELS[contract.state]}</StatusBadge>}
      </div>

      {/* Live region without role="status": the host page owns the status role. */}
      <div
        className="contract-panel-live"
        aria-live="polite"
        aria-atomic="true"
      >
        {error ? <p className="contract-panel-error">{error}</p> : null}
      </div>

      {!contract ? (
        <EmptyState
          kind="locked"
          title="No contract yet"
          description="A contract is created from the proposal version the customer accepted. The accepted version is pinned, so later edits cannot change what was agreed."
          action={
            canCreate ? (
              <Button
                type="button"
                variant="primary"
                onClick={onCreate}
                disabled={busy}
              >
                Create contract
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <dl className="contract-panel-facts">
            <div>
              <dt>Pinned version</dt>
              <dd>Version {contract.versionNumber}</dd>
            </div>
            <div>
              <dt>Content hash</dt>
              <dd>
                <code title={contract.contentHash}>
                  {contract.contentHash.slice(0, 12)}
                </code>
              </dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{formatMinor(contract.totalMinor, contract.currency)}</dd>
            </div>
            <div>
              <dt>Terms revision</dt>
              <dd>{contract.termsRevision}</dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{formatContractInstant(contract.createdAt)}</dd>
            </div>
          </dl>

          {contract.state === "pending-signature" && (
            <form
              className="contract-panel-acceptance"
              noValidate
              onSubmit={submitAcceptance}
              aria-labelledby="contract-acceptance-heading"
            >
              <h3 id="contract-acceptance-heading">
                Record customer acceptance
              </h3>
              <p className="contract-panel-hint">
                Acceptance time is recorded in UTC and cannot be after the
                execution time.
              </p>

              {acceptanceDefaults &&
                (acceptanceDefaults.signerName ||
                  acceptanceDefaults.signerEmail) && (
                  <p className="contract-panel-hint">
                    Name and email were filled in from the customer record;
                    change them if someone else signed.
                  </p>
                )}
              <label htmlFor="contract-signer-name">Signer name</label>
              <input
                id="contract-signer-name"
                name="signerName"
                type="text"
                autoComplete="name"
                value={form.signerName}
                maxLength={MAX_SIGNER_NAME}
                aria-invalid={
                  errors.signerName && show("signerName") ? true : undefined
                }
                aria-describedby={
                  errors.signerName && show("signerName")
                    ? "contract-signer-name-error"
                    : undefined
                }
                onChange={(event) =>
                  update("signerName", event.currentTarget.value)
                }
              />
              {errors.signerName && show("signerName") && (
                <p
                  className="contract-panel-field-error"
                  id="contract-signer-name-error"
                >
                  {errors.signerName}
                </p>
              )}

              <label htmlFor="contract-signer-email">
                Signer email (optional)
              </label>
              <input
                id="contract-signer-email"
                name="signerEmail"
                type="email"
                autoComplete="email"
                value={form.signerEmail}
                aria-invalid={
                  errors.signerEmail && show("signerEmail") ? true : undefined
                }
                aria-describedby={
                  errors.signerEmail && show("signerEmail")
                    ? "contract-signer-email-error"
                    : undefined
                }
                onChange={(event) =>
                  update("signerEmail", event.currentTarget.value)
                }
              />
              {errors.signerEmail && show("signerEmail") && (
                <p
                  className="contract-panel-field-error"
                  id="contract-signer-email-error"
                >
                  {errors.signerEmail}
                </p>
              )}

              <label htmlFor="contract-method">Acceptance method</label>
              <select
                id="contract-method"
                name="method"
                value={form.method}
                onChange={(event) =>
                  changeMethod(event.currentTarget.value as AcceptanceMethod)
                }
              >
                {ACCEPTANCE_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {METHOD_LABELS[method]}
                  </option>
                ))}
              </select>

              <label htmlFor="contract-accepted-at">Accepted at (UTC)</label>
              <input
                id="contract-accepted-at"
                name="acceptedAt"
                type="datetime-local"
                value={form.acceptedAt}
                aria-invalid={
                  errors.acceptedAt && show("acceptedAt") ? true : undefined
                }
                aria-describedby={
                  errors.acceptedAt && show("acceptedAt")
                    ? "contract-accepted-at-error"
                    : undefined
                }
                onChange={(event) =>
                  update("acceptedAt", event.currentTarget.value)
                }
              />
              <button
                type="button"
                className="contract-panel-now"
                onClick={() =>
                  update("acceptedAt", currentUtcMinute(new Date()))
                }
              >
                Use current time
              </button>
              {errors.acceptedAt && show("acceptedAt") && (
                <p
                  className="contract-panel-field-error"
                  id="contract-accepted-at-error"
                >
                  {errors.acceptedAt}
                </p>
              )}

              {isEvidenceMethod(form.method) && (
                <>
                  <label htmlFor="contract-evidence">
                    {EVIDENCE_NOUN[form.method]} (PDF or scan)
                  </label>
                  <input
                    key={form.method}
                    id="contract-evidence"
                    name="evidenceFile"
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.heic,.tif,.tiff,application/pdf,image/*"
                    aria-describedby="contract-evidence-hint contract-evidence-status"
                    aria-invalid={
                      evidence.status === "error" ||
                      (evidence.status === "none" &&
                        showEvidenceError(attempted, evidenceTouched))
                        ? true
                        : undefined
                    }
                    onBlur={() => setEvidenceTouched(true)}
                    onChange={(event) => void chooseEvidence(event)}
                  />
                  <p
                    className="contract-panel-hint"
                    id="contract-evidence-hint"
                  >
                    Keep the signed original; only its fingerprint is recorded.
                    The file is not uploaded or stored.
                  </p>
                  <div id="contract-evidence-status">
                    {/* Only progress and the result are announced; errors announce
                        themselves as alerts and the standing instruction is static. */}
                    <div aria-live="polite" aria-atomic="true">
                      {evidence.status === "reading" && (
                        <p className="contract-panel-hint">
                          Reading {evidence.name} (
                          {formatFileSize(evidence.size)}
                          )…
                        </p>
                      )}
                      {evidence.status === "ready" && (
                        <p className="contract-panel-hint">
                          <strong>{evidence.name}</strong> (
                          {formatFileSize(evidence.size)}). Fingerprint{" "}
                          <code title={evidence.digest}>
                            {evidence.digest.slice(0, 12)}
                          </code>
                        </p>
                      )}
                    </div>
                    {evidence.status === "error" && (
                      <p className="contract-panel-field-error" role="alert">
                        {evidence.name}: {evidence.message}
                      </p>
                    )}
                    {evidence.status === "none" &&
                      errors.evidenceSha256 &&
                      showEvidenceError(attempted, evidenceTouched) && (
                        <p className="contract-panel-field-error">
                          {errors.evidenceSha256}
                        </p>
                      )}
                  </div>
                </>
              )}

              <div className="contract-panel-actions">
                <Button type="submit" variant="primary" disabled={busy}>
                  Record acceptance
                </Button>
              </div>
            </form>
          )}

          {contract.state === "executed" && (
            <div className="contract-panel-executed">
              <h3>Signer evidence</h3>
              {contract.signer ? (
                <dl className="contract-panel-facts">
                  <div>
                    <dt>Signed by</dt>
                    <dd>{contract.signer.signerName}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{contract.signer.signerEmail ?? "Not provided"}</dd>
                  </div>
                  <div>
                    <dt>Method</dt>
                    <dd>{METHOD_LABELS[contract.signer.method]}</dd>
                  </div>
                  <div>
                    <dt>Accepted</dt>
                    <dd>{formatContractInstant(contract.signer.acceptedAt)}</dd>
                  </div>
                  {showsDocumentFingerprint(contract.signer) && (
                    <div>
                      <dt>Signed document fingerprint</dt>
                      <dd>
                        {contract.signer.evidenceSha256 ? (
                          <code title={contract.signer.evidenceSha256}>
                            {contract.signer.evidenceSha256}
                          </code>
                        ) : (
                          "Not recorded"
                        )}
                      </dd>
                    </div>
                  )}
                  {contract.executedAt && (
                    <div>
                      <dt>Executed</dt>
                      <dd>{formatContractInstant(contract.executedAt)}</dd>
                    </div>
                  )}
                </dl>
              ) : (
                <p>Signer evidence is unavailable for this contract.</p>
              )}
              <p className="contract-panel-note">
                Immutable record: this executed contract cannot be edited. It
                can only be voided with a documented reason.
              </p>
            </div>
          )}

          {contract.state === "voided" && (
            <div className="contract-panel-voided">
              <h3>Voided contract</h3>
              <dl className="contract-panel-facts">
                <div>
                  <dt>Voided</dt>
                  <dd>
                    {contract.voidedAt
                      ? formatContractInstant(contract.voidedAt)
                      : "Date unavailable"}
                  </dd>
                </div>
                <div>
                  <dt>Reason</dt>
                  <dd>{contract.voidReason ?? "No reason recorded"}</dd>
                </div>
              </dl>
              <p className="contract-panel-note">
                This contract is void and cannot be reinstated.
              </p>
            </div>
          )}

          {canShowVoid && (
            <div className="contract-panel-void">
              {!voidOpen ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setVoidOpen(true)}
                  disabled={busy}
                >
                  Void contract
                </Button>
              ) : (
                <div>
                  <h3>Void this contract</h3>
                  <p className="contract-panel-hint">
                    Voiding is permanent. A reason between {MIN_VOID_REASON} and{" "}
                    {MAX_VOID_REASON} characters is recorded with the contract.
                  </p>
                  <label htmlFor="contract-void-reason">
                    Void reason ({MIN_VOID_REASON}–{MAX_VOID_REASON} characters)
                  </label>
                  <textarea
                    id="contract-void-reason"
                    name="voidReason"
                    rows={3}
                    value={voidReason}
                    maxLength={MAX_VOID_REASON}
                    aria-invalid={voidError ? true : undefined}
                    aria-describedby={
                      voidError ? "contract-void-reason-error" : undefined
                    }
                    onChange={(event) =>
                      setVoidReason(event.currentTarget.value)
                    }
                  />
                  <p className="contract-panel-hint">
                    {voidReason.trim().length}/{MAX_VOID_REASON} characters
                  </p>
                  {voidError && (
                    <p
                      className="contract-panel-field-error"
                      id="contract-void-reason-error"
                    >
                      {voidError}
                    </p>
                  )}
                  <div className="contract-panel-actions">
                    <Button
                      type="button"
                      variant="primary"
                      disabled={busy || voidError !== null}
                      onClick={() => onVoid(voidReason.trim())}
                    >
                      Confirm void
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setVoidOpen(false);
                        setVoidReason("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
