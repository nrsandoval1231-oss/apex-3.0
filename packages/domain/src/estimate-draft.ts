// Estimate draft: the form-built, saved-as-you-go content behind a proposal.
//
// Pure and dependency-free. Staff type quantities and prices; this module checks
// the shape (lenient, so an incomplete draft can be saved), reports what is still
// missing for a contract-ready proposal (strict), previews the totals, and derives
// the exact proposal inputs that get frozen into an immutable snapshot.
//
// Rules this module never breaks:
//   - Line arithmetic is exact: BigInt over the decimal quantity text, rounded half
//     up to a whole minor unit. No floats touch money.
//   - Amounts are always derived here from quantity x unit price. A client never
//     supplies a line total, a fee amount for a percentage fee, or a grand total.
//   - The single money calculator is calculateProposalFinancials (proposal.ts). The
//     older estimate.ts totals use a different fee base and are not used here.
//   - A source is marked verified only when the matching confirmation is set.
import { MAX_FEE_RATE_BPS } from "./commercial";
import {
  ALLOWANCE_QUALIFICATION_PLACEHOLDER,
  calculateProposalFinancials,
  isProposalDate,
  proposalExpiryTime,
  ProposalInputError,
  validateProposalGeometry,
  type Currency,
  type ProposalCostLine,
  type ProposalDesign,
  type ProposalFinancialBreakdown,
  type ProposalFinancialInput,
  type ProposalMaterial,
  type ProposalScope,
  type ProposalSourceReference,
  type SourceState,
} from "./proposal";

/** A rejected draft shape. The message is safe to show to the person who typed it. */
export class EstimateDraftError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "EstimateDraftError";
  }
}

/** One set of bounds shared by validation, the server body limit and the form. */
export const ESTIMATE_LIMITS = Object.freeze({
  lines: 100,
  lineId: 40,
  lineDescription: 300,
  lineUnit: 40,
  linePriceSource: 300,
  lineQualification: 500,
  decimalText: 32,
  dateText: 32,
  listEntries: 50,
  listEntry: 500,
  materials: 50,
  materialId: 40,
  materialName: 200,
  materialCategory: 100,
  materialManufacturer: 200,
  materialSku: 100,
  materialDescription: 500,
  profileSegments: 64,
  designTitle: 200,
  designDescription: 2000,
  termsId: 100,
  termsRevision: 100,
  termsSource: 1000,
  quantitySource: 1000,
  /**
   * Largest unit price, line total, fixed fee and customer total, in minor units. The
   * contract and job tables hold amounts as 32-bit integers, so nothing larger can be
   * contracted ($21,474,836.47).
   */
  maxMinor: 2147483647,
  /** Largest design dimension and depth, as the proposal domain allows. */
  maxDimension: 10000,
});

export type EstimateLineKind = "direct" | "allowance" | "tax" | "excluded";
export type EstimateFeeBasis = "direct" | "allowance";
/** What an estimator confirms. Each covers specific content (see estimateConfirmationCoverage). */
export const ESTIMATE_CONFIRMATIONS = [
  "measurements",
  "quantities",
  "prices",
  "terms",
  "materials",
] as const;
export type EstimateConfirmationKey = (typeof ESTIMATE_CONFIRMATIONS)[number];
/** Who confirmed what and when; recorded by the server, never taken from a client. */
export type EstimateConfirmationEvidence = Partial<
  Record<EstimateConfirmationKey, { by: string; at: string }>
>;

export interface EstimateDraftLine {
  id: string;
  description: string;
  kind: EstimateLineKind;
  /** Decimal text, at most 4 decimals. Empty while unfinished. */
  quantity: string;
  unit: string;
  /** Integer minor units; null while unfinished. */
  unitPriceMinor: number | null;
  /** Counted in the customer total. Never true for an excluded line. */
  reimbursable: boolean;
  /** Where the price came from (quote, supplier list, estimator rate). */
  priceSource: string;
  /** ISO date the price starts to apply; empty while unfinished. */
  effectiveFrom: string;
  /** ISO date the price stops applying; empty when open ended. */
  effectiveTo: string;
  /** Allowance lines only: what the allowance does and does not cover. */
  qualification: string;
}

export interface EstimateDraftProfileSegment {
  length: string;
  startDepth: string;
  endDepth: string;
}

export interface EstimateDraftMaterial {
  id: string;
  name: string;
  category: string;
  manufacturer: string;
  sku: string;
  description: string;
}

export type EstimateDraftFee =
  | {
      kind: "percentage";
      /** Integer basis points; null while unfinished. */
      rateBps: number | null;
      basisCategories: EstimateFeeBasis[];
    }
  | { kind: "fixed"; amountMinor: number | null };

export interface EstimateDraft {
  schemaVersion: 1;
  currency: Currency;
  design: {
    title: string;
    description: string;
    unit: "ft" | "m";
    length: string;
    width: string;
    profile: EstimateDraftProfileSegment[];
  };
  lines: EstimateDraftLine[];
  fee: EstimateDraftFee;
  terms: {
    id: string;
    revision: string;
    sourceReference: string;
    disclosure: "total-only" | "summary";
  };
  inclusions: string[];
  exclusions: string[];
  materials: EstimateDraftMaterial[];
  /** The estimator states that no product selections apply to this project. */
  materialsNotApplicable: boolean;
  /** Where the quantities came from (plan set, site visit, takeoff sheet). */
  quantitySource: string;
  /** Optional proposal expiration, an ISO date; empty for none. */
  expiresAt: string;
  confirmations: Record<EstimateConfirmationKey, boolean>;
}

export function emptyEstimateDraft(): EstimateDraft {
  return {
    schemaVersion: 1,
    currency: "USD",
    design: {
      title: "",
      description: "",
      unit: "ft",
      length: "",
      width: "",
      profile: [],
    },
    lines: [],
    fee: { kind: "percentage", rateBps: null, basisCategories: [] },
    terms: {
      id: "",
      revision: "",
      sourceReference: "",
      disclosure: "total-only",
    },
    inclusions: [],
    exclusions: [],
    materials: [],
    materialsNotApplicable: false,
    quantitySource: "",
    expiresAt: "",
    confirmations: {
      measurements: false,
      quantities: false,
      prices: false,
      terms: false,
      materials: false,
    },
  };
}

export function emptyEstimateLine(id: string): EstimateDraftLine {
  return {
    id,
    description: "",
    kind: "direct",
    quantity: "",
    unit: "",
    unitPriceMinor: null,
    reimbursable: true,
    priceSource: "",
    effectiveFrom: "",
    effectiveTo: "",
    qualification: "",
  };
}

// ---------------------------------------------------------------------------
// Exact decimal and money text
// ---------------------------------------------------------------------------

const QUANTITY_TEXT = /^(\d{1,9})(?:\.(\d{1,4}))?$/;
const DIMENSION_TEXT = /^(\d{1,5})(?:\.(\d{1,4}))?$/;
const ID_TEXT = /^[A-Za-z0-9_-]+$/;
const SCALE = 4;
const ZERO = BigInt(0);
const TEN_THOUSAND = BigInt(10000);
const HALF = BigInt(5000);

function scaled(pattern: RegExp, text: string): bigint | null {
  const match = pattern.exec(text.trim());
  if (!match) return null;
  return (
    BigInt(match[1] ?? "0") * TEN_THOUSAND +
    BigInt((match[2] ?? "").padEnd(SCALE, "0"))
  );
}

/** Exact quantity (scaled by 10^4), or null when the text is not a quantity. */
function quantityScaled(text: string): bigint | null {
  return scaled(QUANTITY_TEXT, text);
}
function dimensionScaled(text: string): bigint | null {
  return scaled(DIMENSION_TEXT, text);
}

/**
 * Dollar text to integer minor units, exactly (at most two decimals, optional
 * leading $ and thousands commas). Null when the text is not an amount.
 */
export function parseEstimateMoneyText(text: string): number | null {
  if (typeof text !== "string") return null;
  let value = text.trim();
  if (value.startsWith("$")) value = value.slice(1).trim();
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const minor =
    BigInt((match[1] ?? "0").replaceAll(",", "")) * BigInt(100) +
    BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor > BigInt(ESTIMATE_LIMITS.maxMinor)) return null;
  return Number(minor);
}

/** A plain-language reason dollar text is refused (empty text is fine), or null. */
export function describeEstimateMoneyText(text: string): string | null {
  if (!text.trim() || parseEstimateMoneyText(text) !== null) return null;
  const value = text.trim().replace(/^\$\s*/, "");
  return /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(value)
    ? "That amount is too large (the most is $21,474,836.47)."
    : "Enter dollars such as 1250.50 (two decimals at most).";
}

/** Integer minor units to plain dollar text such as "1250.50" (no symbol). */
export function formatEstimateMoneyText(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0)
    throw new EstimateDraftError("Amount must be a non-negative safe integer.");
  const digits = String(amountMinor).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Percent text ("15", "12.5") to integer basis points, or null when invalid. */
export function parseEstimatePercentText(text: string): number | null {
  if (typeof text !== "string") return null;
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bps > MAX_FEE_RATE_BPS ? null : bps;
}

/** Basis points to percent text ("1500" -> "15", "1250" -> "12.5"). */
export function formatEstimatePercentText(rateBps: number): string {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > MAX_FEE_RATE_BPS)
    throw new EstimateDraftError("Rate must be integer basis points.");
  const whole = Math.floor(rateBps / 100);
  const fraction = String(rateBps % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export type EstimateLineAmount =
  | { ok: true; totalMinor: number }
  | { ok: false; field: "quantity" | "unitPriceMinor"; problem: string };

/**
 * quantity x unit price in whole minor units, rounded half up, using BigInt only.
 * A line that cannot be priced says why in plain words.
 */
export function estimateLineAmount(
  line: Pick<EstimateDraftLine, "quantity" | "unitPriceMinor">,
): EstimateLineAmount {
  if (!line.quantity.trim())
    return { ok: false, field: "quantity", problem: "Enter a quantity." };
  const quantity = quantityScaled(line.quantity);
  if (quantity === null)
    return {
      ok: false,
      field: "quantity",
      problem: "Quantity must be a number with at most 4 decimals.",
    };
  if (line.unitPriceMinor === null)
    return {
      ok: false,
      field: "unitPriceMinor",
      problem: "Enter a price per unit.",
    };
  if (
    !Number.isSafeInteger(line.unitPriceMinor) ||
    line.unitPriceMinor < 0 ||
    line.unitPriceMinor > ESTIMATE_LIMITS.maxMinor
  )
    return {
      ok: false,
      field: "unitPriceMinor",
      problem: "Price per unit is too large.",
    };
  const total = (quantity * BigInt(line.unitPriceMinor) + HALF) / TEN_THOUSAND;
  if (total > BigInt(ESTIMATE_LIMITS.maxMinor))
    return {
      ok: false,
      field: "quantity",
      problem: "This line total is too large.",
    };
  return { ok: true, totalMinor: Number(total) };
}

// ---------------------------------------------------------------------------
// Lenient shape validation (an incomplete draft can be saved)
// ---------------------------------------------------------------------------

function record(
  value: unknown,
  label: string,
  keys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new EstimateDraftError(`${label} must be an object.`);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null)
    throw new EstimateDraftError(`${label} must be a plain object.`);
  const found = Object.keys(value);
  for (const key of found)
    if (!keys.includes(key))
      throw new EstimateDraftError(`${label} has an unknown field "${key}".`);
  for (const key of keys)
    if (!found.includes(key))
      throw new EstimateDraftError(`${label} is missing "${key}".`);
  return value as Record<string, unknown>;
}
function str(value: unknown, label: string, max: number): string {
  if (typeof value !== "string")
    throw new EstimateDraftError(`${label} must be text.`);
  if (value.length > max)
    throw new EstimateDraftError(`${label} must be at most ${max} characters.`);
  return value;
}
function bool(value: unknown, label: string): boolean {
  if (typeof value !== "boolean")
    throw new EstimateDraftError(`${label} must be yes or no.`);
  return value;
}
function list(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value))
    throw new EstimateDraftError(`${label} must be a list.`);
  if (value.length > max)
    throw new EstimateDraftError(`${label} can have at most ${max} entries.`);
  return value;
}
function minorOrNull(value: unknown, label: string): number | null {
  if (value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > ESTIMATE_LIMITS.maxMinor
  )
    throw new EstimateDraftError(`${label} must be a whole number of cents.`);
  return value;
}
function identifier(value: unknown, label: string, max: number): string {
  const text = str(value, label, max);
  if (!text || !ID_TEXT.test(text) || text === "__proto__")
    throw new EstimateDraftError(
      `${label} must use letters, numbers, hyphens and underscores.`,
    );
  return text;
}
function emptyOr(text: string, pattern: RegExp, message: string): string {
  if (text.trim() && !pattern.test(text.trim()))
    throw new EstimateDraftError(message);
  return text;
}
function emptyOrDate(text: string, label: string): string {
  if (text.trim() && !isProposalDate(text.trim()))
    throw new EstimateDraftError(`${label} must be a calendar date.`);
  return text;
}

const lineKeys = [
  "id",
  "description",
  "kind",
  "quantity",
  "unit",
  "unitPriceMinor",
  "reimbursable",
  "priceSource",
  "effectiveFrom",
  "effectiveTo",
  "qualification",
] as const;
const materialKeys = [
  "id",
  "name",
  "category",
  "manufacturer",
  "sku",
  "description",
] as const;

/**
 * Accepts any structurally valid draft, complete or not. Unknown keys, wrong types,
 * oversized text or lists, malformed numbers and dates, and duplicate ids are
 * refused; blank required fields are not (see assessEstimateCompleteness).
 * Returns a fresh normalized copy; an excluded line is never reimbursable.
 */
export function parseEstimateDraft(input: unknown): EstimateDraft {
  const L = ESTIMATE_LIMITS;
  const root = record(input, "The estimate", [
    "schemaVersion",
    "currency",
    "design",
    "lines",
    "fee",
    "terms",
    "inclusions",
    "exclusions",
    "materials",
    "materialsNotApplicable",
    "quantitySource",
    "expiresAt",
    "confirmations",
  ]);
  if (root.schemaVersion !== 1)
    throw new EstimateDraftError("This estimate version is not supported.");
  if (
    typeof root.currency !== "string" ||
    !["USD", "CAD", "EUR", "GBP"].includes(root.currency)
  )
    throw new EstimateDraftError("Choose USD, CAD, EUR or GBP.");
  const design = record(root.design, "The pool", [
    "title",
    "description",
    "unit",
    "length",
    "width",
    "profile",
  ]);
  if (design.unit !== "ft" && design.unit !== "m")
    throw new EstimateDraftError("Choose feet or meters.");
  const measurement = (value: unknown, label: string) =>
    emptyOr(
      str(value, label, L.decimalText),
      DIMENSION_TEXT,
      `${label} must be a number with at most 4 decimals.`,
    );
  const profile = list(
    design.profile,
    "The depth profile",
    L.profileSegments,
  ).map((entry, index) => {
    const label = `Depth section ${index + 1}`;
    const segment = record(entry, label, ["length", "startDepth", "endDepth"]);
    return {
      length: measurement(segment.length, `${label} length`),
      startDepth: measurement(segment.startDepth, `${label} start depth`),
      endDepth: measurement(segment.endDepth, `${label} end depth`),
    };
  });
  const ids = new Set<string>();
  const lines = list(root.lines, "Cost lines", L.lines).map((entry, index) => {
    const label = `Cost line ${index + 1}`;
    const line = record(entry, label, lineKeys);
    const id = identifier(line.id, `${label} id`, L.lineId);
    if (ids.has(id)) throw new EstimateDraftError(`${label} repeats an id.`);
    ids.add(id);
    if (
      !["direct", "allowance", "tax", "excluded"].includes(line.kind as string)
    )
      throw new EstimateDraftError(`${label} has an unknown type.`);
    const kind = line.kind as EstimateLineKind;
    const reimbursable = bool(line.reimbursable, `${label} counted in total`);
    return {
      id,
      description: str(
        line.description,
        `${label} description`,
        L.lineDescription,
      ),
      kind,
      quantity: emptyOr(
        str(line.quantity, `${label} quantity`, L.decimalText),
        QUANTITY_TEXT,
        `${label} quantity must be a number with at most 4 decimals.`,
      ),
      unit: str(line.unit, `${label} unit`, L.lineUnit),
      unitPriceMinor: minorOrNull(line.unitPriceMinor, `${label} price`),
      reimbursable: kind === "excluded" ? false : reimbursable,
      priceSource: str(
        line.priceSource,
        `${label} price source`,
        L.linePriceSource,
      ),
      effectiveFrom: emptyOrDate(
        str(line.effectiveFrom, `${label} price start date`, L.dateText),
        `${label} price start date`,
      ),
      effectiveTo: emptyOrDate(
        str(line.effectiveTo, `${label} price end date`, L.dateText),
        `${label} price end date`,
      ),
      qualification: str(
        line.qualification,
        `${label} allowance note`,
        L.lineQualification,
      ),
    } satisfies EstimateDraftLine;
  });
  const feeRecord =
    root.fee && typeof root.fee === "object" && !Array.isArray(root.fee)
      ? (root.fee as Record<string, unknown>)
      : null;
  let fee: EstimateDraftFee;
  if (feeRecord?.kind === "percentage") {
    const percentage = record(root.fee, "The builder fee", [
      "kind",
      "rateBps",
      "basisCategories",
    ]);
    const rate =
      percentage.rateBps === null
        ? null
        : typeof percentage.rateBps === "number" &&
            Number.isInteger(percentage.rateBps) &&
            percentage.rateBps >= 0 &&
            percentage.rateBps <= MAX_FEE_RATE_BPS
          ? percentage.rateBps
          : (() => {
              throw new EstimateDraftError(
                "The fee percentage must be from 0 to 100.",
              );
            })();
    const basis = list(percentage.basisCategories, "Fee basis", 2).map(
      (entry) => {
        if (entry !== "direct" && entry !== "allowance")
          throw new EstimateDraftError(
            "The fee can apply to direct or allowance lines.",
          );
        return entry;
      },
    );
    if (new Set(basis).size !== basis.length)
      throw new EstimateDraftError("Fee basis repeats a category.");
    fee = { kind: "percentage", rateBps: rate, basisCategories: basis };
  } else if (feeRecord?.kind === "fixed") {
    const fixed = record(root.fee, "The builder fee", ["kind", "amountMinor"]);
    fee = {
      kind: "fixed",
      amountMinor: minorOrNull(fixed.amountMinor, "The fixed fee"),
    };
  } else
    throw new EstimateDraftError("Choose a percentage or fixed builder fee.");
  const terms = record(root.terms, "The fee terms", [
    "id",
    "revision",
    "sourceReference",
    "disclosure",
  ]);
  if (terms.disclosure !== "total-only" && terms.disclosure !== "summary")
    throw new EstimateDraftError("Choose what the customer sees of the price.");
  const textList = (value: unknown, label: string) =>
    list(value, label, L.listEntries).map((entry, index) =>
      str(entry, `${label} entry ${index + 1}`, L.listEntry),
    );
  const materialIds = new Set<string>();
  const materials = list(root.materials, "Materials", L.materials).map(
    (entry, index) => {
      const label = `Material ${index + 1}`;
      const material = record(entry, label, materialKeys);
      const id = identifier(material.id, `${label} id`, L.materialId);
      if (materialIds.has(id))
        throw new EstimateDraftError(`${label} repeats an id.`);
      materialIds.add(id);
      return {
        id,
        name: str(material.name, `${label} name`, L.materialName),
        category: str(
          material.category,
          `${label} category`,
          L.materialCategory,
        ),
        manufacturer: str(
          material.manufacturer,
          `${label} manufacturer`,
          L.materialManufacturer,
        ),
        sku: str(material.sku, `${label} SKU`, L.materialSku),
        description: str(
          material.description,
          `${label} description`,
          L.materialDescription,
        ),
      } satisfies EstimateDraftMaterial;
    },
  );
  const confirmations = record(
    root.confirmations,
    "The confirmations",
    ESTIMATE_CONFIRMATIONS,
  );
  const parsed: EstimateDraft = {
    schemaVersion: 1,
    currency: root.currency as Currency,
    design: {
      title: str(design.title, "The pool title", L.designTitle),
      description: str(
        design.description,
        "The pool description",
        L.designDescription,
      ),
      unit: design.unit,
      length: measurement(design.length, "The pool length"),
      width: measurement(design.width, "The pool width"),
      profile,
    },
    lines,
    fee,
    terms: {
      id: str(terms.id, "The fee agreement ID", L.termsId),
      revision: str(
        terms.revision,
        "The fee agreement revision",
        L.termsRevision,
      ),
      sourceReference: str(
        terms.sourceReference,
        "The fee agreement source",
        L.termsSource,
      ),
      disclosure: terms.disclosure,
    },
    inclusions: textList(root.inclusions, "Inclusions"),
    exclusions: textList(root.exclusions, "Exclusions"),
    materials,
    materialsNotApplicable: bool(
      root.materialsNotApplicable,
      "The no-materials choice",
    ),
    quantitySource: str(
      root.quantitySource,
      "The quantity source",
      L.quantitySource,
    ),
    expiresAt: emptyOrDate(
      str(root.expiresAt, "The expiration", L.dateText),
      "The expiration",
    ),
    confirmations: {
      measurements: bool(
        confirmations.measurements,
        "The measurements confirmation",
      ),
      quantities: bool(confirmations.quantities, "The quantities confirmation"),
      prices: bool(confirmations.prices, "The prices confirmation"),
      terms: bool(confirmations.terms, "The fee terms confirmation"),
      materials: bool(confirmations.materials, "The materials confirmation"),
    },
  };
  const over = estimateDraftTotals(parsed).problem;
  if (over) throw new EstimateDraftError(over);
  return parsed;
}

// ---------------------------------------------------------------------------
// Strict completeness (what is still missing for a contract-ready proposal)
// ---------------------------------------------------------------------------

export type EstimateDraftArea =
  | "design"
  | "lines"
  | "fee"
  | "terms"
  | "scope"
  | "materials"
  | "quantities"
  | "confirmations";

export interface EstimateDraftIssue {
  /** Field path: "design.title", "lines.<lineId>.quantity", "inclusions", ... */
  path: string;
  area: EstimateDraftArea;
  message: string;
}

const blank = (value: string) => !value.trim();

function dateTime(value: string, inclusiveEnd: boolean): number {
  return inclusiveEnd
    ? proposalExpiryTime(value.trim())
    : Date.parse(value.trim());
}

/** Why a price's dates make it unusable at `asOf` (UTC), or null. Dates run on UTC days. */
function priceWindowProblem(
  line: EstimateDraftLine,
  asOf: number | null,
): { field: "effectiveFrom" | "effectiveTo"; text: string } | null {
  const from = blank(line.effectiveFrom)
    ? null
    : dateTime(line.effectiveFrom, false);
  const to = blank(line.effectiveTo) ? null : dateTime(line.effectiveTo, true);
  if (from !== null && to !== null && to < from)
    return {
      field: "effectiveTo",
      text: "the price end date is before its start date.",
    };
  if (asOf !== null && from !== null && asOf < from)
    return {
      field: "effectiveFrom",
      text: `the price does not start applying until ${line.effectiveFrom.trim()}.`,
    };
  if (asOf !== null && to !== null && asOf > to)
    return {
      field: "effectiveTo",
      text: `the price stopped applying on ${line.effectiveTo.trim()}. Enter a current price.`,
    };
  return null;
}

/**
 * Which content each confirmation covers, as canonical text. Editing anything a
 * confirmation covers changes its text, so the confirmation no longer stands.
 */
export function estimateConfirmationCoverage(
  draft: EstimateDraft,
): Record<EstimateConfirmationKey, string> {
  return {
    measurements: JSON.stringify([
      draft.design.unit,
      draft.design.length,
      draft.design.width,
      draft.design.profile.map((s) => [s.length, s.startDepth, s.endDepth]),
    ]),
    quantities: JSON.stringify([
      draft.lines.map((l) => [l.id, l.kind, l.description, l.quantity, l.unit]),
      draft.quantitySource,
    ]),
    prices: JSON.stringify([
      draft.currency,
      draft.lines.map((l) => [
        l.id,
        l.kind,
        l.description,
        l.unitPriceMinor,
        l.reimbursable,
        l.priceSource,
        l.effectiveFrom,
        l.effectiveTo,
        l.qualification,
      ]),
    ]),
    terms: JSON.stringify([draft.currency, draft.fee, draft.terms]),
    materials: JSON.stringify([draft.materialsNotApplicable, draft.materials]),
  };
}

/**
 * Everything still missing or wrong for a contract-ready proposal, in plain words.
 * An empty list means the estimate can be generated contract-ready (the customer
 * and the project site, which live on the opportunity, are checked separately).
 * `asOf` (an ISO instant) also flags prices that are not in effect at that moment
 * and an expiration that has already passed.
 */
export function assessEstimateCompleteness(
  draft: EstimateDraft,
  options: { asOf?: string; evidence?: EstimateConfirmationEvidence } = {},
): EstimateDraftIssue[] {
  const issues: EstimateDraftIssue[] = [];
  const add = (area: EstimateDraftArea, path: string, message: string) =>
    issues.push({ area, path, message });
  const asOf = options.asOf ? Date.parse(options.asOf) : null;
  const max = ESTIMATE_LIMITS.maxDimension;

  // Pool
  const pool = draft.design;
  if (blank(pool.title))
    add("design", "design.title", "Give the pool a title.");
  if (blank(pool.description))
    add(
      "design",
      "design.description",
      "Describe the pool in a sentence or two.",
    );
  const length = blank(pool.length) ? null : dimensionScaled(pool.length);
  const width = blank(pool.width) ? null : dimensionScaled(pool.width);
  const limit = BigInt(max) * TEN_THOUSAND;
  if (length === null || length <= ZERO || length > limit)
    add(
      "design",
      "design.length",
      `Enter the pool length, above 0 and up to ${max}.`,
    );
  if (width === null || width <= ZERO || width > limit)
    add(
      "design",
      "design.width",
      `Enter the pool width, above 0 and up to ${max}.`,
    );
  if (!pool.profile.length)
    add("design", "design.profile", "Add at least one depth section.");
  let total = ZERO;
  let previousEnd: bigint | null = null;
  pool.profile.forEach((segment, index) => {
    const n = index + 1;
    const sectionLength = dimensionScaled(segment.length);
    const start = dimensionScaled(segment.startDepth);
    const end = dimensionScaled(segment.endDepth);
    if (
      sectionLength === null ||
      sectionLength <= ZERO ||
      sectionLength > limit
    )
      add(
        "design",
        `design.profile.${index}.length`,
        `Depth section ${n}: enter a length above 0.`,
      );
    if (start === null || start > limit)
      add(
        "design",
        `design.profile.${index}.startDepth`,
        `Depth section ${n}: enter the depth where it starts.`,
      );
    if (end === null || end > limit)
      add(
        "design",
        `design.profile.${index}.endDepth`,
        `Depth section ${n}: enter the depth where it ends.`,
      );
    if (previousEnd !== null && start !== null && start !== previousEnd)
      add(
        "design",
        `design.profile.${index}.startDepth`,
        `Depth section ${n} must start at the depth where section ${n - 1} ends.`,
      );
    if (sectionLength !== null) total += sectionLength;
    previousEnd = end;
  });
  if (length !== null && pool.profile.length && total !== length)
    add(
      "design",
      "design.profile",
      "The depth sections must add up to the pool length.",
    );

  // Cost lines
  if (!draft.lines.length) add("lines", "lines", "Add at least one cost line.");
  let counted = false;
  draft.lines.forEach((line, index) => {
    const n = index + 1;
    const at = (field: string) => `lines.${line.id}.${field}`;
    if (blank(line.description))
      add(
        "lines",
        at("description"),
        `Cost line ${n}: describe the work or item.`,
      );
    const amount = estimateLineAmount(line);
    if (!amount.ok)
      add("lines", at(amount.field), `Cost line ${n}: ${amount.problem}`);
    else if (blank(line.quantity) || quantityScaled(line.quantity) === ZERO)
      add(
        "lines",
        at("quantity"),
        `Cost line ${n}: the quantity must be above 0.`,
      );
    if (blank(line.unit))
      add(
        "lines",
        at("unit"),
        `Cost line ${n}: enter the unit (for example ft, each, lump sum).`,
      );
    // An excluded line is never priced into the proposal, so its price facts do not matter.
    if (line.kind !== "excluded" && blank(line.priceSource))
      add(
        "lines",
        at("priceSource"),
        `Cost line ${n}: say where the price came from.`,
      );
    if (line.kind !== "excluded" && blank(line.effectiveFrom))
      add(
        "lines",
        at("effectiveFrom"),
        `Cost line ${n}: enter the date the price applies from.`,
      );
    const window =
      line.kind === "excluded" ? null : priceWindowProblem(line, asOf);
    if (window)
      add("lines", at(window.field), `Cost line ${n}: ${window.text}`);
    if (line.kind === "allowance" && blank(line.qualification))
      add(
        "lines",
        at("qualification"),
        `Cost line ${n}: say what the allowance covers and when it changes.`,
      );
    if (line.kind === "tax" && !line.reimbursable)
      add(
        "lines",
        at("reimbursable"),
        `Cost line ${n}: tax must be counted in the customer total, or removed.`,
      );
    if (line.kind === "allowance" && !line.reimbursable)
      add(
        "lines",
        at("reimbursable"),
        `Cost line ${n}: an allowance must be counted in the customer total, or removed.`,
      );
    if (
      line.reimbursable &&
      line.kind !== "excluded" &&
      amount.ok &&
      amount.totalMinor === 0 &&
      quantityScaled(line.quantity) !== ZERO
    )
      add(
        "lines",
        at("unitPriceMinor"),
        `Cost line ${n}: a line counted in the total has no price.`,
      );
    if (line.reimbursable && amount.ok && amount.totalMinor > 0) counted = true;
  });
  if (draft.lines.length && !counted)
    add(
      "lines",
      "lines",
      "Count at least one priced line in the customer total.",
    );

  // Fee and terms
  if (draft.fee.kind === "percentage") {
    if (draft.fee.rateBps === null)
      add("fee", "fee.rateBps", "Enter the builder fee percentage.");
    if (!draft.fee.basisCategories.length)
      add(
        "fee",
        "fee.basisCategories",
        "Choose what the builder fee is charged on.",
      );
  } else if (draft.fee.amountMinor === null)
    add("fee", "fee.amountMinor", "Enter the fixed builder fee.");
  if (blank(draft.terms.id))
    add("terms", "terms.id", "Enter the fee agreement ID.");
  if (blank(draft.terms.revision))
    add("terms", "terms.revision", "Enter the fee agreement revision.");
  if (blank(draft.terms.sourceReference))
    add(
      "terms",
      "terms.sourceReference",
      "Say where the fee terms are documented.",
    );

  // Scope
  if (!draft.inclusions.some((entry) => !blank(entry)))
    add("scope", "inclusions", "List what the proposal includes.");
  draft.inclusions.forEach((entry, index) => {
    if (blank(entry))
      add(
        "scope",
        `inclusions.${index}`,
        `Inclusion ${index + 1} is empty. Fill it in or remove it.`,
      );
  });
  draft.exclusions.forEach((entry, index) => {
    if (blank(entry))
      add(
        "scope",
        `exclusions.${index}`,
        `Exclusion ${index + 1} is empty. Fill it in or remove it.`,
      );
  });

  // Materials
  if (draft.materialsNotApplicable && draft.materials.length)
    add(
      "materials",
      "materials",
      'Remove the listed materials, or clear "No product selections apply".',
    );
  else if (!draft.materialsNotApplicable && !draft.materials.length)
    add(
      "materials",
      "materials",
      'List the materials, or choose "No product selections apply".',
    );
  draft.materials.forEach((material, index) => {
    for (const [field, label] of [
      ["name", "name"],
      ["category", "category"],
      ["manufacturer", "manufacturer"],
      ["sku", "SKU"],
      ["description", "description"],
    ] as const)
      if (blank(material[field]))
        add(
          "materials",
          `materials.${material.id}.${field}`,
          `Material ${index + 1}: enter the ${label}.`,
        );
  });

  // Quantities and confirmations
  if (blank(draft.quantitySource))
    add("quantities", "quantitySource", "Say where the quantities came from.");
  const confirmationText: Record<EstimateConfirmationKey, string> = {
    measurements: "Confirm the pool measurements have been checked.",
    quantities: "Confirm the quantities have been checked.",
    prices: "Confirm the prices have been checked.",
    terms: "Confirm the builder fee and fee agreement terms have been checked.",
    materials: "Confirm the material selections have been checked.",
  };
  for (const key of ESTIMATE_CONFIRMATIONS)
    if (
      !draft.confirmations[key] ||
      (options.evidence !== undefined && !options.evidence[key])
    )
      add("confirmations", `confirmations.${key}`, confirmationText[key]);
  const over = estimateDraftTotals(draft).problem;
  if (over) add("lines", "lines", over);

  // Expiration
  if (!blank(draft.expiresAt) && asOf !== null) {
    if (dateTime(draft.expiresAt, true) <= asOf)
      add(
        "scope",
        "expiresAt",
        "The proposal expiration is not in the future.",
      );
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Totals (single calculator: calculateProposalFinancials)
// ---------------------------------------------------------------------------

function feeTerms(
  draft: EstimateDraft,
): ProposalFinancialInput["terms"]["fee"] | null {
  const fee = draft.fee;
  if (fee.kind === "fixed")
    return fee.amountMinor === null
      ? null
      : {
          kind: "fixed",
          amount: { currency: draft.currency, amountMinor: fee.amountMinor },
        };
  if (fee.rateBps === null || !fee.basisCategories.length) return null;
  return {
    kind: "percentage",
    rateBps: fee.rateBps,
    basisCategories: [...fee.basisCategories],
  };
}

function costLine(
  draft: EstimateDraft,
  line: EstimateDraftLine,
  totalMinor: number,
  source: ProposalSourceReference,
): ProposalCostLine {
  return {
    id: line.id,
    scopeId: line.id,
    description: line.description.trim() || "Untitled line",
    kind: line.kind,
    amount: { currency: draft.currency, amountMinor: totalMinor },
    reimbursable: line.kind === "excluded" ? false : line.reimbursable,
    source,
  };
}

export interface EstimateDraftTotals {
  currency: Currency;
  /** Each line's total in minor units, null while it cannot be priced. */
  lineTotals: Record<string, number | null>;
  /** From calculateProposalFinancials; null when no line can be priced yet. */
  breakdown: ProposalFinancialBreakdown | null;
  /** False while the fee is unfinished, so the preview treats it as zero. */
  feeCounted: boolean;
  /** Lines left out of the preview because they cannot be priced yet. */
  unpricedLines: number;
  /** Priced lines that are not counted in the customer total (the builder absorbs them). */
  notCountedMinor: number;
  /** Priced lines excluded from the price entirely (never shown to the customer). */
  excludedMinor: number;
  /** A plain-language reason the calculator refused or the total cannot be contracted. */
  problem: string | null;
}

/**
 * A live preview of the totals. Priceable lines are always counted; once every
 * line and the fee are complete this equals the total frozen into the proposal.
 */
export function estimateDraftTotals(draft: EstimateDraft): EstimateDraftTotals {
  const lineTotals: Record<string, number | null> = {};
  const lines: ProposalCostLine[] = [];
  let notCounted = 0;
  let excluded = 0;
  for (const line of draft.lines) {
    const amount = estimateLineAmount(line);
    lineTotals[line.id] = amount.ok ? amount.totalMinor : null;
    if (amount.ok) {
      if (line.kind === "excluded") excluded += amount.totalMinor;
      else if (!line.reimbursable) notCounted += amount.totalMinor;
    }
    if (amount.ok)
      lines.push(
        costLine(draft, line, amount.totalMinor, {
          module: "estimate",
          recordId: line.id,
          revision: "preview",
          provenance: "Live preview",
        }),
      );
  }
  const fee = feeTerms(draft);
  const result: EstimateDraftTotals = {
    currency: draft.currency,
    lineTotals,
    breakdown: null,
    feeCounted: fee !== null,
    unpricedLines: draft.lines.length - lines.length,
    notCountedMinor: notCounted,
    excludedMinor: excluded,
    problem: null,
  };
  if (!lines.length) return result;
  try {
    result.breakdown = calculateProposalFinancials({
      currency: draft.currency,
      lines,
      terms: {
        id: "preview",
        revision: "preview",
        sourceReference: "Live preview",
        fee: fee ?? {
          kind: "fixed",
          amount: { currency: draft.currency, amountMinor: 0 },
        },
        disclosure: draft.terms.disclosure,
      },
      committed: null,
      actual: null,
      forecast: null,
    });
  } catch (error) {
    if (!(error instanceof ProposalInputError)) throw error;
    result.problem = error.message;
  }
  if (
    result.breakdown &&
    result.breakdown.estimatedCustomerTotal.amountMinor >
      ESTIMATE_LIMITS.maxMinor
  )
    result.problem =
      "The customer total is above the largest amount the system can contract ($21,474,836.47). Reduce a price, quantity or the fee.";
  return result;
}

// ---------------------------------------------------------------------------
// Derivation of the proposal inputs
// ---------------------------------------------------------------------------

export interface EstimateProposalInputs {
  design: SourceState<ProposalDesign>;
  takeoff: SourceState<Record<string, unknown>>;
  bom: SourceState<Record<string, unknown>>;
  materials: SourceState<ProposalMaterial[]>;
  pricing: SourceState<Record<string, unknown>>;
  financial: SourceState<ProposalFinancialInput>;
  scope: ProposalScope;
  expiresAt: string | null;
  /**
   * Why the financial source is unavailable, in detail. Staff-only (error messages and
   * checklists): what is frozen for the customer is a neutral sentence.
   */
  financialDetails: string[];
}

const unavailable = <T>(reason: string): SourceState<T> => ({
  status: "unavailable",
  reason,
});

/**
 * Turns a saved estimate into the sources a proposal snapshot freezes. It never
 * throws for an incomplete draft: a source with missing pieces is unavailable (with
 * a reason) or carries only what is valid and is left unverified, so a preliminary
 * proposal can still be produced and says plainly what is missing. A source is
 * verified only when its confirmation is set and nothing it needs is missing.
 */
export function estimateToProposalInputs(
  draft: EstimateDraft,
  context: {
    estimateId: string;
    version: number;
    now?: Date;
    /**
     * Who confirmed what. The server passes only evidence whose recorded hash still
     * matches the content; a source is verified only for a confirmation with evidence.
     * Frozen into the source provenance.
     */
    evidence: EstimateConfirmationEvidence;
  },
): EstimateProposalInputs {
  const revision = String(context.version);
  const now = (context.now ?? new Date()).getTime();
  const reference = (
    provenance: string,
    extra: Partial<ProposalSourceReference> = {},
  ): ProposalSourceReference => ({
    module: "estimate",
    recordId: context.estimateId,
    revision,
    provenance,
    ...extra,
  });
  const entered = "Entered by the estimator in the estimate builder";
  const ok = (key: EstimateConfirmationKey) =>
    draft.confirmations[key] && !!context.evidence[key];
  const confirmed = (...keys: EstimateConfirmationKey[]) => {
    const parts = keys.flatMap((key) => {
      const entry = draft.confirmations[key]
        ? context.evidence[key]
        : undefined;
      return entry ? [`${key} confirmed by ${entry.by} at ${entry.at}`] : [];
    });
    return parts.length ? `${entered}. ${parts.join("; ")}.` : entered;
  };
  const lineSource = (line: EstimateDraftLine): ProposalSourceReference => ({
    module: "estimate",
    recordId: line.id,
    revision,
    provenance: line.priceSource.trim() || "Price source not documented",
    ...(blank(line.effectiveFrom)
      ? {}
      : { effectiveFrom: line.effectiveFrom.trim() }),
    ...(blank(line.effectiveTo)
      ? {}
      : { effectiveTo: line.effectiveTo.trim() }),
  });
  const documented = (line: EstimateDraftLine) =>
    !blank(line.priceSource) && !blank(line.effectiveFrom);

  // Design: the pool as typed. Geometry is kept only when it is valid.
  let design: SourceState<ProposalDesign>;
  if (blank(draft.design.title) || blank(draft.design.description))
    design = unavailable("The pool design is not complete yet.");
  else {
    let geometry: Record<string, unknown> | null = {
      schemaVersion: 1,
      unit: draft.design.unit,
      length: Number(draft.design.length.trim()),
      width: Number(draft.design.width.trim()),
      profile: draft.design.profile.map((segment) => ({
        length: Number(segment.length.trim()),
        startDepth: Number(segment.startDepth.trim()),
        endDepth: Number(segment.endDepth.trim()),
      })),
    };
    try {
      if (
        blank(draft.design.length) ||
        blank(draft.design.width) ||
        draft.design.profile.some(
          (segment) =>
            blank(segment.length) ||
            blank(segment.startDepth) ||
            blank(segment.endDepth),
        )
      )
        throw new ProposalInputError("Incomplete geometry.");
      validateProposalGeometry(geometry);
    } catch (error) {
      if (!(error instanceof ProposalInputError)) throw error;
      geometry = null;
    }
    const measurementsVerified = ok("measurements") && geometry !== null;
    design = {
      status: "available",
      verified: measurementsVerified,
      reference: reference(confirmed("measurements")),
      value: {
        id: context.estimateId,
        revision,
        title: draft.design.title.trim(),
        description: draft.design.description.trim(),
        sourceReference: `Estimate ${context.estimateId}, version ${revision}`,
        measurementsVerified,
        geometry,
      },
    };
  }

  // Quantities: every priced work line (not tax or exclusions) with a unit.
  const quantityLines = draft.lines.filter(
    (line) =>
      (line.kind === "direct" || line.kind === "allowance") &&
      !blank(line.unit) &&
      quantityScaled(line.quantity) !== null,
  );
  const allQuantityLinesUsable =
    quantityLines.length ===
    draft.lines.filter(
      (line) => line.kind === "direct" || line.kind === "allowance",
    ).length;
  const quantitiesVerified =
    ok("quantities") && !blank(draft.quantitySource) && allQuantityLinesUsable;
  const takeoffRevision = `estimate-v${revision}-takeoff`;
  const source = blank(draft.quantitySource)
    ? "not stated"
    : draft.quantitySource.trim();
  let takeoff: SourceState<Record<string, unknown>>;
  let bom: SourceState<Record<string, unknown>>;
  if (!quantityLines.length) {
    takeoff = unavailable("The quantities are not complete yet.");
    bom = unavailable("The quantities are not complete yet.");
  } else {
    takeoff = {
      status: "available",
      verified: quantitiesVerified,
      reference: reference(
        `${confirmed("quantities")} Quantities source: ${source}`,
      ),
      value: {
        revision: takeoffRevision,
        quantities: quantityLines.map((line) => ({
          code: line.id,
          quantity: Number(line.quantity.trim()),
          unit: line.unit.trim(),
          formula: `${line.quantity.trim()} ${line.unit.trim()} entered by the estimator; not calculated from measured geometry. Quantity source: ${source}.`,
          sourceRevision: revision,
          validationStatus: quantitiesVerified ? "validated" : "unvalidated",
        })),
      },
    };
    bom = {
      status: "available",
      verified: quantitiesVerified,
      reference: reference(
        `${confirmed("quantities")} Cost lines source: ${source}`,
      ),
      value: {
        revision: `estimate-v${revision}-bom`,
        lines: quantityLines.map((line) => ({
          id: line.id,
          description: line.description.trim() || "Untitled line",
          quantity: Number(line.quantity.trim()),
          unit: line.unit.trim(),
          assemblyVersion: `estimate-v${revision} (estimator-entered line, no assembly library)`,
          sourceRevision: takeoffRevision,
        })),
      },
    };
  }

  // Materials: complete selections only; verified only when none were left out.
  const completeMaterials = draft.materials.filter(
    (material) =>
      !blank(material.name) &&
      !blank(material.category) &&
      !blank(material.manufacturer) &&
      !blank(material.sku) &&
      !blank(material.description),
  );
  let materials: SourceState<ProposalMaterial[]>;
  if (draft.materialsNotApplicable && !draft.materials.length)
    materials = {
      status: "available",
      verified: ok("materials"),
      reference: reference(confirmed("materials")),
      value: [
        {
          id: "not-applicable",
          name: "No product selections apply to this proposal",
          category: "not-applicable",
          manufacturer: "Not applicable",
          sku: "N/A",
          description:
            "The estimator recorded that no product selections apply to this proposal.",
          assemblyReference: null,
        },
      ],
    };
  else if (!completeMaterials.length)
    materials = unavailable("The material selections are not complete yet.");
  else
    materials = {
      status: "available",
      verified:
        ok("materials") &&
        completeMaterials.length === draft.materials.length &&
        !draft.materialsNotApplicable,
      reference: reference(confirmed("materials")),
      value: completeMaterials.map((material) => ({
        id: material.id,
        name: material.name.trim(),
        category: material.category.trim(),
        manufacturer: material.manufacturer.trim(),
        sku: material.sku.trim(),
        description: material.description.trim(),
        assemblyReference: null,
      })),
    };

  // Financial and pricing.
  const priced: { line: EstimateDraftLine; totalMinor: number }[] = [];
  let unpriced = 0;
  // An excluded line is never priced into the proposal: it cannot add to, or remove, the total.
  const active = draft.lines.filter((line) => line.kind !== "excluded");
  for (const line of active) {
    const amount = estimateLineAmount(line);
    if (amount.ok && !blank(line.description))
      priced.push({ line, totalMinor: amount.totalMinor });
    else unpriced++;
  }
  const feeTerm = feeTerms(draft);
  const termsComplete =
    !blank(draft.terms.id) &&
    !blank(draft.terms.revision) &&
    !blank(draft.terms.sourceReference);
  const lineDetailsDocumented = active.every(documented);
  const pricesVerified =
    ok("prices") && lineDetailsDocumented && unpriced === 0;
  // The total also rests on the quantities and the fee terms, so all three must be confirmed.
  const financialVerified = pricesVerified && ok("quantities") && ok("terms");
  // A price outside its dates is never frozen (the lines are named by number only).
  const windowProblems = draft.lines.flatMap((line, index) => {
    if (line.kind === "excluded") return [];
    const problem = priceWindowProblem(line, now);
    return problem ? [`Cost line ${index + 1}: ${problem.text}`] : [];
  });
  let financial: SourceState<ProposalFinancialInput>;
  const reasons: string[] = [];
  if (!active.length)
    reasons.push("No priced cost lines have been entered yet.");
  if (unpriced)
    reasons.push(
      `${unpriced} cost line${unpriced === 1 ? " is" : "s are"} incomplete, so no total is shown.`,
    );
  reasons.push(...windowProblems);
  if (feeTerm === null) reasons.push("The builder fee has not been completed.");
  if (!termsComplete)
    reasons.push("The fee agreement details have not been completed.");
  const financialDetails: string[] = [...reasons];
  financial = unavailable("The price is not complete yet.");
  if (!reasons.length && feeTerm !== null) {
    const input: ProposalFinancialInput = {
      currency: draft.currency,
      lines: priced.map(({ line, totalMinor }) =>
        costLine(draft, line, totalMinor, lineSource(line)),
      ),
      terms: {
        id: draft.terms.id.trim(),
        revision: draft.terms.revision.trim(),
        sourceReference: draft.terms.sourceReference.trim(),
        fee: feeTerm,
        disclosure: draft.terms.disclosure,
      },
      committed: null,
      actual: null,
      forecast: null,
    };
    try {
      const breakdown = calculateProposalFinancials(input);
      if (breakdown.estimatedCustomerTotal.amountMinor === 0)
        financialDetails.push(
          "The customer total is zero. Count at least one priced line in the customer total.",
        );
      else if (
        breakdown.estimatedCustomerTotal.amountMinor > ESTIMATE_LIMITS.maxMinor
      )
        financialDetails.push(
          "The customer total is above the largest amount the system can contract ($21,474,836.47).",
        );
      financial = financialDetails.length
        ? unavailable("The price is not complete yet.")
        : {
            status: "available",
            verified: financialVerified,
            reference: reference(confirmed("prices", "quantities", "terms")),
            value: input,
          };
    } catch (error) {
      if (!(error instanceof ProposalInputError)) throw error;
      financialDetails.push(error.message);
      financial = unavailable("The price is not complete yet.");
    }
  }
  const pricedForEvidence = active.filter(
    (line) => line.unitPriceMinor !== null,
  );
  const pricing: SourceState<Record<string, unknown>> = windowProblems.length
    ? unavailable("The prices are not complete yet.")
    : !pricedForEvidence.length
      ? unavailable("The prices are not complete yet.")
      : {
          status: "available",
          verified: pricesVerified,
          reference: reference(confirmed("prices")),
          value: {
            revision: `estimate-v${revision}-prices`,
            records: pricedForEvidence.map((line) => ({
              id: line.id,
              amount: {
                currency: draft.currency,
                amountMinor: line.unitPriceMinor as number,
              },
              source: lineSource(line),
            })),
          },
        };

  // Scope: allowances map one-to-one to the financial allowance lines.
  const allowances =
    financial.status === "available"
      ? financial.value.lines
          .filter((line) => line.kind === "allowance")
          .map((line) => {
            const original = draft.lines.find((entry) => entry.id === line.id);
            return {
              id: `allowance-${line.id}`,
              description: line.description,
              financialLineId: line.id,
              qualification:
                original && !blank(original.qualification)
                  ? original.qualification.trim()
                  : ALLOWANCE_QUALIFICATION_PLACEHOLDER,
            };
          })
      : [];
  const trimmed = (entries: string[]) =>
    entries.map((entry) => entry.trim()).filter(Boolean);
  let expiresAt: string | null = null;
  if (!blank(draft.expiresAt) && dateTime(draft.expiresAt, true) > now)
    expiresAt = draft.expiresAt.trim();
  return {
    design,
    takeoff,
    bom,
    materials,
    pricing,
    financial,
    scope: {
      inclusions: trimmed(draft.inclusions),
      exclusions: trimmed(draft.exclusions),
      allowances,
    },
    expiresAt,
    financialDetails,
  };
}
