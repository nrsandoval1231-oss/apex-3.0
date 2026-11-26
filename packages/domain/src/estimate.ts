/**
 * Estimating domain: priced, traceable estimates that feed Proposal Studio.
 *
 * Pure and framework independent. Designer measures (quantity facts); estimating owns
 * prices; Proposal Studio issues. Nothing here invents a price, a coefficient or an
 * approval: every amount needs an approved price with a documented basis or an explicit
 * not-applicable decision, and anything unresolved is a blocker, never a default.
 *
 * Conventions
 * - Money is integer cents (safe integers, bigint inside). Fee rates are integer basis
 *   points. There are no floats anywhere in an estimate; the digest refuses them.
 * - Quantities are decimal strings with at most four fractional digits (exact, no float
 *   error). Engine floats are converted once, half-up, by estimateQuantityFromNumber.
 * - Extended amount = round_half_up(quantity x unit price cents), rounded once per line.
 *   Subtotals add the rounded line amounts; the fee is rounded once on the fee base.
 * - The fee is a markup on cost (fee / fee base). The margin it earns on price is derived
 *   and labelled separately; the two are never interchangeable.
 * - Calculated quantities are planning quantities, never certified construction approval.
 */
import {
  MAX_FEE_RATE_BPS,
  feeOnCostCents,
  marginBpsFromMarkupBps,
  resolveApprovedPrice,
} from "./commercial";
import {
  canonicalProposalJson,
  isProposalDate,
  proposalExpiryTime,
  type Money,
  type ProposalAllowance,
  type ProposalCostLine,
  type ProposalFinancialInput,
  type ProposalSourceReference,
} from "./proposal";

/** An intentional, safe-to-display validation failure (mirrors ProposalInputError). */
export class EstimateInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "EstimateInputError";
  }
}

export interface EstimateBlocker {
  readonly code: EstimateBlockerCode;
  readonly message: string;
  /** Present when the blocker belongs to one line. */
  readonly lineId?: string;
}

/** Raised when an estimate with blockers is approved or used for issuance. */
export class EstimateBlockedError extends EstimateInputError {
  readonly blockers: readonly EstimateBlocker[];
  constructor(blockers: readonly EstimateBlocker[]) {
    super(
      `Estimate is blocked: ${blockers.map((blocker) => blocker.message).join(" ")}`,
    );
    this.name = "EstimateBlockedError";
    this.blockers = blockers;
  }
}

export const ESTIMATE_LIMITS = Object.freeze({
  lines: 500,
  text: 2000,
  id: 200,
  /** $1,000,000,000.00. Keeps every product, sum and fee far inside safe integers. */
  maxCents: 100_000_000_000,
  quantityScale: 4,
  /** Exclusive upper bound on a quantity's integer part (nine digits). */
  maxQuantity: 1_000_000_000,
});

export const ESTIMATE_SCHEMA_VERSION = 1;
export const ESTIMATE_CURRENCY = "USD" as const;

/** Printed wherever a Designer-derived quantity is shown or priced. */
export const ESTIMATE_QUANTITY_NOTICE =
  "Quantities are calculated planning quantities from a saved design revision. They are not a certified construction approval, engineering seal or code approval.";

// ---------------------------------------------------------------------------
// Decimal quantities
// ---------------------------------------------------------------------------

const SCALE = ESTIMATE_LIMITS.quantityScale;
const SCALE_FACTOR = BigInt(10) ** BigInt(SCALE);
const HALF = SCALE_FACTOR / BigInt(2);
const QUANTITY_PATTERN = /^(0|[1-9]\d{0,8})(\.\d{1,4})?$/;

function formatScaled(scaled: bigint): string {
  const whole = scaled / SCALE_FACTOR;
  const fraction = (scaled % SCALE_FACTOR)
    .toString()
    .padStart(SCALE, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/** Parse a quantity string into integer ten-thousandths. Strict: no signs, exponents or spaces. */
export function parseEstimateQuantity(value: string): bigint {
  if (typeof value !== "string" || !QUANTITY_PATTERN.test(value))
    throw new EstimateInputError(
      "A quantity is a plain decimal with up to nine whole digits and four decimals.",
    );
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE_FACTOR + BigInt(fraction.padEnd(SCALE, "0"));
}

/** Canonical form of a valid quantity: no trailing zeros ("2.50" becomes "2.5"). */
export function normalizeEstimateQuantity(value: string): string {
  return formatScaled(parseEstimateQuantity(value));
}

function plainDecimal(value: number): string {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = Number(exponentText);
  const [whole, fraction = ""] = mantissa.split(".");
  const digits = whole + fraction;
  const point = whole.length + exponent;
  if (point <= 0) return `0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + "0".repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * Convert an engine measurement (a double) to an exact decimal quantity. The number is
 * read as its shortest printed decimal and rounded half-up to four decimals, so the
 * result never depends on binary representation. Negative, non-finite or oversized
 * values are refused. The unrounded engine value stays in the calculation ledger.
 */
export function estimateQuantityFromNumber(value: number): string {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value >= ESTIMATE_LIMITS.maxQuantity
  )
    throw new EstimateInputError(
      "A measured quantity must be finite, non-negative and under one billion.",
    );
  const [whole, fraction = ""] = plainDecimal(value).split(".");
  let scaled =
    BigInt(whole) * SCALE_FACTOR +
    BigInt(fraction.slice(0, SCALE).padEnd(SCALE, "0"));
  if (fraction.length > SCALE && fraction.charCodeAt(SCALE) >= 53)
    scaled += BigInt(1);
  if (scaled >= BigInt(ESTIMATE_LIMITS.maxQuantity) * SCALE_FACTOR)
    throw new EstimateInputError(
      "A measured quantity must be under one billion.",
    );
  return formatScaled(scaled);
}

function extendedBig(quantity: bigint, unitPriceCents: number): bigint {
  return (quantity * BigInt(unitPriceCents) + HALF) / SCALE_FACTOR;
}

/**
 * Extended amount in cents: quantity x unit price, rounded half-up once. For example
 * 2.5 x 333 = 832.5 cents becomes 833, and 0.0001 x 4999 = 0.4999 cents becomes 0.
 */
export function estimateExtendedCents(
  quantity: string,
  unitPriceCents: number,
): number {
  if (
    !Number.isSafeInteger(unitPriceCents) ||
    unitPriceCents < 0 ||
    unitPriceCents > ESTIMATE_LIMITS.maxCents
  )
    throw new EstimateInputError(
      "Unit price must be non-negative integer cents.",
    );
  const extended = extendedBig(parseEstimateQuantity(quantity), unitPriceCents);
  if (extended > BigInt(ESTIMATE_LIMITS.maxCents))
    throw new EstimateInputError(
      "The extended amount exceeds the supported maximum.",
    );
  return Number(extended);
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export type EstimateLineKind = "direct" | "allowance" | "tax";
export type EstimateQuantityBasis =
  "geometry-derived" | "construction-assumption";

/** Pins the exact saved design revision (and unpriced quantity snapshot) an estimate prices. */
export interface EstimateQuantitySourcePin {
  readonly designRevisionId: string;
  /** The design's revision number, as Proposal Studio names the revision. */
  readonly designRevision: number;
  /** Id of the immutable unpriced Designer estimate snapshot the facts came from. */
  readonly sourceEstimateId: string;
  readonly quantityModelVersion: string;
  readonly quantityPayloadSha256: string;
}

/** One Designer quantity: code, value, unit, source revision and calculation provenance. */
export interface EstimateQuantityFact {
  readonly code: string;
  /** Exact decimal string, see estimateQuantityFromNumber. */
  readonly value: string;
  readonly unit: string;
  /** Must equal the pin's designRevisionId, or the line is stale. */
  readonly sourceRevisionId: string;
  readonly calcId: string;
  /** SHA-256 of the engine calculation-ledger entry this value came from. */
  readonly calcDigest: string;
  readonly formula: string;
  readonly basis: EstimateQuantityBasis;
}

export interface EstimatePriceBasis {
  /** What the price rests on: quote number, vendor, rate sheet, written decision. */
  readonly reference: string;
  /** Who recorded it. */
  readonly recordedBy: string;
  /** When (ISO date or UTC timestamp). */
  readonly recordedOn: string;
  /** Last day the price holds, when the source has an expiry. */
  readonly validThrough?: string;
}

export type EstimatePrice =
  | {
      readonly kind: "unit";
      readonly unitPriceCents: number;
      /** Must equal the quantity's unit. */
      readonly unit: string;
      readonly basis: EstimatePriceBasis;
    }
  | {
      readonly kind: "lump-sum";
      readonly amountCents: number;
      readonly basis: EstimatePriceBasis;
    }
  | {
      readonly kind: "not-applicable";
      readonly reason: string;
      readonly decidedBy: string;
      readonly decidedOn: string;
    };

export type EstimateLineQuantity =
  | { readonly source: "design"; readonly fact: EstimateQuantityFact }
  | {
      readonly source: "manual";
      readonly value: string;
      readonly unit: string;
      /** How the quantity was measured or calculated, by whom. */
      readonly provenance: string;
    };

export interface EstimateLine {
  readonly id: string;
  /** One scope item per line; Proposal Studio rejects duplicate scopes. */
  readonly scopeId: string;
  readonly description: string;
  readonly kind: EstimateLineKind;
  /** Required for allowances: what the customer sees and what the allowance assumes. */
  readonly allowance?: {
    readonly customerLabel: string;
    readonly qualification: string;
  };
  readonly quantity: EstimateLineQuantity | null;
  /** Null until priced; an unpriced line is a blocker. */
  readonly price: EstimatePrice | null;
}

export type EstimateFeeTerms =
  | {
      /** Markup on cost: fee = fee base x rate. Not a margin. */
      readonly kind: "percentage";
      readonly rateBps: number;
      readonly basisKinds: readonly ("direct" | "allowance")[];
      readonly reference: string;
    }
  | {
      readonly kind: "fixed";
      readonly amountCents: number;
      readonly reference: string;
    };

export interface EstimateContent {
  readonly schemaVersion: typeof ESTIMATE_SCHEMA_VERSION;
  readonly estimateId: string;
  /** 1 for the first revision; every change after approval is a new revision. */
  readonly revision: number;
  readonly opportunityId: string;
  readonly currency: typeof ESTIMATE_CURRENCY;
  readonly preparedBy: string;
  /** Null for estimates with no Designer lines. */
  readonly quantitySource: EstimateQuantitySourcePin | null;
  readonly lines: readonly EstimateLine[];
  /** Null until the contractual fee terms are entered; missing fee terms block approval. */
  readonly fee: EstimateFeeTerms | null;
  readonly disclosure: "total-only" | "summary";
  readonly supersedes: {
    readonly revision: number;
    readonly digest: string;
  } | null;
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export type EstimateBlockerCode =
  | "estimate-empty"
  | "estimate-too-large"
  | "estimate-identity-invalid"
  | "currency-unsupported"
  | "line-id-invalid"
  | "line-duplicate-id"
  | "line-duplicate-scope"
  | "line-description-missing"
  | "allowance-label-missing"
  | "quantity-invalid"
  | "quantity-zero"
  | "quantity-unit-missing"
  | "quantity-provenance-missing"
  | "quantity-source-unpinned"
  | "quantity-source-stale"
  | "design-revision-stale"
  | "design-currency-unchecked"
  | "price-missing"
  | "price-invalid"
  | "price-basis-missing"
  | "price-basis-expired"
  | "price-basis-dated-in-future"
  | "price-zero-needs-decision"
  | "price-unit-mismatch"
  | "price-needs-quantity"
  | "design-line-needs-unit-price"
  | "not-applicable-reason-missing"
  | "line-amount-overflow"
  | "line-amount-rounds-to-zero"
  | "fee-missing"
  | "fee-invalid"
  | "fee-basis-invalid"
  | "fee-reference-missing"
  | "total-overflow"
  | "total-zero";

export interface EstimateEvaluationContext {
  /** UTC timestamp (or date) the evaluation is made as of. Used for price expiry. */
  readonly asOf: string;
  /**
   * The design's current revision id, looked up by the caller. Omit it and an estimate
   * with Designer quantities cannot be approved: staleness was not checked.
   */
  readonly currentDesignRevisionId?: string | null;
}

export interface EvaluatedLine {
  readonly id: string;
  readonly scopeId: string;
  readonly kind: EstimateLineKind;
  readonly description: string;
  readonly status: "priced" | "not-applicable" | "blocked";
  readonly quantity: string | null;
  readonly unit: string | null;
  readonly unitPriceCents: number | null;
  /** Rounded extended amount; null when blocked. Zero for a not-applicable decision. */
  readonly extendedCents: number | null;
  readonly isAllowance: boolean;
  /** Where the quantity came from, for the trace. */
  readonly quantitySource:
    | {
        readonly kind: "design";
        readonly code: string;
        readonly sourceRevisionId: string;
        readonly calcId: string;
        readonly calcDigest: string;
        readonly basis: EstimateQuantityBasis;
      }
    | { readonly kind: "manual"; readonly provenance: string }
    | null;
}

export interface EstimateTotals {
  readonly currency: typeof ESTIMATE_CURRENCY;
  readonly directCents: number;
  /** Customer-selectable budget lines; always labelled as allowances. */
  readonly allowanceCents: number;
  readonly taxCents: number;
  readonly costSubtotalCents: number;
  readonly feeBaseCents: number;
  readonly feeCents: number;
  readonly totalCents: number;
  readonly feeKind: "percentage" | "fixed";
  /** Markup on cost, bps. Null for a fixed fee. */
  readonly markupBps: number | null;
  /** Gross margin on price implied by that markup, bps. Null for a fixed fee. */
  readonly impliedMarginBps: number | null;
}

export interface EstimateEvaluation {
  readonly lines: readonly EvaluatedLine[];
  readonly blockers: readonly EstimateBlocker[];
  /** Null unless every line resolved to an amount and the fee is valid. */
  readonly totals: EstimateTotals | null;
  /** True only with no blockers. Only an approvable estimate may be approved. */
  readonly approvable: boolean;
  readonly notices: readonly string[];
}

const text = (
  value: unknown,
  max: number = ESTIMATE_LIMITS.text,
): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const identity = (value: unknown): value is string =>
  text(value, ESTIMATE_LIMITS.id);
const sha256Hex = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const validDate = (value: unknown): value is string =>
  typeof value === "string" && isProposalDate(value);

function instant(value: string): number {
  return Date.parse(value);
}

function basisIssue(
  basis: EstimatePriceBasis | undefined,
  asOf: number | null,
): { code: EstimateBlockerCode; message: string } | null {
  if (
    !isObject(basis) ||
    !text(basis.reference) ||
    !identity(basis.recordedBy) ||
    !validDate(basis.recordedOn) ||
    (basis.validThrough !== undefined && !validDate(basis.validThrough))
  )
    return {
      code: "price-basis-missing",
      message:
        "Record the price basis: what it rests on, who recorded it and when (valid ISO dates).",
    };
  if (asOf !== null && instant(basis.recordedOn) > asOf)
    return {
      code: "price-basis-dated-in-future",
      message: "The price basis is dated after this evaluation.",
    };
  if (
    asOf !== null &&
    basis.validThrough !== undefined &&
    proposalExpiryTime(basis.validThrough) < asOf
  )
    return {
      code: "price-basis-expired",
      message: "The price basis has expired; confirm a current price.",
    };
  return null;
}

/**
 * Evaluate an estimate: resolve every line to an exact cent amount, collect every
 * blocker, and compute totals only when they are meaningful. Never throws for bad
 * line data; a line that cannot be priced is a blocker, never a zero.
 */
export function evaluateEstimate(
  content: EstimateContent,
  context: EstimateEvaluationContext,
): EstimateEvaluation {
  const blockers: EstimateBlocker[] = [];
  const add = (code: EstimateBlockerCode, message: string, lineId?: string) =>
    blockers.push(
      lineId === undefined ? { code, message } : { code, message, lineId },
    );
  const asOf = validDate(context.asOf) ? instant(context.asOf) : null;
  if (asOf === null)
    throw new EstimateInputError(
      "Evaluate an estimate as of an ISO date or UTC timestamp.",
    );

  if (
    !identity(content.estimateId) ||
    !identity(content.opportunityId) ||
    !identity(content.preparedBy) ||
    !Number.isSafeInteger(content.revision) ||
    content.revision < 1
  )
    add(
      "estimate-identity-invalid",
      "An estimate needs its identity, opportunity, preparer and a positive revision number.",
    );
  if (content.currency !== ESTIMATE_CURRENCY)
    add("currency-unsupported", "Estimates are priced in USD.");
  if (!Array.isArray(content.lines) || content.lines.length === 0)
    add("estimate-empty", "Add at least one scope line.");
  else if (content.lines.length > ESTIMATE_LIMITS.lines)
    add("estimate-too-large", `Use at most ${ESTIMATE_LIMITS.lines} lines.`);

  const pin = content.quantitySource;
  const lines = Array.isArray(content.lines)
    ? content.lines.slice(0, ESTIMATE_LIMITS.lines)
    : [];
  const hasDesignLine = lines.some(
    (line) => line?.quantity?.source === "design",
  );
  if (pin !== null && pin !== undefined) {
    if (
      !isObject(pin) ||
      !identity(pin.designRevisionId) ||
      !Number.isSafeInteger(pin.designRevision) ||
      pin.designRevision < 1 ||
      !identity(pin.sourceEstimateId) ||
      !identity(pin.quantityModelVersion) ||
      !sha256Hex(pin.quantityPayloadSha256)
    )
      add(
        "quantity-source-unpinned",
        "The design quantity source is not pinned to an exact revision and quantity snapshot.",
      );
    else if (hasDesignLine) {
      if (context.currentDesignRevisionId === undefined)
        add(
          "design-currency-unchecked",
          "The current design revision was not checked; confirm the estimate is not stale.",
        );
      else if (context.currentDesignRevisionId !== pin.designRevisionId)
        add(
          "design-revision-stale",
          "A newer design revision exists. Create a new estimate revision from it.",
        );
    }
  }

  const evaluated: EvaluatedLine[] = [];
  const ids = new Set<string>();
  const scopes = new Set<string>();
  let resolvable = true;
  const sums = { direct: BigInt(0), allowance: BigInt(0), tax: BigInt(0) };
  let overflow = false;

  for (const line of lines) {
    const before = blockers.length;
    const lineId = identity(line?.id)
      ? line.id
      : `line-${evaluated.length + 1}`;
    const fail = (code: EstimateBlockerCode, message: string) =>
      add(code, message, lineId);
    if (!identity(line?.id))
      fail("line-id-invalid", "Every line needs an identity.");
    else if (ids.has(line.id))
      fail("line-duplicate-id", "Line identities must be unique.");
    else ids.add(line.id);
    if (!identity(line?.scopeId))
      fail("line-id-invalid", "Every line needs a scope identity.");
    else if (scopes.has(line.scopeId))
      fail(
        "line-duplicate-scope",
        "A scope item can be priced on only one line; a duplicate would double-count it.",
      );
    else scopes.add(line.scopeId);
    if (!text(line?.description))
      fail("line-description-missing", "Describe the scope this line prices.");
    const kind: EstimateLineKind =
      line?.kind === "allowance" || line?.kind === "tax" ? line.kind : "direct";
    if (
      line?.kind !== "direct" &&
      line?.kind !== "allowance" &&
      line?.kind !== "tax"
    )
      fail(
        "line-id-invalid",
        "A line is a direct cost, an allowance or a tax.",
      );
    if (
      kind === "allowance" &&
      (!isObject(line.allowance) ||
        !text(line.allowance.customerLabel) ||
        !text(line.allowance.qualification))
    )
      fail(
        "allowance-label-missing",
        "An allowance needs the label the customer sees and what the allowance assumes.",
      );

    // Quantity.
    let quantity: bigint | null = null;
    let quantityText: string | null = null;
    let unit: string | null = null;
    let quantitySource: EvaluatedLine["quantitySource"] = null;
    const q = line?.quantity ?? null;
    const price = line?.price ?? null;
    const notApplicable = price?.kind === "not-applicable";
    if (q !== null) {
      if (q.source === "design") {
        const fact = q.fact;
        if (
          !isObject(fact) ||
          !identity(fact.code) ||
          !identity(fact.calcId) ||
          !sha256Hex(fact.calcDigest) ||
          !text(fact.formula) ||
          !identity(fact.sourceRevisionId) ||
          (fact.basis !== "geometry-derived" &&
            fact.basis !== "construction-assumption")
        )
          fail(
            "quantity-provenance-missing",
            "A Designer quantity needs its code, calculation id and digest, formula, source revision and basis.",
          );
        else {
          quantitySource = {
            kind: "design",
            code: fact.code,
            sourceRevisionId: fact.sourceRevisionId,
            calcId: fact.calcId,
            calcDigest: fact.calcDigest,
            basis: fact.basis,
          };
          if (!pin)
            fail(
              "quantity-source-unpinned",
              "Designer quantities require the estimate to pin a design revision.",
            );
          else if (fact.sourceRevisionId !== pin.designRevisionId)
            fail(
              "quantity-source-stale",
              "This quantity comes from a different design revision than the one the estimate pins.",
            );
        }
        if (isObject(fact)) {
          unit = text(fact.unit, 40) ? fact.unit : null;
          quantityText = typeof fact.value === "string" ? fact.value : null;
        }
      } else if (q.source === "manual") {
        unit = text(q.unit, 40) ? q.unit : null;
        quantityText = typeof q.value === "string" ? q.value : null;
        if (!text(q.provenance))
          fail(
            "quantity-provenance-missing",
            "A manual quantity needs a note on how and by whom it was measured.",
          );
        else quantitySource = { kind: "manual", provenance: q.provenance };
      } else fail("quantity-provenance-missing", "Name the quantity's source.");
      if (!notApplicable) {
        if (unit === null)
          fail(
            "quantity-unit-missing",
            "Every quantity needs an explicit unit.",
          );
        try {
          quantity = parseEstimateQuantity(quantityText ?? "");
          if (quantity === BigInt(0))
            fail(
              "quantity-zero",
              "A zero quantity prices nothing; record a not-applicable decision instead.",
            );
        } catch {
          fail(
            "quantity-invalid",
            "A quantity must be a positive decimal with at most four decimals.",
          );
        }
      }
    }

    // Price and amount.
    let extended: bigint | null = null;
    let unitPriceCents: number | null = null;
    if (price === null || typeof price !== "object") {
      fail(
        "price-missing",
        "Enter an approved price with its basis, or record a not-applicable decision.",
      );
    } else if (price.kind === "not-applicable") {
      if (
        !text(price.reason) ||
        !identity(price.decidedBy) ||
        !validDate(price.decidedOn)
      )
        fail(
          "not-applicable-reason-missing",
          "A not-applicable decision needs a reason, who decided and when.",
        );
      else if (
        resolveApprovedPrice({
          amountCents: 0,
          basis: price.reason,
          notApplicable: true,
        }) !== 0
      )
        fail("price-invalid", "A not-applicable line has no price.");
      else extended = BigInt(0);
    } else if (price.kind === "unit" || price.kind === "lump-sum") {
      const amount =
        price.kind === "unit" ? price.unitPriceCents : price.amountCents;
      const issue = basisIssue(price.basis, asOf);
      if (
        !Number.isSafeInteger(amount) ||
        amount < 0 ||
        amount > ESTIMATE_LIMITS.maxCents
      )
        fail(
          "price-invalid",
          "A price is non-negative integer cents within the supported maximum.",
        );
      else if (issue) fail(issue.code, issue.message);
      else if (
        resolveApprovedPrice({
          amountCents: amount,
          basis: price.basis.reference,
          notApplicable: false,
        }) === null
      )
        fail("price-basis-missing", "A price needs a documented basis.");
      else if (amount === 0)
        fail(
          "price-zero-needs-decision",
          "A zero price must be recorded as an explicit not-applicable decision.",
        );
      else if (price.kind === "lump-sum") {
        if (q?.source === "design")
          fail(
            "design-line-needs-unit-price",
            "A line priced from a Designer quantity needs a unit price so the quantity is traceable.",
          );
        else extended = BigInt(amount);
      } else {
        unitPriceCents = amount;
        if (q === null)
          fail(
            "price-needs-quantity",
            "A unit price needs a quantity and unit.",
          );
        else if (unit !== null && price.unit !== unit)
          fail(
            "price-unit-mismatch",
            `The price is per ${String(price.unit)} but the quantity is in ${unit}.`,
          );
        else if (quantity !== null && quantity > BigInt(0))
          extended = extendedBig(quantity, amount);
      }
      if (extended !== null && extended > BigInt(ESTIMATE_LIMITS.maxCents)) {
        fail(
          "line-amount-overflow",
          "The extended amount exceeds the supported maximum.",
        );
        extended = null;
      } else if (extended === BigInt(0)) {
        fail(
          "line-amount-rounds-to-zero",
          "The extended amount rounds to zero cents; check the quantity and price.",
        );
        extended = null;
      }
    } else fail("price-missing", "Enter an approved price with its basis.");

    const lineBlocked = blockers.length > before;
    if (extended === null) resolvable = false;
    else if (kind === "direct") sums.direct += extended;
    else if (kind === "allowance") sums.allowance += extended;
    else sums.tax += extended;
    evaluated.push({
      id: lineId,
      scopeId: identity(line?.scopeId) ? line.scopeId : "",
      kind,
      description: text(line?.description) ? line.description : "",
      status: lineBlocked
        ? "blocked"
        : notApplicable
          ? "not-applicable"
          : "priced",
      quantity: quantity !== null ? formatScaled(quantity) : null,
      unit,
      unitPriceCents,
      extendedCents: extended === null ? null : Number(extended),
      isAllowance: kind === "allowance",
      quantitySource,
    });
  }

  // Fee.
  const fee = content.fee ?? null;
  let feeCents: number | null = null;
  let feeBaseCents = BigInt(0);
  let markupBps: number | null = null;
  let impliedMarginBps: number | null = null;
  if (fee === null) {
    add("fee-missing", "Enter the contractual fee terms; none are assumed.");
  } else if (!isObject(fee) || !text(fee.reference)) {
    add("fee-reference-missing", "Record where the fee terms come from.");
  } else if (fee.kind === "percentage") {
    const kinds = Array.isArray(fee.basisKinds) ? fee.basisKinds : [];
    if (
      !Number.isSafeInteger(fee.rateBps) ||
      fee.rateBps < 0 ||
      fee.rateBps > MAX_FEE_RATE_BPS
    )
      add(
        "fee-invalid",
        `The fee rate is integer basis points from 0 through ${MAX_FEE_RATE_BPS}.`,
      );
    else if (
      kinds.length === 0 ||
      new Set(kinds).size !== kinds.length ||
      kinds.some((kind) => kind !== "direct" && kind !== "allowance")
    )
      add(
        "fee-basis-invalid",
        "Choose which cost kinds the fee applies to (direct, allowance), each once.",
      );
    else {
      feeBaseCents =
        (kinds.includes("direct") ? sums.direct : BigInt(0)) +
        (kinds.includes("allowance") ? sums.allowance : BigInt(0));
      if (feeBaseCents > BigInt(ESTIMATE_LIMITS.maxCents)) overflow = true;
      else if (resolvable) {
        feeCents = feeOnCostCents(Number(feeBaseCents), fee.rateBps);
        markupBps = fee.rateBps;
        impliedMarginBps = marginBpsFromMarkupBps(fee.rateBps);
      }
    }
  } else if (fee.kind === "fixed") {
    if (
      !Number.isSafeInteger(fee.amountCents) ||
      fee.amountCents < 0 ||
      fee.amountCents > ESTIMATE_LIMITS.maxCents
    )
      add(
        "fee-invalid",
        "A fixed fee is non-negative integer cents within the supported maximum.",
      );
    else feeCents = fee.amountCents;
  } else
    add(
      "fee-invalid",
      "The fee is a percentage markup on cost or a fixed amount.",
    );

  let totals: EstimateTotals | null = null;
  if (resolvable && feeCents !== null && fee !== null) {
    const costSubtotal = sums.direct + sums.allowance + sums.tax;
    const total = costSubtotal + BigInt(feeCents);
    if (
      overflow ||
      costSubtotal > BigInt(ESTIMATE_LIMITS.maxCents) ||
      total > BigInt(ESTIMATE_LIMITS.maxCents)
    )
      add(
        "total-overflow",
        "The estimate total exceeds the supported maximum.",
      );
    else {
      if (total === BigInt(0))
        add(
          "total-zero",
          "The customer total is zero; price at least one line.",
        );
      totals = {
        currency: ESTIMATE_CURRENCY,
        directCents: Number(sums.direct),
        allowanceCents: Number(sums.allowance),
        taxCents: Number(sums.tax),
        costSubtotalCents: Number(costSubtotal),
        feeBaseCents: Number(feeBaseCents),
        feeCents,
        totalCents: Number(total),
        feeKind: fee.kind,
        markupBps,
        impliedMarginBps,
      };
    }
  } else if (overflow)
    add("total-overflow", "The estimate total exceeds the supported maximum.");

  const notices: string[] = [];
  if (evaluated.some((line) => line.quantitySource?.kind === "design"))
    notices.push(ESTIMATE_QUANTITY_NOTICE);
  for (const line of evaluated)
    if (
      line.quantitySource?.kind === "design" &&
      line.quantitySource.basis === "construction-assumption"
    )
      notices.push(
        `${line.description || line.id}: quantity ${line.quantitySource.code} depends on construction, waste or ordering assumptions in its calculation; review them before relying on the price.`,
      );
  if (evaluated.some((line) => line.isAllowance))
    notices.push(
      "Allowances are customer-selectable budget amounts, not fixed prices; the final cost may be higher or lower.",
    );

  return Object.freeze({
    lines: evaluated,
    blockers,
    totals,
    approvable: blockers.length === 0,
    notices,
  });
}

// ---------------------------------------------------------------------------
// Canonical content, digest, workflow
// ---------------------------------------------------------------------------

function assertNoFloats(value: unknown, depth = 0): void {
  if (depth > 20)
    throw new EstimateInputError("Estimate content is too deeply nested.");
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new EstimateInputError(
        "Estimates contain integers only: cents, basis points and revision numbers.",
      );
  } else if (Array.isArray(value))
    value.forEach((item) => assertNoFloats(item, depth + 1));
  else if (value && typeof value === "object")
    Object.values(value).forEach((item) => assertNoFloats(item, depth + 1));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Key-order-independent equality for plain JSON (jsonb round trips reorder keys). */
function sameJson(a: unknown, b: unknown): boolean {
  try {
    return canonicalProposalJson(a) === canonicalProposalJson(b);
  } catch {
    return false;
  }
}

/** Detached, normalized copy: quantities in canonical form, undefined removed, no floats. */
export function normalizeEstimateContent(
  content: EstimateContent,
): EstimateContent {
  const copy = JSON.parse(JSON.stringify(content)) as {
    lines?: {
      quantity?: {
        source?: string;
        value?: string;
        fact?: { value?: string };
      } | null;
    }[];
  };
  for (const line of copy.lines ?? []) {
    const quantity = line?.quantity;
    if (!quantity) continue;
    const holder = quantity.source === "design" ? quantity.fact : quantity;
    if (
      holder &&
      typeof holder.value === "string" &&
      QUANTITY_PATTERN.test(holder.value)
    )
      holder.value = normalizeEstimateQuantity(holder.value);
  }
  assertNoFloats(copy);
  return copy as unknown as EstimateContent;
}

function canonicalEstimateJson(content: EstimateContent): string {
  const normalized = normalizeEstimateContent(content);
  try {
    return canonicalProposalJson(normalized);
  } catch {
    throw new EstimateInputError(
      "Estimate content must be plain, finite JSON data.",
    );
  }
}

async function sha256(value: string): Promise<string> {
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
    new platform.TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** SHA-256 over the canonical (sorted-key, normalized) content. Same content, same digest. */
export async function estimateDigest(
  content: EstimateContent,
): Promise<string> {
  return sha256(canonicalEstimateJson(content));
}

/** Digest of one engine calculation-ledger entry, for a quantity fact's provenance. */
export async function calcLedgerEntryDigest(entry: unknown): Promise<string> {
  try {
    return await sha256(canonicalProposalJson(entry));
  } catch {
    throw new EstimateInputError(
      "A calculation-ledger entry must be plain, finite JSON data.",
    );
  }
}

export interface DesignerQuantityInput {
  readonly code: string;
  /** The engine's number; converted once to an exact decimal. */
  readonly value: number;
  readonly unit: string;
  readonly calcId: string;
}

/**
 * Build a quantity fact from one engine quantity and its calculation-ledger entry. The
 * caller supplies the saved design revision id the takeoff was computed from; the fact
 * is stale the moment the estimate pins a different one.
 */
export async function estimateQuantityFact(input: {
  readonly quantity: DesignerQuantityInput;
  readonly ledgerEntry: { readonly id: string; readonly formula: string };
  readonly sourceRevisionId: string;
  readonly basis: EstimateQuantityBasis;
}): Promise<EstimateQuantityFact> {
  const { quantity, ledgerEntry } = input;
  if (ledgerEntry.id !== quantity.calcId)
    throw new EstimateInputError(
      "The calculation entry does not match the quantity's calculation id.",
    );
  return {
    code: quantity.code,
    value: estimateQuantityFromNumber(quantity.value),
    unit: quantity.unit,
    sourceRevisionId: input.sourceRevisionId,
    calcId: quantity.calcId,
    calcDigest: await calcLedgerEntryDigest(ledgerEntry),
    formula: ledgerEntry.formula,
    basis: input.basis,
  };
}

/**
 * Re-point design lines at a newer quantity snapshot. Each Designer line takes the new
 * fact with the same code, keeping its price and basis. A code the new snapshot no
 * longer produces keeps its old fact, so the line stays stale and blocks approval. The
 * caller sets the new revision number and supersedes link (see reviseEstimate).
 */
export function repinEstimateQuantities(
  content: EstimateContent,
  pin: EstimateQuantitySourcePin,
  facts: readonly EstimateQuantityFact[],
): EstimateContent {
  const byCode = new Map(facts.map((fact) => [fact.code, fact]));
  return {
    ...content,
    quantitySource: pin,
    lines: content.lines.map((line) => {
      if (line.quantity?.source !== "design") return line;
      const next = byCode.get(line.quantity.fact.code);
      return next
        ? { ...line, quantity: { source: "design" as const, fact: next } }
        : line;
    }),
  };
}

export interface EstimateDraft {
  readonly status: "draft";
  readonly content: EstimateContent;
}

export interface EstimateApproval {
  readonly approvedBy: string;
  readonly role: "admin" | "manager";
  readonly approvedAt: string;
  readonly preparedBy: string;
  /** Recorded, not forbidden: the approver also prepared this estimate. */
  readonly selfApproved: boolean;
  /** The approver attests they reviewed the calculated quantities against the design. */
  readonly quantitiesReviewed: boolean;
  /** The digest the approval pins. */
  readonly digest: string;
}

export interface ApprovedEstimate {
  readonly status: "approved";
  readonly content: EstimateContent;
  readonly digest: string;
  readonly totals: EstimateTotals;
  readonly approval: EstimateApproval;
}

export function newEstimateDraft(content: EstimateContent): EstimateDraft {
  assertNoFloats(content);
  return { status: "draft", content: normalizeEstimateContent(content) };
}

/**
 * Replace a draft's content. Identity, revision and lineage cannot be changed through an
 * edit: those only move through reviseEstimate.
 */
export function updateEstimateDraft(
  draft: EstimateDraft,
  next: EstimateContent,
): EstimateDraft {
  if (draft.status !== "draft")
    throw new EstimateInputError("Only a draft estimate can be edited.");
  if (
    next.estimateId !== draft.content.estimateId ||
    next.revision !== draft.content.revision ||
    !sameJson(next.supersedes, draft.content.supersedes)
  )
    throw new EstimateInputError(
      "Identity, revision and lineage change only by creating a new estimate revision.",
    );
  return newEstimateDraft(next);
}

export interface EstimateApprovalRequest {
  readonly approvedBy: string;
  readonly role: "admin" | "manager" | "member";
  /** UTC timestamp of the approval; also the evaluation instant. */
  readonly approvedAt: string;
  readonly quantitiesReviewed: boolean;
  /** The last person who edited the draft, when different from its author. */
  readonly lastEditedBy?: string;
  /**
   * Explicit, recorded owner exception: a workspace administrator approving their own
   * work. Required for that, and refused for anyone approving someone else's work.
   */
  readonly ownerException?: boolean;
}

/**
 * Approve a draft. Fails unless the estimate has no blockers as of the approval time. The
 * approval pins the content digest; the approved estimate is deeply frozen and any later
 * change must be a new revision (reviseEstimate), never a mutation.
 */
export async function approveEstimate(
  draft: EstimateDraft,
  request: EstimateApprovalRequest,
  context: { readonly currentDesignRevisionId?: string | null },
): Promise<ApprovedEstimate> {
  if (draft.status !== "draft")
    throw new EstimateInputError("Only a draft estimate can be approved.");
  if (request.role !== "admin" && request.role !== "manager")
    throw new EstimateInputError(
      "A manager or administrator must approve an estimate.",
    );
  if (
    !identity(request.approvedBy) ||
    typeof request.approvedAt !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(
      request.approvedAt,
    ) ||
    !isProposalDate(request.approvedAt) ||
    typeof request.quantitiesReviewed !== "boolean"
  )
    throw new EstimateInputError(
      "Approval needs the approver, a UTC timestamp and an explicit quantity-review answer.",
    );
  const content = normalizeEstimateContent(draft.content);
  // Separation of duties, as for marketing approvals: nobody approves work they wrote or
  // last edited, except a workspace administrator using the explicit owner exception.
  const ownWork =
    request.approvedBy === content.preparedBy ||
    request.approvedBy === request.lastEditedBy;
  if (request.ownerException === true && !ownWork)
    throw new EstimateInputError(
      "The owner exception applies only to approving your own estimate.",
    );
  if (ownWork && !(request.role === "admin" && request.ownerException === true))
    throw new EstimateInputError(
      "An estimate cannot be approved by the person who prepared it; ask another manager or administrator. A workspace administrator may use the owner exception.",
    );
  const evaluation = evaluateEstimate(content, {
    asOf: request.approvedAt,
    currentDesignRevisionId: context.currentDesignRevisionId,
  });
  if (!evaluation.approvable || evaluation.totals === null)
    throw new EstimateBlockedError(evaluation.blockers);
  const digest = await estimateDigest(content);
  return deepFreeze({
    status: "approved" as const,
    content,
    digest,
    totals: evaluation.totals,
    approval: {
      approvedBy: request.approvedBy,
      role: request.role,
      approvedAt: request.approvedAt,
      preparedBy: content.preparedBy,
      selfApproved: ownWork,
      quantitiesReviewed: request.quantitiesReviewed,
      digest,
    },
  });
}

/** A new draft revision from an approved (or draft) estimate. The original is untouched. */
export async function reviseEstimate(
  source: ApprovedEstimate,
  preparedBy: string,
): Promise<EstimateDraft> {
  if (source.status !== "approved")
    throw new EstimateInputError(
      "Revise an approved estimate to create the next revision.",
    );
  if (!identity(preparedBy))
    throw new EstimateInputError("Name who is preparing the new revision.");
  if ((await estimateDigest(source.content)) !== source.digest)
    throw new EstimateInputError(
      "The approved estimate no longer matches its digest.",
    );
  const content = normalizeEstimateContent(source.content);
  return {
    status: "draft",
    content: {
      ...content,
      revision: content.revision + 1,
      preparedBy,
      supersedes: { revision: content.revision, digest: source.digest },
    },
  };
}

export interface EstimateIntegrity {
  readonly ok: boolean;
  readonly reasons: readonly string[];
}

/** Recompute the digest and totals and compare them with what approval pinned. */
export async function verifyApprovedEstimate(
  approved: ApprovedEstimate,
): Promise<EstimateIntegrity> {
  const reasons: string[] = [];
  if (approved.status !== "approved")
    reasons.push("The estimate is not approved.");
  try {
    const digest = await estimateDigest(approved.content);
    if (digest !== approved.digest || digest !== approved.approval?.digest)
      reasons.push(
        "The estimate content does not match the digest that was approved.",
      );
    const evaluation = evaluateEstimate(approved.content, {
      asOf: approved.approval?.approvedAt ?? "",
      currentDesignRevisionId:
        approved.content.quantitySource?.designRevisionId,
    });
    if (
      evaluation.totals === null ||
      !sameJson(evaluation.totals, approved.totals)
    )
      reasons.push("The recorded totals do not match the approved lines.");
  } catch {
    reasons.push("The approved estimate cannot be verified.");
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * The only gate for using an estimate in a proposal: it must be approved, untampered,
 * not stale against the current design revision and not past any price expiry as of now.
 * Throws EstimateInputError or EstimateBlockedError; returns the evaluation otherwise.
 */
export async function assertEstimateIssuable(
  approved: ApprovedEstimate,
  context: EstimateEvaluationContext,
): Promise<EstimateEvaluation> {
  const integrity = await verifyApprovedEstimate(approved);
  if (!integrity.ok) throw new EstimateInputError(integrity.reasons.join(" "));
  const evaluation = evaluateEstimate(approved.content, context);
  if (!evaluation.approvable || evaluation.totals === null)
    throw new EstimateBlockedError(evaluation.blockers);
  return evaluation;
}

// ---------------------------------------------------------------------------
// Proposal Studio mapping
// ---------------------------------------------------------------------------

export interface EstimateProposalSources {
  /** For ProposalSnapshot.financial.value. */
  readonly financial: ProposalFinancialInput;
  /** For ProposalSnapshot.scope.allowances, one per allowance cost line. */
  readonly allowances: readonly ProposalAllowance[];
  /** Not-applicable decisions, for ProposalSnapshot.scope.exclusions. */
  readonly exclusions: readonly string[];
  /** For ProposalSnapshot.pricing.value. */
  readonly pricing: {
    readonly revision: string;
    readonly records: readonly {
      readonly id: string;
      readonly amount: Money;
      readonly source: ProposalSourceReference;
    }[];
  };
  /**
   * For ProposalSnapshot.takeoff.value: null when the estimate has no Designer lines.
   * Quantities are marked validated only if the approver attested a quantity review.
   */
  readonly takeoff: {
    readonly revision: string;
    readonly quantities: readonly {
      readonly code: string;
      readonly quantity: number;
      readonly unit: string;
      readonly formula: string;
      readonly sourceRevision: string;
      readonly validationStatus: "validated" | "unvalidated";
    }[];
  } | null;
  readonly notices: readonly string[];
}

/**
 * Map an approved, issuable estimate onto the shapes Proposal Studio already consumes.
 * Pure mapping: it adds no evidence the estimate does not hold. The estimate total equals
 * calculateProposalFinancials(...).estimatedCustomerTotal for the returned financial input.
 */
export async function proposalSourcesFromEstimate(
  approved: ApprovedEstimate,
  context: EstimateEvaluationContext,
): Promise<EstimateProposalSources> {
  const evaluation = await assertEstimateIssuable(approved, context);
  const { content } = approved;
  const byId = new Map(content.lines.map((line) => [line.id, line]));
  const costLines: ProposalCostLine[] = [];
  const allowances: ProposalAllowance[] = [];
  const exclusions: string[] = [];
  const records: EstimateProposalSources["pricing"]["records"][number][] = [];
  const revision = String(content.revision);
  for (const evaluated of evaluation.lines) {
    const line = byId.get(evaluated.id)!;
    const price = line.price!;
    if (price.kind === "not-applicable") {
      exclusions.push(`${line.description}: not applicable (${price.reason}).`);
      continue;
    }
    const source: ProposalSourceReference = {
      module: "apex-estimate",
      recordId: content.estimateId,
      revision,
      provenance: `${price.basis.reference} (recorded by ${price.basis.recordedBy} on ${price.basis.recordedOn})`,
      effectiveFrom: price.basis.recordedOn,
      ...(price.basis.validThrough
        ? { effectiveTo: price.basis.validThrough }
        : {}),
    };
    const amount: Money = {
      currency: content.currency,
      amountMinor: evaluated.extendedCents!,
    };
    costLines.push({
      id: line.id,
      scopeId: line.scopeId,
      description:
        line.kind === "allowance"
          ? `Allowance: ${line.allowance!.customerLabel}`
          : line.description,
      kind: line.kind,
      amount,
      reimbursable: true,
      source,
    });
    records.push({ id: line.id, amount, source });
    if (line.kind === "allowance")
      allowances.push({
        id: line.id,
        description: line.allowance!.customerLabel,
        financialLineId: line.id,
        qualification: line.allowance!.qualification,
      });
  }
  const fee = content.fee!;
  const financial: ProposalFinancialInput = {
    currency: content.currency,
    lines: costLines,
    terms: {
      id: `${content.estimateId}:fee`,
      revision,
      sourceReference: fee.reference,
      fee:
        fee.kind === "percentage"
          ? {
              kind: "percentage",
              basisCategories: [...fee.basisKinds],
              rateBps: fee.rateBps,
            }
          : {
              kind: "fixed",
              amount: {
                currency: content.currency,
                amountMinor: fee.amountCents,
              },
            },
      disclosure: content.disclosure,
    },
    committed: null,
    actual: null,
    forecast: null,
  };
  const pin = content.quantitySource;
  const designLines = content.lines.filter(
    (line) => line.quantity?.source === "design",
  );
  const seen = new Set<string>();
  const quantities: NonNullable<
    EstimateProposalSources["takeoff"]
  >["quantities"][number][] = [];
  for (const line of designLines) {
    const fact = (line.quantity as { fact: EstimateQuantityFact }).fact;
    if (seen.has(fact.code)) continue;
    seen.add(fact.code);
    quantities.push({
      code: fact.code,
      quantity: Number(fact.value),
      unit: fact.unit,
      formula: fact.formula,
      sourceRevision: String(pin!.designRevision),
      validationStatus: approved.approval.quantitiesReviewed
        ? "validated"
        : "unvalidated",
    });
  }
  return {
    financial,
    allowances,
    exclusions,
    pricing: { revision, records },
    takeoff: quantities.length
      ? { revision: `${content.estimateId}:${revision}`, quantities }
      : null,
    notices: evaluation.notices,
  };
}
