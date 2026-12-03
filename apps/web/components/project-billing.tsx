"use client";
// Client container for a single project's billing and change-order panel.
// Fetches the project job, contract billing schedule and change orders, then
// renders the presentational BillingPanel. All response -> props mapping lives
// in the exported pure functions below so a coordinator can adapt one place.
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChangeOrderState } from "../../../packages/domain/src/change-order";
import type { Currency } from "../../../packages/domain/src/proposal";
import { readJsonBody } from "../lib/read-json";
import { Button } from "./ui";
import {
  BillingPanel,
  formatMinorAmount,
  type BillingAccountingStatus,
  type BillingEligibility,
  type BillingMilestoneKind,
  type BillingPanelChangeOrder,
  type BillingPanelMilestone,
  type BillingPanelSummary,
} from "./billing-panel";

/** Intentional, user-safe failure raised for invalid billing-panel input. */
export class ProjectBillingError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "ProjectBillingError";
  }
}

const CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];
const MILESTONE_KINDS: readonly BillingMilestoneKind[] = [
  "deposit",
  "progress",
  "final",
  "change-order",
];
const ELIGIBILITIES: readonly BillingEligibility[] = [
  "eligible",
  "not-eligible",
];
const ACCOUNTING_STATUSES = [
  "not-requested",
  "requested",
  "unknown",
  "verified",
] as const;
const RECEIPT_STATUSES = ["open", "paid", "void"] as const;
const CHANGE_ORDER_STATES: readonly ChangeOrderState[] = [
  "draft",
  "internal-review",
  "approved",
  "customer-accepted",
  "rejected",
  "voided",
];

// ---------------------------------------------------------------------------
// API response shapes (exactly the contract the route handlers implement).
// ---------------------------------------------------------------------------

export interface ProjectJobResponse {
  readonly id: string;
  readonly contractId: string;
  readonly status: string;
}

export interface BillingReceiptResponse {
  readonly externalInvoiceId: string;
  readonly status: (typeof RECEIPT_STATUSES)[number];
  readonly verifiedAt: string;
}

export interface BillingAccountingResponse {
  readonly status: (typeof ACCOUNTING_STATUSES)[number];
  readonly receipt?: BillingReceiptResponse | null;
  readonly discrepancy: string | null;
}

export interface BillingMilestoneResponse {
  readonly id: string;
  readonly sequence: number;
  readonly kind: BillingMilestoneKind;
  readonly label: string;
  readonly amountMinor: number;
  readonly currency: Currency;
  readonly eligibility: BillingEligibility;
  readonly accounting: BillingAccountingResponse;
}

export interface BillingSummaryResponse {
  readonly currency: Currency;
  readonly scheduledMinor: number;
  readonly verifiedInvoicedMinor: number;
  readonly verifiedPaidMinor: number;
  readonly unverifiedMinor: number;
  readonly outstandingVerifiedMinor: number;
}

export interface BillingResponse {
  readonly milestones: readonly BillingMilestoneResponse[];
  readonly summary: BillingSummaryResponse;
  readonly accountingConnected: boolean;
}

export interface ChangeOrderResponse {
  readonly id: string;
  readonly sequence: number;
  readonly state: ChangeOrderState;
  readonly reason: string;
  /** Server shape; `deltaMinor` is accepted as a flat alternative. */
  readonly delta?: {
    readonly currency: Currency;
    readonly amountMinor: number;
  };
  readonly deltaMinor?: number;
  readonly createdBy: string;
  readonly approvedBy: string | null;
  readonly selfApproved?: boolean;
  /** Present only for roles the server lets see member names. */
  readonly createdByName?: string | null;
  readonly approvedByName?: string | null;
  readonly lockVersion: number;
  readonly contentHash: string | null;
}

export interface ChangeOrdersResponse {
  readonly changeOrders: readonly ChangeOrderResponse[];
  readonly revisedTotal: {
    readonly currency: Currency;
    readonly amountMinor: number;
  };
}

export interface ProjectBillingView {
  readonly currency: Currency;
  readonly summary: BillingPanelSummary;
  readonly milestones: readonly BillingPanelMilestone[];
  readonly accountingConnected: boolean;
}

/** Per-change-order values a transition must send back to the server. */
export interface ChangeOrderControl {
  readonly lockVersion: number;
  readonly contentHash: string | null;
}

export interface ProjectChangeOrdersView {
  readonly changeOrders: readonly BillingPanelChangeOrder[];
  readonly controls: Readonly<Record<string, ChangeOrderControl>>;
  readonly revisedTotal: {
    readonly currency: Currency;
    readonly amountMinor: number;
  };
}

// ---------------------------------------------------------------------------
// Runtime validation helpers. Every rejection is a ProjectBillingError.
// ---------------------------------------------------------------------------

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new ProjectBillingError(`${field} must be an object.`);
  return value as Record<string, unknown>;
}

function requireArray(value: unknown, field: string): readonly unknown[] {
  if (!Array.isArray(value))
    throw new ProjectBillingError(`${field} must be an array.`);
  return value;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0)
    throw new ProjectBillingError(`${field} must be non-empty text.`);
  return value;
}

function requireNullableString(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string")
    throw new ProjectBillingError(`${field} must be text or null.`);
  return value;
}

function requireSafeMinor(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    throw new ProjectBillingError(
      `${field} must be a safe integer of minor units.`,
    );
  return value;
}

function requireSequence(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    throw new ProjectBillingError(`${field} must be a non-negative integer.`);
  return value;
}

function requireCurrency(value: unknown, field: string): Currency {
  if (typeof value !== "string" || !CURRENCIES.includes(value as Currency))
    throw new ProjectBillingError(
      `${field} must be one of ${CURRENCIES.join(", ")}.`,
    );
  return value as Currency;
}

// ---------------------------------------------------------------------------
// Pure mappings (exported so response-shape changes have one adaptation point).
// ---------------------------------------------------------------------------

/** Parses the `GET /api/jobs` body; a project without a job maps to null. */
export function parseJobResponse(payload: unknown): ProjectJobResponse | null {
  const body = requireRecord(payload, "Job response");
  if (body.job === null || body.job === undefined) return null;
  const job = requireRecord(body.job, "job");
  return {
    id: requireString(job.id, "job.id"),
    contractId: requireString(job.contractId, "job.contractId"),
    status: requireString(job.status, "job.status"),
  };
}

/**
 * Maps a billing accounting block to the panel's accounting status. A verified
 * state only becomes "verified-*" when a receipt proves it; otherwise the panel
 * must not claim verification, so it shows "unknown".
 */
export function mapAccountingStatus(
  accounting: BillingAccountingResponse,
): BillingAccountingStatus {
  const status: unknown = accounting?.status;
  if (!ACCOUNTING_STATUSES.includes(status as never))
    throw new ProjectBillingError(
      "accounting.status must be not-requested, requested, unknown or verified.",
    );
  if (status === "verified") {
    const receipt = accounting.receipt ?? null;
    if (receipt === null) return "unknown";
    const receiptStatus: unknown = receipt.status;
    if (!RECEIPT_STATUSES.includes(receiptStatus as never))
      throw new ProjectBillingError(
        "accounting.receipt.status must be open, paid or void.",
      );
    if (receiptStatus === "open") return "verified-open";
    if (receiptStatus === "paid") return "verified-paid";
    return "verified-void";
  }
  if (status === "not-requested") return "not-requested";
  if (status === "requested") return "requested";
  return "unknown";
}

function mapMilestone(
  value: unknown,
  index: number,
  currency: Currency,
): BillingPanelMilestone {
  const field = `milestones[${index}]`;
  const milestone = requireRecord(value, field);
  const kind = milestone.kind;
  if (!MILESTONE_KINDS.includes(kind as never))
    throw new ProjectBillingError(
      `${field}.kind must be deposit, progress, final or change-order.`,
    );
  const eligibility = milestone.eligibility;
  if (!ELIGIBILITIES.includes(eligibility as never))
    throw new ProjectBillingError(
      `${field}.eligibility must be eligible or not-eligible.`,
    );
  // The server sends `amount: { currency, amountMinor }`; flat fields are accepted too.
  const amount =
    milestone.amount && typeof milestone.amount === "object"
      ? (milestone.amount as Record<string, unknown>)
      : milestone;
  const milestoneCurrency = requireCurrency(
    amount.currency,
    `${field}.currency`,
  );
  if (milestoneCurrency !== currency)
    throw new ProjectBillingError(
      `${field}.currency must match the contract summary currency.`,
    );
  const accounting = requireRecord(milestone.accounting, `${field}.accounting`);
  const receipt =
    accounting.receipt === null || accounting.receipt === undefined
      ? null
      : requireRecord(accounting.receipt, `${field}.accounting.receipt`);
  const mapped: BillingAccountingResponse = {
    status: accounting.status as BillingAccountingResponse["status"],
    receipt:
      receipt === null
        ? null
        : {
            externalInvoiceId: requireString(
              receipt.externalInvoiceId,
              `${field}.accounting.receipt.externalInvoiceId`,
            ),
            status: receipt.status as BillingReceiptResponse["status"],
            verifiedAt: requireString(
              receipt.verifiedAt,
              `${field}.accounting.receipt.verifiedAt`,
            ),
          },
    // Only verified states carry a discrepancy; the others omit the key.
    discrepancy: requireNullableString(
      accounting.discrepancy ?? null,
      `${field}.accounting.discrepancy`,
    ),
  };
  return {
    id: requireString(milestone.id, `${field}.id`),
    sequence: requireSequence(milestone.sequence, `${field}.sequence`),
    kind: kind as BillingMilestoneKind,
    label: requireString(milestone.label, `${field}.label`),
    amountMinor: requireSafeMinor(amount.amountMinor, `${field}.amountMinor`),
    eligibility: eligibility as BillingEligibility,
    accounting: mapAccountingStatus(mapped),
    discrepancy: mapped.discrepancy,
    externalInvoiceId: mapped.receipt?.externalInvoiceId ?? null,
    verifiedAt: mapped.receipt?.verifiedAt ?? null,
  };
}

/** Maps the `GET /api/contracts/<id>/billing` body to BillingPanel props. */
export function mapBillingResponse(payload: unknown): ProjectBillingView {
  const body = requireRecord(payload, "Billing response");
  // Before a schedule exists the server sends `summary: null`; show zeros.
  const summaryRecord =
    body.summary === null || body.summary === undefined
      ? {
          currency: body.currency,
          scheduledMinor: 0,
          verifiedInvoicedMinor: 0,
          verifiedPaidMinor: 0,
          unverifiedMinor: 0,
          outstandingVerifiedMinor: 0,
        }
      : requireRecord(body.summary, "summary");
  const currency = requireCurrency(summaryRecord.currency, "summary.currency");
  const summary: BillingPanelSummary = {
    scheduledMinor: requireSafeMinor(
      summaryRecord.scheduledMinor,
      "summary.scheduledMinor",
    ),
    verifiedInvoicedMinor: requireSafeMinor(
      summaryRecord.verifiedInvoicedMinor,
      "summary.verifiedInvoicedMinor",
    ),
    verifiedPaidMinor: requireSafeMinor(
      summaryRecord.verifiedPaidMinor,
      "summary.verifiedPaidMinor",
    ),
    unverifiedMinor: requireSafeMinor(
      summaryRecord.unverifiedMinor,
      "summary.unverifiedMinor",
    ),
    outstandingVerifiedMinor: requireSafeMinor(
      summaryRecord.outstandingVerifiedMinor,
      "summary.outstandingVerifiedMinor",
    ),
  };
  if (typeof body.accountingConnected !== "boolean")
    throw new ProjectBillingError("accountingConnected must be a boolean.");
  const milestones = requireArray(body.milestones, "milestones").map(
    (milestone, index) => mapMilestone(milestone, index, currency),
  );
  return {
    currency,
    summary,
    milestones,
    accountingConnected: body.accountingConnected,
  };
}

/** Maps the `GET /api/contracts/<id>/change-orders` body to panel props. */
export function mapChangeOrdersResponse(
  payload: unknown,
): ProjectChangeOrdersView {
  const body = requireRecord(payload, "Change-order response");
  const changed = requireArray(body.changeOrders, "changeOrders").map(
    (value, index): BillingPanelChangeOrder => {
      const field = `changeOrders[${index}]`;
      const order = requireRecord(value, field);
      const state = order.state;
      if (!CHANGE_ORDER_STATES.includes(state as never))
        throw new ProjectBillingError(
          `${field}.state must be a documented change-order state.`,
        );
      return {
        id: requireString(order.id, `${field}.id`),
        sequence: requireSequence(order.sequence, `${field}.sequence`),
        state: state as ChangeOrderState,
        reason: requireString(order.reason, `${field}.reason`),
        // The server sends `delta: { currency, amountMinor }`.
        deltaMinor: requireSafeMinor(
          order.delta && typeof order.delta === "object"
            ? (order.delta as Record<string, unknown>).amountMinor
            : order.deltaMinor,
          `${field}.deltaMinor`,
        ),
        createdBy: requireString(order.createdBy, `${field}.createdBy`),
        approvedBy: requireNullableString(
          order.approvedBy,
          `${field}.approvedBy`,
        ),
        createdByName: requireNullableString(
          order.createdByName ?? null,
          `${field}.createdByName`,
        ),
        approvedByName: requireNullableString(
          order.approvedByName ?? null,
          `${field}.approvedByName`,
        ),
        selfApproved: order.selfApproved === true,
      };
    },
  );
  const controls: Record<string, ChangeOrderControl> = {};
  requireArray(body.changeOrders, "changeOrders").forEach((value, index) => {
    const order = requireRecord(value, `changeOrders[${index}]`);
    controls[requireString(order.id, `changeOrders[${index}].id`)] = {
      lockVersion: requireSequence(
        order.lockVersion,
        `changeOrders[${index}].lockVersion`,
      ),
      contentHash: requireNullableString(
        order.contentHash ?? null,
        `changeOrders[${index}].contentHash`,
      ),
    };
  });
  const revised = requireRecord(body.revisedTotal, "revisedTotal");
  return {
    changeOrders: changed,
    controls,
    revisedTotal: {
      currency: requireCurrency(revised.currency, "revisedTotal.currency"),
      amountMinor: requireSafeMinor(
        revised.amountMinor,
        "revisedTotal.amountMinor",
      ),
    },
  };
}

/**
 * Converts a dollars string from the inline change-order form to integer cents
 * without floating-point arithmetic. Accepts digits with optional grouping
 * commas and at most two decimal places; rejects negatives, extra precision,
 * zero and anything non-numeric.
 */
export function dollarsToMinor(input: string): number {
  if (typeof input !== "string")
    throw new ProjectBillingError("Amount must be text in dollars.");
  const text = input.trim();
  if (!text) throw new ProjectBillingError("Amount is required.");
  const match = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match)
    throw new ProjectBillingError(
      "Amount must be a positive dollar value with up to two decimals.",
    );
  const whole = text.split(".")[0].replaceAll(",", "");
  const fraction = (match[1] ?? "").padEnd(2, "0");
  const minor = BigInt(whole) * BigInt(100) + BigInt(fraction);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER))
    throw new ProjectBillingError("Amount is too large.");
  if (minor <= BigInt(0))
    throw new ProjectBillingError("Amount must be greater than zero.");
  return Number(minor);
}

// ---------------------------------------------------------------------------
// Container.
// ---------------------------------------------------------------------------

type LoadState = "loading" | "ready" | "no-job" | "error";

type DraftLine = {
  readonly description: string;
  readonly kind: "add" | "credit";
  readonly dollars: string;
};

const blankLine = (): DraftLine => ({
  description: "",
  kind: "add",
  dollars: "",
});

function errorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const message = (payload as { readonly error?: unknown }).error;
    if (typeof message === "string" && message) return message;
  }
  return fallback;
}

export function ProjectBilling({
  projectId,
  canManage,
  adminUserId,
}: {
  readonly projectId: string;
  readonly canManage: boolean;
  /** The viewer's user id when they are a workspace administrator. */
  readonly adminUserId?: string;
}) {
  const [state, setState] = useState<LoadState>("loading");
  const [job, setJob] = useState<ProjectJobResponse | null>(null);
  const [billing, setBilling] = useState<ProjectBillingView | null>(null);
  const [changeOrders, setChangeOrders] =
    useState<ProjectChangeOrdersView | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A failed change-order action is shown next to that change order.
  const [orderError, setOrderError] = useState<{
    readonly id: string;
    readonly message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const keepMessages = useRef(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<readonly DraftLine[]>([blankLine()]);

  useEffect(() => {
    let active = true;
    setState("loading");
    // A reload after a success clears every message; after a refused (409) action it keeps
    // the message that explains why the data is being refreshed.
    if (keepMessages.current) keepMessages.current = false;
    else {
      setError(null);
      setOrderError(null);
    }
    const load = async () => {
      const jobResponse = await fetch(
        `/api/jobs?projectId=${encodeURIComponent(projectId)}`,
        { cache: "no-store" },
      );
      const jobBody = await readJsonBody(jobResponse);
      if (!jobResponse.ok)
        throw new Error(
          errorMessage(jobBody, "Could not load this project's contract."),
        );
      const loadedJob = parseJobResponse(jobBody);
      if (!active) return;
      if (loadedJob === null) {
        setJob(null);
        setBilling(null);
        setChangeOrders(null);
        setState("no-job");
        setBusy(false);
        return;
      }
      const contractPath = encodeURIComponent(loadedJob.contractId);
      const [billingResponse, changeOrderResponse] = await Promise.all([
        fetch(`/api/contracts/${contractPath}/billing`, { cache: "no-store" }),
        fetch(`/api/contracts/${contractPath}/change-orders`, {
          cache: "no-store",
        }),
      ]);
      const billingBody = await readJsonBody(billingResponse);
      if (!billingResponse.ok)
        throw new Error(errorMessage(billingBody, "Could not load billing."));
      const changeOrderBody = await readJsonBody(changeOrderResponse);
      if (!changeOrderResponse.ok)
        throw new Error(
          errorMessage(changeOrderBody, "Could not load change orders."),
        );
      if (!active) return;
      setJob(loadedJob);
      setBilling(mapBillingResponse(billingBody));
      setChangeOrders(mapChangeOrdersResponse(changeOrderBody));
      setState("ready");
      setBusy(false);
    };
    load().catch((cause: unknown) => {
      if (!active) return;
      setBusy(false);
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : "Billing is unavailable right now.",
      );
      setState("error");
    });
    return () => {
      active = false;
    };
  }, [projectId, reloadToken]);

  const runAction = async (
    path: string,
    body: Record<string, unknown>,
    changeOrderId?: string,
  ) => {
    setBusy(true);
    setError(null);
    setOrderError(null);
    const fail = (message: string) =>
      changeOrderId
        ? setOrderError({ id: changeOrderId, message })
        : setError(message);
    // A reload is pending: it clears busy when it ends, so the panel never accepts a
    // second action against data that is about to be replaced.
    let reloading = false;
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await readJsonBody(response);
      if (!response.ok) {
        const message = errorMessage(payload, "The billing action failed.");
        if (response.status === 409) {
          // Stale lock version: show why, then reload so the next action uses fresh data.
          fail(message);
          keepMessages.current = true;
          reloading = true;
          setReloadToken((value) => value + 1);
          return;
        }
        throw new Error(message);
      }
      reloading = true;
      setReloadToken((value) => value + 1);
    } catch (cause) {
      fail(
        cause instanceof Error && cause.message
          ? cause.message
          : "The billing action failed.",
      );
    } finally {
      if (!reloading) setBusy(false);
    }
  };

  const contractId = job?.contractId ?? null;

  const onRequestInvoice = (milestoneId: string) => {
    if (!contractId) return;
    void runAction(
      `/api/billing/milestones/${encodeURIComponent(milestoneId)}/actions`,
      { action: "request-invoice", idempotencyKey: crypto.randomUUID() },
    );
  };

  const onRefreshStatus = (milestoneId: string) => {
    if (!contractId) return;
    void runAction(
      `/api/billing/milestones/${encodeURIComponent(milestoneId)}/actions`,
      { action: "refresh-status" },
    );
  };

  const onTransitionChangeOrder = (
    id: string,
    to: ChangeOrderState,
    customerName?: string,
  ) => {
    const control = changeOrders?.controls[id];
    setOrderError(null);
    if (!control) {
      setOrderError({
        id,
        message: "Reload the change orders before changing one.",
      });
      return;
    }
    const body: Record<string, unknown> = {
      action: "transition",
      to,
      idempotencyKey: crypto.randomUUID(),
      expectedLockVersion: control.lockVersion,
    };
    if (to === "customer-accepted") {
      // The customer accepts the exact approved change order (its content hash).
      const signerName = customerName?.trim();
      if (!signerName) {
        setOrderError({
          id,
          message: "Enter the customer name as accepted.",
        });
        return;
      }
      if (!control.contentHash) {
        setOrderError({
          id,
          message: "Only an approved change order can be accepted.",
        });
        return;
      }
      body.customerAcceptance = {
        signerName,
        acceptedAt: new Date().toISOString(),
        contentHash: control.contentHash,
      };
    }
    void runAction(
      `/api/change-orders/${encodeURIComponent(id)}/actions`,
      body,
      id,
    );
  };

  const updateLine = (index: number, patch: Partial<DraftLine>) => {
    setLines((current) =>
      current.map((line, position) =>
        position === index ? { ...line, ...patch } : line,
      ),
    );
  };

  const submitChangeOrder = async (event: FormEvent) => {
    event.preventDefault();
    if (!contractId) return;
    const trimmedReason = reason.trim();
    let reloading = false;
    try {
      if (!trimmedReason)
        throw new ProjectBillingError("A change order needs a reason.");
      if (lines.length === 0)
        throw new ProjectBillingError(
          "A change order needs at least one line.",
        );
      const parsed = lines.map((line) => {
        const description = line.description.trim();
        if (!description)
          throw new ProjectBillingError(
            "Every change-order line needs a description.",
          );
        return {
          id: crypto.randomUUID(),
          description,
          kind: line.kind,
          amountMinor: dollarsToMinor(line.dollars),
        };
      });
      setBusy(true);
      setError(null);
      setOrderError(null);
      const response = await fetch(
        `/api/contracts/${encodeURIComponent(contractId)}/change-orders`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: crypto.randomUUID(),
            reason: trimmedReason,
            lines: parsed,
          }),
        },
      );
      const payload = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          errorMessage(payload, "Could not create the change order."),
        );
      setFormOpen(false);
      setReason("");
      setLines([blankLine()]);
      reloading = true;
      setReloadToken((value) => value + 1);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : "Could not create the change order.",
      );
    } finally {
      if (!reloading) setBusy(false);
    }
  };

  if (state === "no-job")
    return (
      <section className="panel operations-section">
        <h2>Billing and change orders</h2>
        <p>
          No contract yet. Billing starts once a proposal becomes a contract.
        </p>
      </section>
    );

  if (state === "error" && !billing)
    return (
      <section className="panel operations-section">
        <h2>Billing and change orders</h2>
        <p role="alert">{error}</p>
        <Button
          type="button"
          size="small"
          variant="outline"
          onClick={() => setReloadToken((value) => value + 1)}
        >
          Retry
        </Button>
      </section>
    );

  if (state === "loading" && !billing)
    return (
      <section className="panel operations-section">
        <h2>Billing and change orders</h2>
        <p>Loading billing…</p>
      </section>
    );

  if (!billing || !changeOrders) return null;

  return (
    <div className="project-billing">
      {billing.accountingConnected ? null : (
        <p className="billing-note" role="status">
          QuickBooks is not connected — invoices are queued, not issued
        </p>
      )}
      <BillingPanel
        currency={billing.currency}
        summary={billing.summary}
        milestones={billing.milestones}
        changeOrders={changeOrders.changeOrders}
        canRequestInvoice={canManage}
        canManageChangeOrders={canManage}
        adminUserId={adminUserId}
        busy={busy}
        error={error}
        changeOrderError={orderError}
        onRequestInvoice={onRequestInvoice}
        onRefreshStatus={onRefreshStatus}
        onOpenChangeOrder={() => setFormOpen(true)}
        onTransitionChangeOrder={onTransitionChangeOrder}
      />
      {formOpen && canManage && (
        <form className="panel operations-section" onSubmit={submitChangeOrder}>
          <h3>New change order</h3>
          <label>
            Reason
            <textarea
              value={reason}
              rows={2}
              required
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {lines.map((line, index) => (
            <fieldset key={index}>
              <legend>Line {index + 1}</legend>
              <label>
                Description
                <input
                  value={line.description}
                  required
                  onChange={(event) =>
                    updateLine(index, { description: event.target.value })
                  }
                />
              </label>
              <label>
                Type
                <select
                  value={line.kind}
                  onChange={(event) =>
                    updateLine(index, {
                      kind: event.target.value === "credit" ? "credit" : "add",
                    })
                  }
                >
                  <option value="add">Add</option>
                  <option value="credit">Credit</option>
                </select>
              </label>
              <label>
                Amount ({billing.currency}, dollars)
                <input
                  value={line.dollars}
                  inputMode="decimal"
                  required
                  onChange={(event) =>
                    updateLine(index, { dollars: event.target.value })
                  }
                />
              </label>
              {lines.length > 1 && (
                <Button
                  type="button"
                  size="small"
                  variant="outline"
                  onClick={() =>
                    setLines((current) =>
                      current.filter((_, position) => position !== index),
                    )
                  }
                >
                  Remove line
                </Button>
              )}
            </fieldset>
          ))}
          <p className="billing-actions">
            <Button
              type="button"
              size="small"
              variant="outline"
              disabled={busy}
              onClick={() => setLines((current) => [...current, blankLine()])}
            >
              Add line
            </Button>
            <Button type="submit" size="small" disabled={busy}>
              Create change order
            </Button>
            <Button
              type="button"
              size="small"
              variant="outline"
              disabled={busy}
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </Button>
          </p>
        </form>
      )}
      <p className="billing-note">
        Revised contract total:{" "}
        {formatMinorAmount(
          changeOrders.revisedTotal.amountMinor,
          changeOrders.revisedTotal.currency,
        )}
      </p>
    </div>
  );
}
