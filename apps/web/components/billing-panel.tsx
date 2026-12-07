"use client";
import {
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  CircleOff,
  Clock3,
  Send,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { ChangeOrderState } from "../../../packages/domain/src/change-order";
import type { Currency } from "../../../packages/domain/src/proposal";
import { Button } from "./ui";
import "./billing-panel.css";

/** Intentional, user-safe failure raised for invalid billing-panel input. */
export class BillingPanelInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "BillingPanelInputError";
  }
}

export type BillingMilestoneKind =
  "deposit" | "progress" | "final" | "change-order";

export type BillingAccountingStatus =
  | "not-requested"
  | "requested"
  | "unknown"
  | "verified-open"
  | "verified-paid"
  | "verified-void";

export type BillingEligibility = "eligible" | "not-eligible";

export interface BillingPanelMilestone {
  readonly id: string;
  readonly sequence: number;
  readonly kind: BillingMilestoneKind;
  readonly label: string;
  readonly amountMinor: number;
  readonly eligibility: BillingEligibility;
  readonly accounting: BillingAccountingStatus;
  readonly discrepancy: string | null;
  readonly externalInvoiceId: string | null;
  readonly verifiedAt: string | null;
}

export interface BillingPanelSummary {
  readonly scheduledMinor: number;
  readonly verifiedInvoicedMinor: number;
  readonly verifiedPaidMinor: number;
  readonly unverifiedMinor: number;
  readonly outstandingVerifiedMinor: number;
}

export interface BillingPanelChangeOrder {
  readonly id: string;
  readonly sequence: number;
  readonly state: ChangeOrderState;
  readonly reason: string;
  readonly deltaMinor: number;
  readonly createdBy: string;
  readonly approvedBy: string | null;
  /** An administrator approved a change order they created. */
  readonly selfApproved?: boolean;
  /** Member names, resolved by the server for roles allowed to see them. */
  readonly createdByName?: string | null;
  readonly approvedByName?: string | null;
}

export interface BillingPanelProps {
  readonly currency: Currency;
  readonly summary: BillingPanelSummary;
  readonly milestones: readonly BillingPanelMilestone[];
  readonly changeOrders: readonly BillingPanelChangeOrder[];
  /** Contract total including approved change orders, shown inside the change-orders card. */
  readonly revisedTotal?: {
    readonly amountMinor: number;
    readonly currency: Currency;
  };
  readonly canRequestInvoice: boolean;
  readonly canManageChangeOrders: boolean;
  /**
   * Set only for a workspace administrator: their change orders may be
   * approved by them, and that is recorded as an administrator self-approval.
   */
  readonly adminUserId?: string;
  readonly busy: boolean;
  readonly error: string | null;
  /** A failed change-order action, shown next to that change order. */
  readonly changeOrderError?: {
    readonly id: string;
    readonly message: string;
  } | null;
  readonly onRequestInvoice: (milestoneId: string) => void;
  readonly onRefreshStatus: (milestoneId: string) => void;
  readonly onOpenChangeOrder: () => void;
  /** `signerName` accompanies a customer acceptance, typed into the inline form. */
  readonly onTransitionChangeOrder: (
    id: string,
    to: ChangeOrderState,
    signerName?: string,
  ) => void;
}

const SUPPORTED_CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];

/** Transitions allowed by the change-order domain workflow. */
const CHANGE_ORDER_TRANSITIONS: Readonly<
  Record<ChangeOrderState, readonly ChangeOrderState[]>
> = {
  draft: ["internal-review", "voided"],
  "internal-review": ["approved", "draft", "rejected"],
  approved: ["customer-accepted", "voided"],
  "customer-accepted": [],
  rejected: [],
  voided: [],
};

const ACCOUNTING_META: Readonly<
  Record<
    BillingAccountingStatus,
    { readonly label: string; readonly Icon: typeof CircleHelp }
  >
> = {
  "not-requested": { label: "Not requested", Icon: CircleOff },
  requested: { label: "Invoice requested", Icon: Send },
  unknown: { label: "Status unknown", Icon: CircleHelp },
  "verified-open": { label: "Verified open", Icon: Clock3 },
  "verified-paid": { label: "Verified paid", Icon: CheckCircle2 },
  "verified-void": { label: "Verified void", Icon: XCircle },
};

const KIND_LABELS: Readonly<Record<BillingMilestoneKind, string>> = {
  deposit: "Deposit",
  progress: "Progress",
  final: "Final",
  "change-order": "Change order",
};

const STATE_LABELS: Readonly<Record<ChangeOrderState, string>> = {
  draft: "Draft",
  "internal-review": "Internal review",
  approved: "Approved",
  "customer-accepted": "Customer accepted",
  rejected: "Rejected",
  voided: "Voided",
};

/** What each change-order move does, as the button says it. */
const TRANSITION_LABELS: Readonly<
  Record<ChangeOrderState, Partial<Record<ChangeOrderState, string>>>
> = {
  draft: {
    "internal-review": "Send for internal review",
    voided: "Void change order",
  },
  "internal-review": {
    approved: "Approve",
    draft: "Send back to draft",
    rejected: "Reject",
  },
  approved: {
    "customer-accepted": "Record customer acceptance",
    voided: "Void change order",
  },
  "customer-accepted": {},
  rejected: {},
  voided: {},
};

/** The button text for moving a change order from one state to another. */
export function changeOrderActionLabel(
  from: ChangeOrderState,
  to: ChangeOrderState,
): string {
  const label = TRANSITION_LABELS[from]?.[to];
  if (!label)
    throw new BillingPanelInputError(
      "That change-order move is not part of the workflow.",
    );
  return label;
}

/** Moves that end a change order and so ask for confirmation first. */
export function changeOrderNeedsConfirmation(to: ChangeOrderState): boolean {
  return to === "voided" || to === "rejected";
}

function requireCurrency(currency: Currency): void {
  if (!SUPPORTED_CURRENCIES.includes(currency))
    throw new BillingPanelInputError(
      `currency must be one of ${SUPPORTED_CURRENCIES.join(", ")}.`,
    );
}

function requireSafeMinor(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor))
    throw new BillingPanelInputError(
      "amountMinor must be a safe integer in minor units.",
    );
}

const currencyFormatters = new Map<string, Intl.NumberFormat>();

function currencyFormatter(currency: Currency): Intl.NumberFormat {
  const existing = currencyFormatters.get(currency);
  if (existing) return existing;
  const created = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  currencyFormatters.set(currency, created);
  return created;
}

// Integer-only rendering: the currency symbol/grouping come from Intl, while the
// fraction digits are spliced in from integer minor units (no float division).
function renderMinor(amountMinor: number, currency: Currency): string {
  requireSafeMinor(amountMinor);
  requireCurrency(currency);
  const absolute = Math.abs(amountMinor);
  const whole = Math.floor(absolute / 100);
  const cents = absolute % 100;
  const text = currencyFormatter(currency)
    .formatToParts(whole)
    .map((part) =>
      part.type === "fraction" ? String(cents).padStart(2, "0") : part.value,
    )
    .join("");
  return amountMinor < 0 ? `-${text}` : text;
}

/** Formats an absolute amount (no leading plus), e.g. a revised contract total. */
export function formatMinorAmount(
  amountMinor: number,
  currency: Currency,
): string {
  return renderMinor(amountMinor, currency);
}

/** Change-order billing milestones are stored after the base schedule (1000 + order). */
const CHANGE_ORDER_SEQUENCE_BASE = 1000;

/** "#2" for a scheduled milestone, "CO 1" for a change-order milestone. Display only. */
export function milestoneNumberLabel(
  kind: BillingMilestoneKind,
  sequence: number,
): string {
  return kind === "change-order" && sequence > CHANGE_ORDER_SEQUENCE_BASE
    ? `CO ${sequence - CHANGE_ORDER_SEQUENCE_BASE}`
    : `#${sequence}`;
}

/** Formats integer minor units for display, always showing the sign of non-zero values. */
export function formatMinorSigned(
  amountMinor: number,
  currency: Currency,
): string {
  const text = renderMinor(amountMinor, currency);
  return amountMinor > 0 ? `+${text}` : text;
}

/** Allowed change-order transitions for a state, mirroring the domain workflow. */
export function allowedChangeOrderActions(
  state: ChangeOrderState,
): ChangeOrderState[] {
  const allowed = CHANGE_ORDER_TRANSITIONS[state];
  if (!allowed)
    throw new BillingPanelInputError(
      "state must be a documented change-order state.",
    );
  return [...allowed];
}

function formatVerifiedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.valueOf())) return "Unknown time";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date);
}

function AccountingChip({
  status,
}: {
  readonly status: BillingAccountingStatus;
}) {
  const meta = ACCOUNTING_META[status];
  if (!meta) throw new BillingPanelInputError("Unknown accounting status.");
  const { Icon, label } = meta;
  return (
    <span className="billing-chip" data-status={status}>
      <Icon aria-hidden="true" size={14} strokeWidth={2} />
      {label}
    </span>
  );
}

function StateChip({ state }: { readonly state: ChangeOrderState }) {
  const label = STATE_LABELS[state];
  if (!label) throw new BillingPanelInputError("Unknown change-order state.");
  return (
    <span className="billing-state-chip" data-state={state}>
      {label}
    </span>
  );
}

export function BillingPanel({
  currency,
  summary,
  milestones,
  changeOrders,
  revisedTotal,
  canRequestInvoice,
  canManageChangeOrders,
  adminUserId,
  busy,
  error,
  changeOrderError = null,
  onRequestInvoice,
  onRefreshStatus,
  onOpenChangeOrder,
  onTransitionChangeOrder,
}: BillingPanelProps) {
  const [confirming, setConfirming] = useState<{
    readonly id: string;
    readonly to: ChangeOrderState;
    readonly from: ChangeOrderState;
  } | null>(null);
  // After "Keep it" focus returns to the button that opened the prompt.
  const [restore, setRestore] = useState<{
    readonly id: string;
    readonly to: ChangeOrderState;
  } | null>(null);
  useEffect(() => {
    if (!restore) return;
    document
      .querySelector<HTMLElement>(
        `[data-change-order-action="${restore.id}:${restore.to}"]`,
      )
      ?.focus();
    setRestore(null);
  }, [restore]);
  // Any other action (invoice, refresh, another change order) ends an open prompt.
  useEffect(() => {
    if (busy) setConfirming(null);
  }, [busy]);
  // Recording a customer acceptance asks for the signer's name inline, one order at a time.
  // It stays open, with the typed name, until the order leaves the approved state.
  const [accepting, setAccepting] = useState<{
    readonly id: string;
    readonly name: string;
    readonly error: string;
  } | null>(null);
  // After a confirmed move the focused button disappears; keep focus on that change order.
  const [focusOrder, setFocusOrder] = useState<string | null>(null);
  useEffect(() => {
    if (!focusOrder) return;
    document
      .querySelector<HTMLElement>(`[data-change-order="${focusOrder}"]`)
      ?.focus();
    setFocusOrder(null);
  }, [focusOrder]);
  useEffect(() => {
    if (!accepting) return;
    const order = changeOrders.find((entry) => entry.id === accepting.id);
    // Leave the form open while the order is absent from a refreshing list.
    if (!order || order.state === "approved") return;
    setAccepting(null);
    setFocusOrder(order.id);
  }, [changeOrders, accepting]);
  const stats: readonly { readonly label: string; readonly value: number }[] = [
    { label: "Contract value (scheduled)", value: summary.scheduledMinor },
    { label: "Verified invoiced", value: summary.verifiedInvoicedMinor },
    { label: "Verified paid", value: summary.verifiedPaidMinor },
    { label: "Not yet verified", value: summary.unverifiedMinor },
    { label: "Outstanding verified", value: summary.outstandingVerifiedMinor },
  ];
  const orderedMilestones = [...milestones].sort(
    (a, b) => a.sequence - b.sequence,
  );
  const orderedChangeOrders = [...changeOrders].sort(
    (a, b) => a.sequence - b.sequence,
  );

  return (
    <section className="billing-panel" aria-busy={busy}>
      <header className="billing-panel-header">
        <p className="billing-eyebrow">Project billing</p>
        <h2>Billing and change orders</h2>
        <p className="billing-lede">
          Paid and invoiced figures reflect only invoices QuickBooks has
          verified.
        </p>
      </header>

      <dl className="billing-summary">
        {stats.map((stat) => (
          <div className="billing-stat" key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{renderMinor(stat.value, currency)}</dd>
          </div>
        ))}
      </dl>
      <p className="billing-note">
        QuickBooks is the accounting authority: unverified amounts are never
        counted as invoiced or paid.
      </p>

      <p className="billing-error" aria-live="polite">
        {error ?? ""}
      </p>

      <section
        className="billing-section"
        aria-labelledby="billing-milestones-heading"
      >
        <h3 id="billing-milestones-heading">Milestones</h3>
        <div
          className="billing-table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Billing milestones"
        >
          <table className="billing-table" role="table">
            <caption className="billing-caption">
              Billing milestones and verified accounting state
            </caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  #
                </th>
                <th scope="col" role="columnheader">
                  Milestone
                </th>
                <th scope="col" role="columnheader">
                  Kind
                </th>
                <th scope="col" role="columnheader">
                  Amount
                </th>
                <th scope="col" role="columnheader">
                  Eligibility
                </th>
                <th scope="col" role="columnheader">
                  Accounting
                </th>
                <th scope="col" role="columnheader">
                  Discrepancy
                </th>
                <th scope="col" role="columnheader">
                  Last verified
                </th>
                <th scope="col" role="columnheader">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {orderedMilestones.length === 0 && (
                <tr role="row">
                  <td role="cell" className="billing-empty" colSpan={9}>
                    No billing milestones have been scheduled yet.
                  </td>
                </tr>
              )}
              {orderedMilestones.map((milestone) => {
                const canRefresh =
                  (milestone.accounting === "requested" ||
                    milestone.accounting === "unknown" ||
                    milestone.accounting === "verified-open") &&
                  Boolean(milestone.externalInvoiceId);
                const canRequest =
                  milestone.eligibility === "eligible" &&
                  milestone.accounting === "not-requested" &&
                  canRequestInvoice;
                return (
                  <tr role="row" key={milestone.id}>
                    <td role="cell" data-label="#" className="billing-number">
                      {milestoneNumberLabel(milestone.kind, milestone.sequence)}
                    </td>
                    <td role="cell" data-label="Milestone">
                      {milestone.label}
                    </td>
                    <td role="cell" data-label="Kind">
                      {KIND_LABELS[milestone.kind] ?? milestone.kind}
                    </td>
                    <td
                      role="cell"
                      data-label="Amount"
                      className="billing-amount"
                    >
                      {renderMinor(milestone.amountMinor, currency)}
                    </td>
                    <td role="cell" data-label="Eligibility">
                      <span
                        className="billing-eligibility"
                        data-eligibility={milestone.eligibility}
                      >
                        {milestone.eligibility === "eligible"
                          ? "Eligible"
                          : "Not eligible"}
                      </span>
                    </td>
                    <td role="cell" data-label="Accounting">
                      <AccountingChip status={milestone.accounting} />
                    </td>
                    <td role="cell" data-label="Discrepancy">
                      {milestone.discrepancy ? (
                        <span className="billing-warning">
                          <AlertTriangle
                            aria-hidden="true"
                            size={14}
                            strokeWidth={2}
                          />
                          {milestone.discrepancy}
                        </span>
                      ) : (
                        "None"
                      )}
                    </td>
                    <td role="cell" data-label="Last verified">
                      {milestone.verifiedAt
                        ? formatVerifiedAt(milestone.verifiedAt)
                        : "Not yet"}
                    </td>
                    <td
                      role="cell"
                      data-label="Actions"
                      className="billing-actions"
                    >
                      {canRequest && (
                        <Button
                          type="button"
                          size="small"
                          disabled={busy}
                          onClick={() => onRequestInvoice(milestone.id)}
                        >
                          Request invoice
                        </Button>
                      )}
                      {canRefresh && (
                        <Button
                          type="button"
                          size="small"
                          variant="outline"
                          disabled={busy}
                          onClick={() => onRefreshStatus(milestone.id)}
                        >
                          Refresh status
                        </Button>
                      )}
                      {!canRequest && !canRefresh && (
                        <span className="billing-muted">No action</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className="billing-section"
        aria-labelledby="billing-change-orders-heading"
      >
        <div className="billing-section-header">
          <h3 id="billing-change-orders-heading">Change orders</h3>
          {canManageChangeOrders && (
            <Button
              type="button"
              size="small"
              disabled={busy}
              onClick={onOpenChangeOrder}
            >
              New change order
            </Button>
          )}
        </div>
        {orderedChangeOrders.length === 0 ? (
          <p className="billing-muted">No change orders for this project.</p>
        ) : (
          <ul className="billing-change-orders">
            {orderedChangeOrders.map((order) => {
              const actions = allowedChangeOrderActions(order.state);
              return (
                <li
                  className="billing-change-order"
                  key={order.id}
                  tabIndex={-1}
                  data-change-order={order.id}
                >
                  <div className="billing-change-order-main">
                    <span className="billing-change-order-seq">
                      #{order.sequence}
                    </span>
                    <span className="billing-change-order-reason">
                      {order.reason}
                    </span>
                    <span className="billing-change-order-delta">
                      {formatMinorSigned(order.deltaMinor, currency)}
                    </span>
                    <StateChip state={order.state} />
                  </div>
                  <p className="billing-change-order-meta">
                    Created by {order.createdByName ?? "a team member"}
                    {order.approvedBy
                      ? ` · Approved by ${order.approvedByName ?? "a team member"}${order.selfApproved ? " (administrator self-approval)" : ""}`
                      : ""}
                  </p>
                  {changeOrderError?.id === order.id && (
                    <p
                      className="billing-error billing-change-order-error"
                      role="alert"
                    >
                      {changeOrderError.message}
                    </p>
                  )}
                  {canManageChangeOrders && actions.length > 0 && (
                    <div className="billing-actions">
                      {actions.map((to) => {
                        const label = changeOrderActionLabel(order.state, to);
                        // The prompt belongs to the state it was opened from.
                        const asking =
                          confirming?.id === order.id &&
                          confirming.to === to &&
                          confirming.from === order.state;
                        if (
                          to === "customer-accepted" &&
                          accepting?.id === order.id
                        )
                          return (
                            <form
                              className="billing-confirm"
                              aria-label={`Record customer acceptance, change order ${order.sequence}`}
                              key={to}
                              onKeyDown={(event) => {
                                if (event.key !== "Escape") return;
                                event.preventDefault();
                                setAccepting(null);
                                setRestore({ id: order.id, to });
                              }}
                              onSubmit={(event) => {
                                event.preventDefault();
                                if (!accepting.name.trim()) {
                                  setAccepting({
                                    ...accepting,
                                    error:
                                      "Enter the customer name as accepted.",
                                  });
                                  return;
                                }
                                onTransitionChangeOrder(
                                  order.id,
                                  to,
                                  accepting.name,
                                );
                              }}
                            >
                              <label>
                                Customer name as accepted
                                <input
                                  value={accepting.name}
                                  autoFocus
                                  aria-invalid={
                                    accepting.error ? true : undefined
                                  }
                                  aria-describedby={
                                    accepting.error
                                      ? `accept-error-${order.id}`
                                      : undefined
                                  }
                                  onChange={(event) =>
                                    setAccepting({
                                      id: order.id,
                                      name: event.target.value,
                                      error: "",
                                    })
                                  }
                                />
                              </label>
                              {accepting.error && (
                                <p
                                  className="billing-error billing-change-order-error"
                                  id={`accept-error-${order.id}`}
                                  role="alert"
                                >
                                  {accepting.error}
                                </p>
                              )}
                              <Button
                                type="submit"
                                size="small"
                                variant="primary"
                                disabled={busy}
                              >
                                Confirm
                              </Button>
                              <Button
                                type="button"
                                size="small"
                                variant="ghost"
                                onClick={() => {
                                  setAccepting(null);
                                  setRestore({ id: order.id, to });
                                }}
                              >
                                Cancel
                              </Button>
                            </form>
                          );
                        return asking ? (
                          <span
                            className="billing-confirm"
                            role="group"
                            aria-label={`Confirm: ${label}`}
                            key={to}
                          >
                            <span>
                              {to === "voided" ? "Void" : "Reject"} change order
                              #{order.sequence}? This cannot be undone.
                            </span>
                            <Button
                              type="button"
                              size="small"
                              variant="primary"
                              disabled={busy}
                              onClick={() => {
                                setConfirming(null);
                                setFocusOrder(order.id);
                                onTransitionChangeOrder(order.id, to);
                              }}
                            >
                              {`Yes, ${label.toLowerCase()}`}
                            </Button>
                            <Button
                              type="button"
                              size="small"
                              variant="ghost"
                              autoFocus
                              onClick={() => {
                                setConfirming(null);
                                setRestore({ id: order.id, to });
                              }}
                            >
                              Keep it
                            </Button>
                          </span>
                        ) : (
                          <Button
                            key={to}
                            type="button"
                            size="small"
                            variant="outline"
                            disabled={busy}
                            data-change-order-action={`${order.id}:${to}`}
                            aria-label={`${label}, change order ${order.sequence}`}
                            onClick={() => {
                              if (to === "customer-accepted") {
                                setConfirming(null);
                                setAccepting({
                                  id: order.id,
                                  name: "",
                                  error: "",
                                });
                              } else if (changeOrderNeedsConfirmation(to)) {
                                setAccepting(null);
                                setConfirming({
                                  id: order.id,
                                  to,
                                  from: order.state,
                                });
                              } else onTransitionChangeOrder(order.id, to);
                            }}
                          >
                            {label}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                  {canManageChangeOrders &&
                    adminUserId !== undefined &&
                    order.state === "internal-review" &&
                    order.createdBy === adminUserId && (
                      <small className="billing-muted">
                        This change order is yours; approving it is recorded as
                        an administrator self-approval.
                      </small>
                    )}
                </li>
              );
            })}
          </ul>
        )}
        {revisedTotal !== undefined && (
          <p className="billing-note billing-revised-total">
            Revised contract total:{" "}
            {formatMinorAmount(revisedTotal.amountMinor, revisedTotal.currency)}
          </p>
        )}
      </section>
    </section>
  );
}
