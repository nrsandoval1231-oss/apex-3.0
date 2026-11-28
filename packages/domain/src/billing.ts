// Billing schedule domain: pure integer-cent allocation with eligibility kept
// strictly separate from externally verified accounting state.
import type { Currency, Money } from "./proposal.js";

/** An intentional, customer-safe billing validation failure. */
export class BillingError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "BillingError";
  }
}

export type BillingMilestoneKind =
  "deposit" | "progress" | "final" | "change-order";

export type BillingTrigger =
  | { readonly type: "contract-executed" }
  | { readonly type: "milestone-complete"; readonly projectMilestoneId: string }
  | { readonly type: "substantial-completion" }
  | { readonly type: "change-order-accepted"; readonly changeOrderId: string };

export type BillingBasis =
  | { readonly type: "percent"; readonly bps: number }
  | { readonly type: "fixed"; readonly amountMinor: number };

export interface BillingTerm {
  readonly id: string;
  readonly kind: BillingMilestoneKind;
  readonly label: string;
  readonly basis: BillingBasis;
  readonly trigger: BillingTrigger;
}

export interface BillingMilestone {
  readonly id: string;
  readonly sequence: number;
  readonly kind: BillingMilestoneKind;
  readonly label: string;
  readonly amount: Money;
  readonly trigger: BillingTrigger;
}

export interface BillingFacts {
  readonly contractExecuted: boolean;
  readonly completedProjectMilestoneIds: readonly string[];
  readonly substantialCompletion: boolean;
  readonly acceptedChangeOrderIds: readonly string[];
}

export type Eligibility = "eligible" | "not-eligible";

export type AccountingDocumentType = "invoice" | "credit-memo";

export interface AccountingInvoiceReceipt {
  readonly source: "quickbooks" | "fake";
  readonly externalInvoiceId: string;
  readonly status: "open" | "paid" | "void";
  readonly totalMinor: number;
  readonly paidMinor: number;
  readonly currency: Currency;
  readonly verifiedAt: string;
  readonly documentType?: AccountingDocumentType;
}

export type BillingDiscrepancy =
  "amount-mismatch" | "currency-mismatch" | "overpaid";

export type BillingAccountingState =
  | { readonly status: "not-requested" | "requested" | "unknown" }
  | {
      readonly status: "verified";
      readonly receipt: AccountingInvoiceReceipt;
      readonly discrepancy: null | BillingDiscrepancy;
    };

const CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];
const KINDS: readonly BillingMilestoneKind[] = [
  "deposit",
  "progress",
  "final",
  "change-order",
];
const MAX_TERMS = 20;
const MAX_BPS = 10_000;
const BPS_DENOMINATOR = 10_000;

function fail(message: string): never {
  throw new BillingError(message);
}

function requireNonEmptyText(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0)
    fail(`${name} must be a non-empty string.`);
  return value;
}

function requireCurrency(value: unknown, name: string): Currency {
  if (typeof value !== "string" || !CURRENCIES.includes(value as Currency))
    fail(`${name} must be one of ${CURRENCIES.join(", ")}.`);
  return value as Currency;
}

function requireSafeMinor(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    fail(`${name} must be a safe integer in minor units.`);
  return value;
}

function requirePositiveMinor(value: unknown, name: string): number {
  const minor = requireSafeMinor(value, name);
  if (minor <= 0) fail(`${name} must be a positive integer in minor units.`);
  return minor;
}

function requireKind(value: unknown, name: string): BillingMilestoneKind {
  if (
    typeof value !== "string" ||
    !KINDS.includes(value as BillingMilestoneKind)
  )
    fail(`${name} must be a known billing milestone kind.`);
  return value as BillingMilestoneKind;
}

function requireTrigger(value: BillingTrigger, name: string): BillingTrigger {
  if (value === null || typeof value !== "object")
    fail(`${name} must be a billing trigger.`);
  switch (value.type) {
    case "contract-executed":
    case "substantial-completion":
      return value;
    case "milestone-complete":
      requireNonEmptyText(
        value.projectMilestoneId,
        `${name}.projectMilestoneId`,
      );
      return value;
    case "change-order-accepted":
      requireNonEmptyText(value.changeOrderId, `${name}.changeOrderId`);
      return value;
    default:
      return fail(`${name} has an unknown trigger type.`);
  }
}

const ISO_UTC_INSTANT =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,3})?Z$/;

function requireIsoUtc(value: unknown, name: string): string {
  if (typeof value !== "string" || !ISO_UTC_INSTANT.test(value))
    fail(`${name} must be an ISO-8601 UTC instant ending in "Z".`);
  return value;
}

interface PercentShare {
  /** Index into the percent-term list, used for deterministic tie-breaking. */
  readonly order: number;
  readonly bps: number;
  readonly baseMinor: number;
  readonly remainder: number;
}

/**
 * Allocates the remainder across percent terms: floor first, then leftover cents
 * one at a time to the largest fractional remainders, ties broken by term order.
 */
function allocatePercentages(
  remainderMinor: number,
  bpsValues: readonly number[],
): number[] {
  const shares: PercentShare[] = bpsValues.map((bps, order) => {
    const product = BigInt(remainderMinor) * BigInt(bps);
    const base = product / BigInt(BPS_DENOMINATOR);
    const fraction = product % BigInt(BPS_DENOMINATOR);
    if (base > BigInt(Number.MAX_SAFE_INTEGER))
      fail("Percent allocation exceeds safe integer minor units.");
    return {
      order,
      bps,
      baseMinor: Number(base),
      remainder: Number(fraction),
    };
  });
  const amounts = shares.map((share) => share.baseMinor);
  let leftover =
    remainderMinor - amounts.reduce((total, amount) => total + amount, 0);
  if (leftover < 0 || leftover >= shares.length)
    fail("Percent allocation left an impossible remainder.");
  const ranked = [...shares].sort((left, right) => {
    if (left.remainder !== right.remainder)
      return right.remainder - left.remainder;
    return left.order - right.order;
  });
  for (const share of ranked) {
    if (leftover === 0) break;
    amounts[share.order] = (amounts[share.order] ?? 0) + 1;
    leftover -= 1;
  }
  return amounts;
}

export function buildBillingSchedule(
  contractTotal: Money,
  terms: readonly BillingTerm[],
): BillingMilestone[] {
  if (contractTotal === null || typeof contractTotal !== "object")
    fail("Contract total must be a Money value.");
  const currency = requireCurrency(
    contractTotal.currency,
    "Contract total currency",
  );
  const totalMinor = requirePositiveMinor(
    contractTotal.amountMinor,
    "Contract total amount",
  );
  if (!Array.isArray(terms) || terms.length === 0)
    fail("A billing schedule requires at least one term.");
  if (terms.length > MAX_TERMS)
    fail(`A billing schedule may not exceed ${MAX_TERMS} terms.`);

  const seenIds = new Set<string>();
  const normalized = terms.map((term, index) => {
    const name = `Term ${index + 1}`;
    const id = requireNonEmptyText(term.id, `${name} id`);
    if (seenIds.has(id)) fail(`Duplicate billing term id "${id}".`);
    seenIds.add(id);
    const kind = requireKind(term.kind, `${name} kind`);
    if (kind === "change-order")
      fail(
        "Change-order milestones are issued separately from the contract schedule.",
      );
    const label = requireNonEmptyText(term.label, `${name} label`);
    const trigger = requireTrigger(term.trigger, `${name} trigger`);
    const basis = term.basis;
    if (basis === null || typeof basis !== "object")
      fail(`${name} must declare a percent or fixed basis.`);
    if (basis.type === "percent") {
      if (
        typeof basis.bps !== "number" ||
        !Number.isInteger(basis.bps) ||
        basis.bps < 0 ||
        basis.bps > MAX_BPS
      )
        fail(
          `${name} basis points must be an integer from 0 through ${MAX_BPS}.`,
        );
      return {
        id,
        kind,
        label,
        trigger,
        basis: { type: "percent" as const, bps: basis.bps },
      };
    }
    if (basis.type === "fixed") {
      const amountMinor = requireSafeMinor(
        basis.amountMinor,
        `${name} fixed amount`,
      );
      if (amountMinor < 0) fail(`${name} fixed amount must be non-negative.`);
      return {
        id,
        kind,
        label,
        trigger,
        basis: { type: "fixed" as const, amountMinor },
      };
    }
    return fail(`${name} basis must be "percent" or "fixed".`);
  });

  const depositIndex = normalized.findIndex((term) => term.kind === "deposit");
  if (depositIndex > 0) fail("A deposit term, when present, must be first.");
  const depositCount = normalized.filter(
    (term) => term.kind === "deposit",
  ).length;
  if (depositCount > 1)
    fail("A billing schedule may include at most one deposit term.");
  const finalIndices = normalized.flatMap((term, index) =>
    term.kind === "final" ? [index] : [],
  );
  if (finalIndices.length !== 1)
    fail("A billing schedule requires exactly one final term.");
  if (finalIndices[0] !== normalized.length - 1)
    fail("The final term must be last.");

  let fixedTotalMinor = 0;
  for (const term of normalized) {
    if (term.basis.type !== "fixed") continue;
    fixedTotalMinor += term.basis.amountMinor;
    if (!Number.isSafeInteger(fixedTotalMinor))
      fail("Fixed billing amounts exceed safe integer minor units.");
  }
  const remainderMinor = totalMinor - fixedTotalMinor;
  if (remainderMinor < 0)
    fail("Fixed billing amounts exceed the contract total.");

  const percentTerms = normalized.filter(
    (term) => term.basis.type === "percent",
  );
  const percentAmounts = new Map<string, number>();
  if (percentTerms.length > 0) {
    const bpsTotal = percentTerms.reduce(
      (sum, term) => sum + (term.basis.type === "percent" ? term.basis.bps : 0),
      0,
    );
    if (bpsTotal !== MAX_BPS)
      fail(`Percent terms must total exactly ${MAX_BPS} basis points.`);
    const allocated = allocatePercentages(
      remainderMinor,
      percentTerms.map((term) =>
        term.basis.type === "percent" ? term.basis.bps : 0,
      ),
    );
    percentTerms.forEach((term, index) => {
      percentAmounts.set(term.id, allocated[index] ?? 0);
    });
  } else if (remainderMinor !== 0) {
    fail(
      "A schedule without percent terms must allocate the full contract total.",
    );
  }

  const milestones: BillingMilestone[] = normalized.map((term, index) => {
    const amountMinor =
      term.basis.type === "fixed"
        ? term.basis.amountMinor
        : (percentAmounts.get(term.id) ?? 0);
    requireSafeMinor(amountMinor, `Milestone ${index + 1} amount`);
    if (amountMinor < 0) fail("Billing milestones may not be negative here.");
    return {
      id: term.id,
      sequence: index + 1,
      kind: term.kind,
      label: term.label,
      amount: { currency, amountMinor },
      trigger: term.trigger,
    };
  });

  const scheduleTotal = milestones.reduce(
    (sum, milestone) => sum + milestone.amount.amountMinor,
    0,
  );
  if (scheduleTotal !== totalMinor)
    fail("Billing schedule total does not equal the contract total.");
  return milestones;
}

export function billingEligibility(
  milestone: BillingMilestone,
  facts: BillingFacts,
): Eligibility {
  if (milestone === null || typeof milestone !== "object")
    fail("A billing milestone is required.");
  if (facts === null || typeof facts !== "object")
    fail("Billing facts are required.");
  if (!facts.contractExecuted) return "not-eligible";
  const trigger = milestone.trigger;
  switch (trigger.type) {
    case "contract-executed":
      return "eligible";
    case "substantial-completion":
      return facts.substantialCompletion ? "eligible" : "not-eligible";
    case "milestone-complete":
      return Array.isArray(facts.completedProjectMilestoneIds) &&
        facts.completedProjectMilestoneIds.includes(trigger.projectMilestoneId)
        ? "eligible"
        : "not-eligible";
    case "change-order-accepted":
      return Array.isArray(facts.acceptedChangeOrderIds) &&
        facts.acceptedChangeOrderIds.includes(trigger.changeOrderId)
        ? "eligible"
        : "not-eligible";
    default:
      return "not-eligible";
  }
}

/**
 * Shared receipt validation used both when applying a receipt to a milestone and
 * when re-validating receipts already recorded in a summary. A verified receipt
 * is evidence, so it is held to the same constraints in every entry point.
 */
function assertValidReceipt(receipt: AccountingInvoiceReceipt): void {
  if (receipt === null || typeof receipt !== "object")
    fail("An accounting receipt is required.");
  requireCurrency(receipt.currency, "Receipt currency");
  if (receipt.source !== "quickbooks" && receipt.source !== "fake")
    fail('Receipt source must be "quickbooks" or "fake".');
  requireNonEmptyText(receipt.externalInvoiceId, "Receipt external invoice id");
  if (
    receipt.status !== "open" &&
    receipt.status !== "paid" &&
    receipt.status !== "void"
  )
    fail('Receipt status must be "open", "paid" or "void".');
  const totalMinor = requireSafeMinor(receipt.totalMinor, "Receipt total");
  if (totalMinor < 0) fail("Receipt total must be non-negative.");
  const paidMinor = requireSafeMinor(receipt.paidMinor, "Receipt paid amount");
  if (paidMinor < 0) fail("Receipt paid amount must be non-negative.");
  requireIsoUtc(receipt.verifiedAt, "Receipt verifiedAt");
  if (
    receipt.documentType !== undefined &&
    receipt.documentType !== "invoice" &&
    receipt.documentType !== "credit-memo"
  )
    fail('Receipt documentType must be "invoice" or "credit-memo".');
}

export function applyAccountingReceipt(
  milestone: BillingMilestone,
  receipt: AccountingInvoiceReceipt,
): BillingAccountingState {
  if (milestone === null || typeof milestone !== "object")
    fail("A billing milestone is required.");
  assertValidReceipt(receipt);
  const currency = requireCurrency(receipt.currency, "Receipt currency");
  const totalMinor = requireSafeMinor(receipt.totalMinor, "Receipt total");
  const paidMinor = requireSafeMinor(receipt.paidMinor, "Receipt paid amount");

  const milestoneMinor = requireSafeMinor(
    milestone.amount?.amountMinor,
    "Milestone amount",
  );
  const milestoneCurrency = requireCurrency(
    milestone.amount?.currency,
    "Milestone currency",
  );
  const isCredit = milestoneMinor < 0;
  const expectedMinor = isCredit ? Math.abs(milestoneMinor) : milestoneMinor;

  let documentMismatch = false;
  if (isCredit) {
    if (receipt.documentType !== "credit-memo") documentMismatch = true;
  } else if (receipt.documentType === "credit-memo") {
    documentMismatch = true;
  }

  let discrepancy: BillingDiscrepancy | null = null;
  if (currency !== milestoneCurrency) discrepancy = "currency-mismatch";
  else if (paidMinor > totalMinor) discrepancy = "overpaid";
  else if (documentMismatch || totalMinor !== expectedMinor)
    discrepancy = "amount-mismatch";

  return { status: "verified", receipt, discrepancy };
}

export function changeOrderMilestone(input: {
  readonly id: string;
  readonly sequence: number;
  readonly changeOrderId: string;
  readonly label: string;
  readonly delta: Money;
}): BillingMilestone {
  if (input === null || typeof input !== "object")
    fail("A change-order milestone input is required.");
  const id = requireNonEmptyText(input.id, "Change-order milestone id");
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 1)
    fail("Change-order milestone sequence must be a positive integer.");
  const changeOrderId = requireNonEmptyText(
    input.changeOrderId,
    "Change order id",
  );
  const label = requireNonEmptyText(
    input.label,
    "Change-order milestone label",
  );
  const delta = input.delta;
  if (delta === null || typeof delta !== "object")
    fail("Change-order delta must be a Money value.");
  const currency = requireCurrency(
    delta.currency,
    "Change-order delta currency",
  );
  const amountMinor = requireSafeMinor(
    delta.amountMinor,
    "Change-order delta amount",
  );
  if (amountMinor === 0)
    fail(
      "A change-order milestone must move the contract total by a non-zero amount.",
    );
  return {
    id,
    sequence: input.sequence,
    kind: "change-order",
    label,
    amount: { currency, amountMinor },
    trigger: { type: "change-order-accepted", changeOrderId },
  };
}

export interface BillingSummaryItem {
  readonly milestone: BillingMilestone;
  readonly state: BillingAccountingState;
}

export interface BillingSummary {
  readonly currency: Currency;
  readonly scheduledMinor: number;
  readonly verifiedInvoicedMinor: number;
  readonly verifiedPaidMinor: number;
  readonly unverifiedMinor: number;
  readonly outstandingVerifiedMinor: number;
}

function verifiedReceiptOf(
  state: BillingAccountingState,
): AccountingInvoiceReceipt | null {
  if (state === null || typeof state !== "object") return null;
  if (state.status !== "verified") return null;
  return state.receipt;
}

export function summarizeBilling(
  items: readonly BillingSummaryItem[],
): BillingSummary {
  if (!Array.isArray(items) || items.length === 0)
    fail("A billing summary requires at least one milestone.");
  let currency: Currency | null = null;
  const assertCurrency = (value: Currency): void => {
    if (currency === null) currency = value;
    else if (currency !== value) fail("Billing summary cannot mix currencies.");
  };

  let scheduledMinor = 0;
  let verifiedInvoicedMinor = 0;
  let verifiedPaidMinor = 0;
  let unverifiedMinor = 0;

  for (const item of items) {
    if (item === null || typeof item !== "object")
      fail("Each billing summary item requires a milestone and state.");
    const amount = item.milestone?.amount;
    if (amount === null || typeof amount !== "object")
      fail("Each billing milestone must carry a Money amount.");
    assertCurrency(requireCurrency(amount.currency, "Milestone currency"));
    const milestoneMinor = requireSafeMinor(
      amount.amountMinor,
      "Milestone amount",
    );
    scheduledMinor += milestoneMinor;
    if (!Number.isSafeInteger(scheduledMinor))
      fail("Scheduled billing total exceeds safe integer minor units.");

    const receipt = verifiedReceiptOf(item.state);
    if (receipt === null) {
      unverifiedMinor += milestoneMinor;
      if (!Number.isSafeInteger(unverifiedMinor))
        fail("Unverified billing total exceeds safe integer minor units.");
      continue;
    }
    assertValidReceipt(receipt);
    if (receipt.status === "void") {
      unverifiedMinor += milestoneMinor;
      if (!Number.isSafeInteger(unverifiedMinor))
        fail("Unverified billing total exceeds safe integer minor units.");
      continue;
    }
    assertCurrency(requireCurrency(receipt.currency, "Receipt currency"));
    const totalMinor = requireSafeMinor(receipt.totalMinor, "Receipt total");
    const paidMinor = requireSafeMinor(
      receipt.paidMinor,
      "Receipt paid amount",
    );
    verifiedInvoicedMinor += totalMinor;
    verifiedPaidMinor += paidMinor;
    if (
      !Number.isSafeInteger(verifiedInvoicedMinor) ||
      !Number.isSafeInteger(verifiedPaidMinor)
    )
      fail("Verified billing totals exceed safe integer minor units.");
  }

  return {
    currency: currency ?? fail("A billing summary requires a currency."),
    scheduledMinor,
    verifiedInvoicedMinor,
    verifiedPaidMinor,
    unverifiedMinor,
    outstandingVerifiedMinor: verifiedInvoicedMinor - verifiedPaidMinor,
  };
}
