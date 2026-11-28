/**
 * Money-path orchestration: decides which billing milestones need accounting
 * work, drives the accounting port, and folds change orders into the contract
 * total. Pure and deterministic: every provider interaction is injected, every
 * time comes from the caller, and money stays in integer minor units.
 */
import type {
  AccountingInvoiceReceipt,
  BillingAccountingState,
  BillingFacts,
  BillingMilestone,
  Eligibility,
} from "./billing.js";
import { billingEligibility } from "./billing.js";
import type { AccountingPort, InvoiceRequest } from "./accounting-port.js";
import { AccountingError } from "./accounting-port.js";
import type { ChangeOrder } from "./change-order.js";
import { revisedContractTotal } from "./change-order.js";
import type { Contract } from "./contract.js";
import type { Currency, Money } from "./proposal.js";

/** The only error type this module throws for rejected inputs and illegal state. */
export class MoneyPathError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "MoneyPathError";
  }
}

export type InvoiceActionKind = "request-invoice" | "refresh-status" | "none";

export interface InvoiceAction {
  readonly milestoneId: string;
  readonly action: InvoiceActionKind;
  readonly reason: string;
}

export interface InvoicePlanningItem {
  readonly milestone: BillingMilestone;
  readonly state: BillingAccountingState;
  readonly externalInvoiceId: string | null;
}

export interface PlanInvoiceActionsInput {
  readonly items: readonly InvoicePlanningItem[];
  readonly facts: BillingFacts;
}

const CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];
const ACCOUNTING_STATUSES: readonly string[] = [
  "not-requested",
  "requested",
  "unknown",
  "verified",
];
const RECEIPT_STATUSES: readonly string[] = ["open", "paid", "void"];

function fail(message: string): never {
  throw new MoneyPathError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireNonEmptyText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0)
    fail(`${label} must be a non-empty string.`);
  return value;
}

function requireCurrency(value: unknown, label: string): Currency {
  if (typeof value !== "string" || !CURRENCIES.includes(value as Currency))
    fail(`${label} must be one of ${CURRENCIES.join(", ")}.`);
  return value as Currency;
}

function requireSafeMinor(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    fail(`${label} must be a safe integer in minor units.`);
  return value;
}

function requireStringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value))
    fail(`${label} must be an array of milestone or change-order ids.`);
  for (const entry of value) {
    if (typeof entry !== "string" || entry.trim().length === 0)
      fail(`${label} must contain only non-empty string ids.`);
  }
  return value as readonly string[];
}

function requireFacts(value: unknown): BillingFacts {
  if (!isRecord(value)) fail("Billing facts must be an object.");
  if (typeof value.contractExecuted !== "boolean")
    fail("Billing facts contractExecuted must be a boolean.");
  if (typeof value.substantialCompletion !== "boolean")
    fail("Billing facts substantialCompletion must be a boolean.");
  requireStringArray(
    value.completedProjectMilestoneIds,
    "Billing facts completedProjectMilestoneIds",
  );
  requireStringArray(
    value.acceptedChangeOrderIds,
    "Billing facts acceptedChangeOrderIds",
  );
  return {
    contractExecuted: value.contractExecuted,
    completedProjectMilestoneIds:
      value.completedProjectMilestoneIds as readonly string[],
    substantialCompletion: value.substantialCompletion,
    acceptedChangeOrderIds: value.acceptedChangeOrderIds as readonly string[],
  };
}

function requireMilestone(value: unknown, index: number): BillingMilestone {
  const label = `Invoice planning item ${index + 1}`;
  if (!isRecord(value)) fail(`${label} milestone must be an object.`);
  requireNonEmptyText(value.id, `${label} milestone id`);
  const amount = value.amount;
  if (!isRecord(amount))
    fail(`${label} milestone amount must be a Money value.`);
  requireCurrency(amount.currency, `${label} milestone amount currency`);
  requireSafeMinor(amount.amountMinor, `${label} milestone amount`);
  return value as unknown as BillingMilestone;
}

function requireState(value: unknown, index: number): BillingAccountingState {
  const label = `Invoice planning item ${index + 1}`;
  if (!isRecord(value)) fail(`${label} accounting state must be an object.`);
  if (
    typeof value.status !== "string" ||
    !ACCOUNTING_STATUSES.includes(value.status)
  )
    fail(
      `${label} accounting state status must be "not-requested", "requested", "unknown" or "verified".`,
    );
  if (value.status === "verified") {
    if (!isRecord(value.receipt))
      fail(`${label} verified accounting state requires a receipt.`);
    if (
      typeof value.receipt.status !== "string" ||
      !RECEIPT_STATUSES.includes(value.receipt.status)
    )
      fail(`${label} receipt status must be "open", "paid" or "void".`);
  }
  return value as unknown as BillingAccountingState;
}

function requireExternalInvoiceId(
  value: unknown,
  index: number,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.trim().length === 0)
    fail(
      `Invoice planning item ${index + 1} externalInvoiceId must be null or a non-empty string.`,
    );
  return value;
}

/**
 * Decides the accounting action for each milestone. Eligibility stays strictly
 * separate from externally verified accounting state: this function never
 * mutates a state or contacts a provider.
 */
export function planInvoiceActions(
  input: PlanInvoiceActionsInput,
): InvoiceAction[] {
  if (!isRecord(input))
    fail("Invoice planning input must be an object with items and facts.");
  if (!Array.isArray(input.items))
    fail("Invoice planning items must be an array.");
  const facts = requireFacts(input.facts);

  return input.items.map((item, index) => {
    if (!isRecord(item))
      fail(`Invoice planning item ${index + 1} must be an object.`);
    const milestone = requireMilestone(item.milestone, index);
    const state = requireState(item.state, index);
    const externalInvoiceId = requireExternalInvoiceId(
      item.externalInvoiceId,
      index,
    );
    const milestoneId = milestone.id;

    // Credits are never invoiced back to the customer; accounting owns the memo.
    if (milestone.amount.amountMinor < 0)
      return {
        milestoneId,
        action: "none" as const,
        reason: "credit memo handled in accounting",
      };

    let eligibility: Eligibility;
    try {
      eligibility = billingEligibility(milestone, facts);
    } catch (error) {
      return fail(
        error instanceof Error
          ? error.message
          : "Billing eligibility could not be evaluated.",
      );
    }
    if (eligibility !== "eligible")
      return {
        milestoneId,
        action: "none" as const,
        reason: "milestone is not eligible for invoicing",
      };

    if (state.status === "not-requested")
      return {
        milestoneId,
        action: "request-invoice" as const,
        reason: "eligible for invoicing and no invoice requested yet",
      };

    if (state.status !== "verified") {
      if (externalInvoiceId === null)
        return {
          milestoneId,
          action: "none" as const,
          reason: "awaiting accounting id",
        };
      return {
        milestoneId,
        action: "refresh-status" as const,
        reason: "awaiting verified accounting status",
      };
    }

    switch (state.receipt.status) {
      case "paid":
        return {
          milestoneId,
          action: "none" as const,
          reason: "invoice verified paid",
        };
      case "open":
        return {
          milestoneId,
          action: "refresh-status" as const,
          reason: "invoice verified open; outcome not yet final",
        };
      default:
        return {
          milestoneId,
          action: "none" as const,
          reason: "invoice verified void",
        };
    }
  });
}

/**
 * Contract total including customer-accepted change orders. Only an executed
 * contract carries billable scope.
 */
export function contractTotalWithChangeOrders(
  contract: Contract,
  changeOrders: readonly ChangeOrder[],
): Money {
  if (!isRecord(contract)) fail("Contract must be an object.");
  if (contract.state !== "executed")
    fail(
      `Contract ${String(contract.id)} is ${String(contract.state)}; the revised total requires an executed contract.`,
    );
  try {
    return revisedContractTotal(contract.total, changeOrders);
  } catch (error) {
    if (error instanceof MoneyPathError) throw error;
    return fail(
      error instanceof Error
        ? error.message
        : "The revised contract total could not be computed.",
    );
  }
}

export type InvoiceSyncErrorCode =
  "transient" | "conflict" | "validation" | "not-found";

export interface InvoiceSyncResult {
  readonly milestoneId: string;
  readonly receipt?: AccountingInvoiceReceipt;
  readonly error?: InvoiceSyncErrorCode;
}

export interface SyncableInvoiceAction extends InvoiceAction {
  readonly externalInvoiceId?: string | null;
}

function isAccountingErrorCode(value: unknown): value is InvoiceSyncErrorCode {
  return (
    value === "transient" ||
    value === "conflict" ||
    value === "validation" ||
    value === "not-found"
  );
}

/**
 * Executes a plan against the accounting port. One provider failure never
 * aborts the rest: every item yields a result in plan order, and no
 * AccountingError escapes.
 */
export async function syncInvoices(
  port: AccountingPort,
  plan: readonly SyncableInvoiceAction[],
  lookup: (milestoneId: string) => InvoiceRequest,
): Promise<InvoiceSyncResult[]> {
  if (!isRecord(port)) fail("An accounting port is required to sync invoices.");
  if (typeof lookup !== "function")
    fail("A milestone lookup function is required to sync invoices.");
  if (!Array.isArray(plan)) fail("An invoice plan array is required.");

  const results: InvoiceSyncResult[] = [];
  for (const [index, entry] of plan.entries()) {
    if (!isRecord(entry))
      fail(`Invoice plan item ${index + 1} must be an object.`);
    const milestoneId = requireNonEmptyText(
      entry.milestoneId,
      `Invoice plan item ${index + 1} milestoneId`,
    );
    if (entry.action === "none") {
      results.push({ milestoneId });
      continue;
    }
    if (entry.action !== "request-invoice" && entry.action !== "refresh-status")
      fail(
        `Invoice plan item ${index + 1} has an unknown action ${String(entry.action)}.`,
      );

    try {
      if (entry.action === "request-invoice") {
        const receipt = await port.createInvoice(lookup(milestoneId));
        results.push({ milestoneId, receipt });
        continue;
      }
      const externalInvoiceId = requireExternalInvoiceId(
        entry.externalInvoiceId ?? null,
        index,
      );
      if (externalInvoiceId === null) {
        results.push({ milestoneId, error: "validation" });
        continue;
      }
      const receipt = await port.fetchInvoice(externalInvoiceId);
      results.push({ milestoneId, receipt });
    } catch (error) {
      if (
        error instanceof AccountingError &&
        isAccountingErrorCode(error.code)
      ) {
        results.push({ milestoneId, error: error.code });
        continue;
      }
      throw error;
    }
  }
  return results;
}
