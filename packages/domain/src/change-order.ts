/**
 * Change orders are the only path for scope or price changes after a contract is
 * executed. Pure and deterministic: every time budget and hash input is supplied by
 * the caller, money stays in integer minor units.
 */
import type { UserRole } from "./lifecycle";
import type { Currency, Money } from "./proposal";
import { canonicalProposalJson } from "./proposal";

/** Intentional, customer-safe change-order rejection; never a generic RangeError. */
export class ChangeOrderError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "ChangeOrderError";
  }
}

export type ChangeOrderState =
  | "draft"
  | "internal-review"
  | "approved"
  | "customer-accepted"
  | "rejected"
  | "voided";

export type ChangeOrderLineKind = "add" | "credit";

export interface ChangeOrderLine {
  readonly id: string;
  readonly description: string;
  readonly kind: ChangeOrderLineKind;
  /** Always positive; `kind` alone decides whether the line adds or credits. */
  readonly amount: Money;
}

export interface ChangeOrderCustomerAcceptance {
  readonly signerName: string;
  readonly acceptedAt: string;
  readonly contentHash: string;
}

export interface ChangeOrder {
  readonly id: string;
  readonly contractId: string;
  readonly contractContentHash: string;
  readonly sequence: number;
  readonly state: ChangeOrderState;
  readonly reason: string;
  readonly lines: readonly ChangeOrderLine[];
  readonly createdBy: string;
  readonly approvedBy: string | null;
  /** True when an administrator approved a change order they created. */
  readonly selfApproved: boolean;
  readonly customerAcceptance: ChangeOrderCustomerAcceptance | null;
}

export const CHANGE_ORDER_LIMITS = Object.freeze({
  lines: 100,
  description: 500,
  reason: 2000,
  identity: 200,
});

const currencies: readonly string[] = ["USD", "CAD", "EUR", "GBP"];
const states: readonly string[] = [
  "draft",
  "internal-review",
  "approved",
  "customer-accepted",
  "rejected",
  "voided",
];
const roles: readonly string[] = [
  "owner",
  "admin",
  "estimator",
  "office",
  "sales",
  "field",
  "customer",
];
const terminalStates: readonly string[] = [
  "customer-accepted",
  "rejected",
  "voided",
];
const contractStates: readonly string[] = [
  "pending-signature",
  "executed",
  "voided",
];

/** Runtime shape guard; deliberately non-narrowing so typed inputs stay typed. */
function assertRecord(value: unknown, label: string): void {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ChangeOrderError(`${label} must be an object.`);
}

function textValue(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new ChangeOrderError(
      `${label} must be non-empty text of at most ${max} characters.`,
    );
  return value;
}

function requireCurrency(value: unknown): asserts value is Currency {
  if (typeof value !== "string" || !currencies.includes(value))
    throw new ChangeOrderError(
      "Use a supported two-decimal currency: USD, CAD, EUR or GBP.",
    );
}

function requireState(value: unknown): asserts value is ChangeOrderState {
  if (typeof value !== "string" || !states.includes(value))
    throw new ChangeOrderError(
      "Use one of the documented change-order states.",
    );
}

function requireRole(value: unknown): asserts value is UserRole {
  if (typeof value !== "string" || !roles.includes(value))
    throw new ChangeOrderError("Use a documented user role.");
}

function requireIsoTimestamp(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new ChangeOrderError(`${label} must be an ISO-8601 UTC timestamp.`);
  return value;
}

function requireHash(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new ChangeOrderError(
      `${label} must be a lowercase SHA-256 hex digest.`,
    );
  return value;
}

/**
 * Validates line shape and returns the single currency all lines share. When
 * `expected` is given, every line must use it.
 */
function linesCurrency(
  lines: readonly ChangeOrderLine[],
  expected: Currency | null,
): Currency {
  if (!Array.isArray(lines))
    throw new ChangeOrderError("Provide a list of change-order lines.");
  if (lines.length < 1 || lines.length > CHANGE_ORDER_LIMITS.lines)
    throw new ChangeOrderError(
      `A change order requires 1–${CHANGE_ORDER_LIMITS.lines} lines.`,
    );
  const ids = new Set<string>();
  let currency: Currency | null = null;
  for (const line of lines) {
    assertRecord(line, "Change-order line");
    const id = textValue(
      line.id,
      "Change-order line identity",
      CHANGE_ORDER_LIMITS.identity,
    );
    if (ids.has(id))
      throw new ChangeOrderError(
        `Duplicate change-order line identity "${id}" would double-count the change.`,
      );
    ids.add(id);
    textValue(
      line.description,
      "Change-order line description",
      CHANGE_ORDER_LIMITS.description,
    );
    if (line.kind !== "add" && line.kind !== "credit")
      throw new ChangeOrderError(
        'Specify the change-order line kind: "add" or "credit".',
      );
    assertRecord(line.amount, "Change-order line amount");
    requireCurrency(line.amount.currency);
    if (expected !== null && line.amount.currency !== expected)
      throw new ChangeOrderError(
        `Every change-order line must use ${expected} major-unit currency.`,
      );
    if (currency !== null && line.amount.currency !== currency)
      throw new ChangeOrderError(
        "All change-order lines must share one currency.",
      );
    currency = line.amount.currency;
    if (
      !Number.isSafeInteger(line.amount.amountMinor) ||
      line.amount.amountMinor <= 0
    )
      throw new ChangeOrderError(
        "Change-order line amounts must be positive safe integer minor units; the line kind decides the sign.",
      );
  }
  return currency as Currency;
}

function linesDelta(lines: readonly ChangeOrderLine[]): bigint {
  let total = BigInt(0);
  for (const line of lines)
    total +=
      line.kind === "add"
        ? BigInt(line.amount.amountMinor)
        : -BigInt(line.amount.amountMinor);
  return total;
}

function deltaMoney(total: bigint, currency: Currency): Money {
  if (total === BigInt(0))
    throw new ChangeOrderError(
      "A change order must change the contract total; the net delta cannot be zero.",
    );
  if (
    total > BigInt(Number.MAX_SAFE_INTEGER) ||
    total < BigInt(Number.MIN_SAFE_INTEGER)
  )
    throw new ChangeOrderError(
      "Change-order total is outside the supported safe minor-unit range.",
    );
  return { currency, amountMinor: Number(total) };
}

/** Scope changes are legal only once the contract has been executed. */
export function canOpenChangeOrder(
  contractState: "pending-signature" | "executed" | "voided",
): boolean {
  if (!contractStates.includes(contractState))
    throw new ChangeOrderError(
      "Use a documented contract state: pending-signature, executed or voided.",
    );
  return contractState === "executed";
}

/** Sequence numbers are unique positive integers; the next one is max + 1. */
export function nextChangeOrderSequence(
  existingSequences: readonly number[],
): number {
  if (!Array.isArray(existingSequences))
    throw new ChangeOrderError("Provide the existing change-order sequences.");
  const seen = new Set<number>();
  let max = 0;
  for (const sequence of existingSequences) {
    if (!Number.isSafeInteger(sequence) || sequence <= 0)
      throw new ChangeOrderError(
        "Existing change-order sequences must be positive safe integers.",
      );
    if (seen.has(sequence))
      throw new ChangeOrderError(
        `Duplicate change-order sequence ${sequence} is not allowed.`,
      );
    seen.add(sequence);
    if (sequence > max) max = sequence;
  }
  const next = max + 1;
  if (!Number.isSafeInteger(next))
    throw new ChangeOrderError(
      "The next change-order sequence is outside the safe integer range.",
    );
  return next;
}

/** Net signed delta of the lines: additions minus credits, never zero. */
export function calculateChangeOrderDelta(
  lines: readonly ChangeOrderLine[],
  currency: Currency,
): Money {
  requireCurrency(currency);
  linesCurrency(lines, currency);
  return deltaMoney(linesDelta(lines), currency);
}

/** SHA-256 of the canonical change-order content that the customer accepts. */
export async function changeOrderContentHash(co: ChangeOrder): Promise<string> {
  assertRecord(co, "Change order");
  const id = textValue(
    co.id,
    "Change-order identity",
    CHANGE_ORDER_LIMITS.identity,
  );
  const contractId = textValue(
    co.contractId,
    "Contract identity",
    CHANGE_ORDER_LIMITS.identity,
  );
  const contractContentHash = requireHash(
    co.contractContentHash,
    "Contract content hash",
  );
  if (!Number.isSafeInteger(co.sequence) || co.sequence <= 0)
    throw new ChangeOrderError(
      "Change-order sequence must be a positive safe integer.",
    );
  const reason = textValue(
    co.reason,
    "Change-order reason",
    CHANGE_ORDER_LIMITS.reason,
  );
  linesCurrency(co.lines, null);
  const canonical = canonicalProposalJson({
    id,
    contractId,
    contractContentHash,
    sequence: co.sequence,
    reason,
    lines: co.lines.map((line) => ({
      id: line.id,
      description: line.description,
      kind: line.kind,
      amount: {
        currency: line.amount.currency,
        amountMinor: line.amount.amountMinor,
      },
    })),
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

export interface ChangeOrderTransitionContext {
  readonly actorId: string;
  readonly actorRole: UserRole;
  readonly now: string;
  /** The customer's acceptance evidence, required for customer acceptance. */
  readonly customerAcceptance?: ChangeOrderCustomerAcceptance;
  /** changeOrderContentHash(co) as computed by the caller. */
  readonly computedContentHash?: string;
}

interface PermittedEdges {
  readonly [from: string]: readonly ChangeOrderState[];
}

const permitted: PermittedEdges = {
  draft: ["internal-review", "voided"],
  "internal-review": ["draft", "approved", "rejected"],
  approved: ["customer-accepted", "voided"],
};

/**
 * Applies an approved change-order workflow transition and returns a new object.
 * Separation of duties: the creator cannot approve their own change order,
 * except a workspace administrator (domain role "owner"), whose self-approval
 * is allowed and recorded with `selfApproved: true`. A manager (domain role
 * "admin") can never approve their own change order.
 *
 * Callers accepting a change order MUST pass
 * `computedContentHash = await changeOrderContentHash(co)` for the exact draft
 * they showed the customer; the transition only verifies the customer's
 * acceptance evidence against that caller-supplied digest.
 */
export function transitionChangeOrder(
  co: ChangeOrder,
  to: ChangeOrderState,
  ctx: ChangeOrderTransitionContext,
): ChangeOrder {
  assertRecord(co, "Change order");
  requireState(co.state);
  requireState(to);
  assertRecord(ctx, "Transition context");
  // Actor identities are compared case-sensitively but never with stray
  // surrounding whitespace; storing the trimmed id keeps evidence consistent.
  const actorId = textValue(
    ctx.actorId,
    "Transition actor identity",
    CHANGE_ORDER_LIMITS.identity,
  ).trim();
  const createdBy = typeof co.createdBy === "string" ? co.createdBy.trim() : "";
  if (!createdBy)
    throw new ChangeOrderError(
      "Change-order creator identity must be non-empty.",
    );
  requireRole(ctx.actorRole);
  requireIsoTimestamp(ctx.now, "Transition timestamp");
  const from = co.state;
  if (terminalStates.includes(from))
    throw new ChangeOrderError(
      `Change orders in state "${from}" are terminal and cannot change.`,
    );
  if (!permitted[from]?.includes(to))
    throw new ChangeOrderError(
      `Illegal change-order transition from "${from}" to "${to}".`,
    );
  const ownerOrAdmin = ctx.actorRole === "owner" || ctx.actorRole === "admin";
  let customerAcceptance = co.customerAcceptance;
  let selfApproved = false;
  if (from === "draft" && to === "internal-review") {
    if (actorId !== createdBy && !ownerOrAdmin && ctx.actorRole !== "estimator")
      throw new ChangeOrderError(
        "Only the creator, an estimator, a manager or an administrator may submit a change order for internal review.",
      );
  } else if (from === "internal-review" && to === "approved") {
    if (!ownerOrAdmin)
      throw new ChangeOrderError(
        "A manager or administrator must approve a change order.",
      );
    if (actorId === createdBy) {
      if (ctx.actorRole !== "owner")
        throw new ChangeOrderError(
          "Separation of duties: the change-order creator cannot approve it.",
        );
      selfApproved = true;
    }
  } else if (
    from === "internal-review" &&
    (to === "draft" || to === "rejected")
  ) {
    if (ctx.actorRole === "customer")
      throw new ChangeOrderError(
        "Only internal staff may send back or reject a change order under review.",
      );
  } else if (to === "customer-accepted") {
    // An accepted change order must actually change the contract (non-zero net
    // delta) and expose valid lines, exactly like the figure rolled into the
    // revised contract total.
    const lineCurrency = linesCurrency(co.lines, null);
    calculateChangeOrderDelta(co.lines, lineCurrency);
    const computed = requireHash(
      ctx.computedContentHash,
      "Computed change-order content hash",
    );
    const acceptance = ctx.customerAcceptance;
    if (!acceptance)
      throw new ChangeOrderError(
        "Customer acceptance evidence is required to accept a change order.",
      );
    assertRecord(acceptance, "Customer acceptance");
    textValue(
      acceptance.signerName,
      "Customer signer name",
      CHANGE_ORDER_LIMITS.identity,
    );
    requireIsoTimestamp(acceptance.acceptedAt, "Customer acceptance timestamp");
    if (Date.parse(acceptance.acceptedAt) > Date.parse(ctx.now))
      throw new ChangeOrderError(
        "Customer acceptance cannot be later than the transition time.",
      );
    requireHash(acceptance.contentHash, "Customer acceptance content hash");
    if (acceptance.contentHash !== computed)
      throw new ChangeOrderError(
        "Customer acceptance does not match the exact change-order content shown to the customer.",
      );
    customerAcceptance = {
      signerName: acceptance.signerName,
      acceptedAt: acceptance.acceptedAt,
      contentHash: acceptance.contentHash,
    };
  } else if (to === "voided" && !ownerOrAdmin)
    throw new ChangeOrderError(
      "Only a manager or administrator may void a change order.",
    );
  return {
    ...co,
    state: to,
    approvedBy: to === "approved" ? actorId : co.approvedBy,
    selfApproved: to === "approved" ? selfApproved : co.selfApproved,
    customerAcceptance,
  };
}

export interface DraftChangeOrderPatch {
  readonly reason?: string;
  readonly lines?: readonly ChangeOrderLine[];
}

/** Lines and reason are editable only while the change order is a draft. */
export function editDraftChangeOrder(
  co: ChangeOrder,
  patch: DraftChangeOrderPatch,
): ChangeOrder {
  assertRecord(co, "Change order");
  requireState(co.state);
  if (co.state !== "draft")
    throw new ChangeOrderError(
      "Only a draft change order may change its reason or lines.",
    );
  assertRecord(patch, "Draft change-order patch");
  let reason = co.reason;
  if (patch.reason !== undefined)
    reason = textValue(
      patch.reason,
      "Change-order reason",
      CHANGE_ORDER_LIMITS.reason,
    );
  let lines = co.lines;
  if (patch.lines !== undefined) {
    linesCurrency(patch.lines, null);
    lines = [...patch.lines];
  }
  return { ...co, reason, lines };
}

/** Contract total including only customer-accepted change orders. */
export function revisedContractTotal(
  original: Money,
  changeOrders: readonly ChangeOrder[],
): Money {
  assertRecord(original, "Original contract total");
  requireCurrency(original.currency);
  if (!Number.isSafeInteger(original.amountMinor) || original.amountMinor < 0)
    throw new ChangeOrderError(
      "Original contract total must be non-negative safe integer minor units.",
    );
  if (!Array.isArray(changeOrders))
    throw new ChangeOrderError("Provide the contract's change orders.");

  // Every listed change order must belong to this contract and carry a unique
  // identity and sequence, so a duplicated entry can never double-count.
  const seenIds = new Set<string>();
  const seenSequences = new Set<number>();
  let contractId: string | null = null;
  for (const co of changeOrders) {
    assertRecord(co, "Change order");
    requireState(co.state);
    const id = textValue(
      co.id,
      "Change-order identity",
      CHANGE_ORDER_LIMITS.identity,
    ).trim();
    if (seenIds.has(id))
      throw new ChangeOrderError(
        `Duplicate change-order identity "${id}" would double-count the change.`,
      );
    seenIds.add(id);
    if (!Number.isSafeInteger(co.sequence) || co.sequence <= 0)
      throw new ChangeOrderError(
        "Change-order sequence must be a positive safe integer.",
      );
    if (seenSequences.has(co.sequence))
      throw new ChangeOrderError(
        `Duplicate change-order sequence ${co.sequence} would double-count the change.`,
      );
    seenSequences.add(co.sequence);
    const orderContractId = textValue(
      co.contractId,
      "Contract identity",
      CHANGE_ORDER_LIMITS.identity,
    ).trim();
    if (contractId === null) contractId = orderContractId;
    else if (orderContractId !== contractId)
      throw new ChangeOrderError(
        `Change orders span multiple contracts (${contractId} and ${orderContractId}); pass only this contract's change orders.`,
      );
  }

  let total = BigInt(original.amountMinor);
  for (const co of changeOrders) {
    if (co.state !== "customer-accepted") continue;
    if (co.customerAcceptance === null)
      throw new ChangeOrderError(
        `Customer-accepted change order "${co.id}" has no customer acceptance evidence.`,
      );
    const delta = calculateChangeOrderDelta(co.lines, original.currency);
    total += BigInt(delta.amountMinor);
  }
  if (total <= BigInt(0))
    throw new ChangeOrderError(
      "Revised contract total must remain greater than zero.",
    );
  if (total > BigInt(Number.MAX_SAFE_INTEGER))
    throw new ChangeOrderError(
      "Revised contract total is outside the supported safe minor-unit range.",
    );
  return { currency: original.currency, amountMinor: Number(total) };
}
