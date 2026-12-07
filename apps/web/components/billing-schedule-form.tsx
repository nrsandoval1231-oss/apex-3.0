"use client";
// Billing schedule form: shown only once a contract is executed. The pure
// helpers below turn editable term rows into domain terms and preview the exact
// per-milestone cents with buildBillingSchedule, so the browser never does money
// arithmetic of its own.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  buildBillingSchedule,
  BillingError,
  type BillingMilestone,
  type BillingTerm,
  type BillingTrigger,
} from "../../../packages/domain/src/billing";
import type { Currency, Money } from "../../../packages/domain/src/proposal";
import { readJsonBody } from "../lib/read-json";
import { formatMinor } from "./contract-panel";
import { statusLabel } from "../lib/status-label";
import { Button } from "./ui";
import "./contract-panel.css";

/** The only error this module throws for a rejected row or invalid term. */
export class BillingScheduleFormError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "BillingScheduleFormError";
  }
}

/** Kinds a contract schedule may carry; change orders are issued separately. */
export type BillingTermKind = "deposit" | "progress" | "final";
export type BillingTermBasis = "percent" | "fixed";
export type BillingTermTriggerType =
  "contract-executed" | "substantial-completion";

/** One editable row in the form. `value` is percent text or dollar text. */
export interface BillingTermRow {
  readonly id: string;
  readonly label: string;
  readonly kind: BillingTermKind;
  readonly basis: BillingTermBasis;
  readonly value: string;
  readonly trigger: BillingTermTriggerType;
}

export interface BillingScheduleFormProps {
  readonly contractId: string;
  readonly totalMinor: number;
  readonly currency: Currency;
}

export const MAX_TERMS = 20;

const KINDS: readonly BillingTermKind[] = ["deposit", "progress", "final"];
const BASES: readonly BillingTermBasis[] = ["percent", "fixed"];
const TRIGGERS: readonly BillingTermTriggerType[] = [
  "contract-executed",
  "substantial-completion",
];

const DOLLARS = /^(\d+)(?:\.(\d{1,2}))?$/;
const PERCENT = /^(\d{1,3})(?:\.(\d{1,2}))?$/;
const MAX_BPS = 10_000;

/** Converts exact dollar text to integer minor units without float math. */
export function parseDollarsToMinor(value: string): number {
  if (typeof value !== "string")
    throw new BillingScheduleFormError(
      "Dollar amount must be entered as text.",
    );
  const match = DOLLARS.exec(value.trim());
  if (!match)
    throw new BillingScheduleFormError(
      `Dollar amount "${value}" must be a positive number with at most two decimals.`,
    );
  const minor =
    BigInt(match[1] ?? "0") * BigInt(100) +
    BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER))
    throw new BillingScheduleFormError(
      "Dollar amount exceeds the safe integer range of minor units.",
    );
  return Number(minor);
}

/** Converts exact percent text to basis points without float math. */
export function parsePercentToBps(value: string): number {
  if (typeof value !== "string")
    throw new BillingScheduleFormError("Percent must be entered as text.");
  const match = PERCENT.exec(value.trim());
  if (!match)
    throw new BillingScheduleFormError(
      `Percent "${value}" must be a number from 0 to 100 with at most two decimals.`,
    );
  const bps =
    Number(match[1] ?? "0") * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (bps > MAX_BPS)
    throw new BillingScheduleFormError(
      `Percent "${value}" must not exceed 100.`,
    );
  return bps;
}

function toTrigger(type: BillingTermTriggerType): BillingTrigger {
  return type === "contract-executed"
    ? { type: "contract-executed" }
    : { type: "substantial-completion" };
}

/**
 * Maps editable rows to the domain terms the API request carries. Every reject
 * throws BillingScheduleFormError so the form can show the message inline.
 */
export function toBillingTerms(rows: readonly BillingTermRow[]): BillingTerm[] {
  if (!Array.isArray(rows) || rows.length === 0)
    throw new BillingScheduleFormError(
      "A billing schedule requires at least one term.",
    );
  if (rows.length > MAX_TERMS)
    throw new BillingScheduleFormError(
      `A billing schedule may not exceed ${MAX_TERMS} terms.`,
    );
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const name = `Term ${index + 1}`;
    if (typeof row.id !== "string" || !row.id.trim())
      throw new BillingScheduleFormError(`${name} id must be non-empty text.`);
    const id = row.id.trim();
    if (seen.has(id))
      throw new BillingScheduleFormError(`Duplicate billing term id "${id}".`);
    seen.add(id);
    if (!KINDS.includes(row.kind))
      throw new BillingScheduleFormError(
        `${name} kind must be deposit, progress or final.`,
      );
    if (!BASES.includes(row.basis))
      throw new BillingScheduleFormError(
        `${name} basis must be percent or fixed.`,
      );
    if (!TRIGGERS.includes(row.trigger))
      throw new BillingScheduleFormError(`${name} trigger is not supported.`);
    const label = typeof row.label === "string" ? row.label.trim() : "";
    if (!label)
      throw new BillingScheduleFormError(`${name} label must be non-empty.`);
    if (label.length > 120)
      throw new BillingScheduleFormError(
        `${name} label must be at most 120 characters.`,
      );
    const basis: BillingTerm["basis"] =
      row.basis === "percent"
        ? { type: "percent", bps: parsePercentToBps(row.value) }
        : { type: "fixed", amountMinor: parseDollarsToMinor(row.value) };
    return {
      id,
      kind: row.kind,
      label,
      basis,
      trigger: toTrigger(row.trigger),
    };
  });
}

export type BillingPreview =
  | {
      readonly ok: true;
      readonly milestones: readonly BillingMilestone[];
      readonly totalMinor: number;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Computes the exact schedule the server would build, or the domain's rejection
 * message. Pure: it never fetches and never consults a clock.
 */
export function previewBillingSchedule(
  rows: readonly BillingTermRow[],
  contractTotal: Money,
): BillingPreview {
  try {
    const milestones = buildBillingSchedule(
      contractTotal,
      toBillingTerms(rows),
    );
    return {
      ok: true,
      milestones,
      totalMinor: milestones.reduce(
        (sum, milestone) => sum + milestone.amount.amountMinor,
        0,
      ),
    };
  } catch (cause) {
    if (
      cause instanceof BillingError ||
      cause instanceof BillingScheduleFormError
    )
      return { ok: false, error: cause.message };
    throw cause;
  }
}

export const DEFAULT_TERM_ROWS: readonly BillingTermRow[] = [
  {
    id: "deposit",
    label: "Deposit",
    kind: "deposit",
    basis: "percent",
    value: "30",
    trigger: "contract-executed",
  },
  {
    id: "progress",
    label: "Progress",
    kind: "progress",
    basis: "percent",
    value: "40",
    trigger: "substantial-completion",
  },
  {
    id: "final",
    label: "Final",
    kind: "final",
    basis: "percent",
    value: "30",
    trigger: "substantial-completion",
  },
];

const KIND_LABELS: Readonly<Record<BillingTermKind, string>> = {
  deposit: "Deposit",
  progress: "Progress",
  final: "Final",
};

/** Words for a stored milestone kind, including the change orders issued after the schedule. */
export function milestoneKindLabel(kind: string): string {
  return kind === "change-order"
    ? "Change order"
    : (KIND_LABELS[kind as BillingTermKind] ?? statusLabel(kind));
}

/**
 * "Label · Kind", without repeating the kind when the label already says it
 * ("Deposit", "Change order #1").
 */
export function milestoneHeading(label: string, kindLabel: string): string {
  const text = label.trim().toLowerCase();
  const kind = kindLabel.trim().toLowerCase();
  return text === kind || text.startsWith(`${kind} `)
    ? label
    : `${label} · ${kindLabel}`;
}

const TRIGGER_LABELS: Readonly<Record<BillingTermTriggerType, string>> = {
  "contract-executed": "Contract executed",
  "substantial-completion": "Substantial completion",
};

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export function BillingScheduleForm({
  contractId,
  totalMinor,
  currency,
}: BillingScheduleFormProps) {
  const [milestones, setMilestones] = useState<
    readonly BillingMilestone[] | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] =
    useState<readonly BillingTermRow[]>(DEFAULT_TERM_ROWS);
  const nextId = useRef(1);

  const load = useCallback(async () => {
    const response = await fetch(
      `/api/contracts/${encodeURIComponent(contractId)}/billing`,
      { cache: "no-store" },
    );
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(result.error ?? "Billing information is unavailable.");
    if (result.milestones === undefined || result.milestones === null)
      return [];
    if (!Array.isArray(result.milestones))
      throw new Error("The server returned an invalid billing schedule.");
    return result.milestones as readonly BillingMilestone[];
  }, [contractId]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    void load()
      .then((schedule) => {
        if (alive) setMilestones(schedule);
      })
      .catch((cause) => {
        if (alive)
          setError(messageOf(cause, "Could not load the billing schedule."));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [load]);

  const preview = useMemo(
    () => previewBillingSchedule(rows, { currency, amountMinor: totalMinor }),
    [rows, currency, totalMinor],
  );

  function newRowId(): string {
    let candidate = `term-${nextId.current}`;
    while (rows.some((row) => row.id === candidate)) {
      nextId.current += 1;
      candidate = `term-${nextId.current}`;
    }
    nextId.current += 1;
    return candidate;
  }

  function updateRow(
    id: string,
    patch: Partial<Omit<BillingTermRow, "id">>,
  ): void {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  }

  function addRow(): void {
    if (rows.length >= MAX_TERMS) return;
    setRows((current) => [
      ...current,
      {
        id: newRowId(),
        label: "Progress",
        kind: "progress",
        basis: "percent",
        value: "0",
        trigger: "substantial-completion",
      },
    ]);
  }

  function removeRow(id: string): void {
    setRows((current) => current.filter((row) => row.id !== id));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !preview.ok) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/contracts/${encodeURIComponent(contractId)}/billing`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: crypto.randomUUID(),
            contractId,
            terms: toBillingTerms(rows),
          }),
        },
      );
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          result.error ??
            "The billing schedule could not be saved. Please retry.",
        );
      setMilestones(await load());
    } catch (cause) {
      setError(messageOf(cause, "The billing schedule could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="contract-panel" aria-busy="true">
        <p className="contract-panel-hint">Loading billing schedule…</p>
      </section>
    );
  }

  if (milestones && milestones.length > 0) {
    return (
      <section
        className="contract-panel"
        aria-labelledby="billing-schedule-heading"
      >
        <div className="contract-panel-head">
          <h2 id="billing-schedule-heading">Billing schedule created</h2>
        </div>
        <dl className="contract-panel-facts">
          {milestones.map((milestone) => (
            <div key={milestone.id}>
              <dt>
                {milestoneHeading(
                  milestone.label,
                  milestoneKindLabel(milestone.kind),
                )}
              </dt>
              <dd>
                {formatMinor(
                  milestone.amount.amountMinor,
                  milestone.amount.currency,
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    );
  }

  return (
    <section
      className="contract-panel"
      aria-labelledby="billing-schedule-heading"
      aria-busy={busy || undefined}
    >
      <div className="contract-panel-head">
        <h2 id="billing-schedule-heading">Billing schedule</h2>
      </div>

      {/* Live region without role="status": the host page owns the status role. */}
      <div
        className="contract-panel-live"
        aria-live="polite"
        aria-atomic="true"
      >
        {error ? <p className="contract-panel-error">{error}</p> : null}
        {!preview.ok ? (
          <p className="contract-panel-field-error">{preview.error}</p>
        ) : null}
      </div>

      <form
        noValidate
        onSubmit={submit}
        aria-labelledby="billing-schedule-heading"
      >
        <p className="contract-panel-hint">
          Percent terms must total 100% of the amount left after fixed terms. A
          deposit, when present, must come first and the final term must be
          last.
        </p>

        {rows.map((row, index) => {
          const n = index + 1;
          return (
            <div key={row.id} className="billing-schedule-row">
              <h3>Term {n}</h3>

              <label htmlFor={`billing-label-${row.id}`}>Label</label>
              <input
                id={`billing-label-${row.id}`}
                type="text"
                value={row.label}
                maxLength={120}
                onChange={(event) =>
                  updateRow(row.id, { label: event.currentTarget.value })
                }
              />

              <label htmlFor={`billing-kind-${row.id}`}>Kind</label>
              <select
                id={`billing-kind-${row.id}`}
                value={row.kind}
                onChange={(event) =>
                  updateRow(row.id, {
                    kind: event.currentTarget.value as BillingTermKind,
                  })
                }
              >
                {KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_LABELS[kind]}
                  </option>
                ))}
              </select>

              <label htmlFor={`billing-basis-${row.id}`}>Basis</label>
              <select
                id={`billing-basis-${row.id}`}
                value={row.basis}
                onChange={(event) =>
                  updateRow(row.id, {
                    basis: event.currentTarget.value as BillingTermBasis,
                  })
                }
              >
                <option value="percent">Percent</option>
                <option value="fixed">Fixed dollars</option>
              </select>

              <label htmlFor={`billing-value-${row.id}`}>
                {row.basis === "percent" ? "Percent" : "Amount (dollars)"}
              </label>
              <input
                id={`billing-value-${row.id}`}
                type="text"
                inputMode="decimal"
                value={row.value}
                onChange={(event) =>
                  updateRow(row.id, { value: event.currentTarget.value })
                }
              />

              <label htmlFor={`billing-trigger-${row.id}`}>Trigger</label>
              <select
                id={`billing-trigger-${row.id}`}
                value={row.trigger}
                onChange={(event) =>
                  updateRow(row.id, {
                    trigger: event.currentTarget
                      .value as BillingTermTriggerType,
                  })
                }
              >
                {TRIGGERS.map((trigger) => (
                  <option key={trigger} value={trigger}>
                    {TRIGGER_LABELS[trigger]}
                  </option>
                ))}
              </select>

              <div className="contract-panel-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy || rows.length <= 1}
                  onClick={() => removeRow(row.id)}
                >
                  Remove term {n}
                </Button>
              </div>
            </div>
          );
        })}

        {preview.ok && (
          <dl className="contract-panel-facts" aria-label="Schedule preview">
            {preview.milestones.map((milestone) => (
              <div key={milestone.id}>
                <dt>{milestone.label}</dt>
                <dd>{formatMinor(milestone.amount.amountMinor, currency)}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="contract-panel-actions">
          <Button
            type="button"
            variant="outline"
            disabled={busy || rows.length >= MAX_TERMS}
            onClick={addRow}
          >
            Add term
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !preview.ok}
          >
            Create billing schedule
          </Button>
        </div>
      </form>
    </section>
  );
}
