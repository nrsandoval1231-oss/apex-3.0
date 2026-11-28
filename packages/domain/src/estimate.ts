// Strict, dependency-free estimate-pricing parser and validators.
// Every rejected input throws EstimateError; parseEstimatePricing instead collects issues.
import { feeOnCostCents } from "./commercial.js";
import type {
  Currency,
  Money,
  ProposalCostKind,
  ProposalCostLine,
  ProposalSourceReference,
} from "./proposal.js";

/** A rejected estimate input or illegal estimate transition. */
export class EstimateError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "EstimateError";
  }
}

export interface EstimateLine {
  id: string;
  scopeId: string;
  description: string;
  kind: ProposalCostKind;
  quantity: number;
  unit: string;
  unitPriceMinor: number;
  amount: Money;
  reimbursable: boolean;
  source: ProposalSourceReference;
}

export interface EstimateBasis {
  rateLibraryRevision: string;
  approvedBy: string;
  approvedAt: string;
}

export interface EstimatePricing {
  currency: Currency;
  lines: EstimateLine[];
  feeRateBps: number | null;
  basis: EstimateBasis | null;
}

export interface EstimateIssue {
  path: string;
  message: string;
}

export type ParseEstimateResult =
  { ok: true; value: EstimatePricing } | { ok: false; issues: EstimateIssue[] };

export interface EstimateIssuability {
  issuable: boolean;
  blockers: string[];
}

export interface EstimateTotals {
  directMinor: number;
  allowanceMinor: number;
  taxMinor: number;
  feeMinor: number;
  totalMinor: number;
}

const CURRENCIES: readonly string[] = ["USD", "CAD", "EUR", "GBP"];
const COST_KINDS: readonly string[] = [
  "direct",
  "allowance",
  "tax",
  "change-order",
  "excluded",
];
const TOP_LEVEL_KEYS = new Set(["currency", "lines", "feeRateBps", "basis"]);
const MAX_LINES = 500;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_FEE_RATE_BPS = 10_000;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireText(
  value: unknown,
  path: string,
  maxLength: number | null,
  issues: EstimateIssue[],
): string | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push({ path, message: `${path} must be a non-empty string.` });
    return null;
  }
  if (maxLength !== null && value.length > maxLength) {
    issues.push({
      path,
      message: `${path} must be at most ${maxLength} characters.`,
    });
    return null;
  }
  return value;
}

function hasAtMostFourDecimals(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * 10_000;
  if (!Number.isFinite(scaled)) return false;
  const tolerance = Math.max(1, Math.abs(scaled)) * 1e-12;
  return Math.abs(scaled - Math.round(scaled)) <= tolerance;
}

function isIsoUtc(value: string): boolean {
  if (!ISO_UTC.test(value)) return false;
  const parsed = Date.parse(value);
  return (
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === value.slice(0, 10)
  );
}

function parseSource(
  value: unknown,
  path: string,
  issues: EstimateIssue[],
): ProposalSourceReference | null {
  if (!isRecord(value)) {
    issues.push({
      path,
      message: `${path} must be a source reference object.`,
    });
    return null;
  }
  const before = issues.length;
  const module = requireText(value.module, `${path}.module`, null, issues);
  const recordId = requireText(
    value.recordId,
    `${path}.recordId`,
    null,
    issues,
  );
  const revision = requireText(
    value.revision,
    `${path}.revision`,
    null,
    issues,
  );
  const provenance = requireText(
    value.provenance,
    `${path}.provenance`,
    null,
    issues,
  );
  let effectiveFrom: string | undefined;
  if (value.effectiveFrom !== undefined) {
    const read = requireText(
      value.effectiveFrom,
      `${path}.effectiveFrom`,
      null,
      issues,
    );
    if (read !== null) effectiveFrom = read;
  }
  let effectiveTo: string | undefined;
  if (value.effectiveTo !== undefined) {
    const read = requireText(
      value.effectiveTo,
      `${path}.effectiveTo`,
      null,
      issues,
    );
    if (read !== null) effectiveTo = read;
  }
  if (issues.length !== before) return null;
  const source: ProposalSourceReference = {
    module: module as string,
    recordId: recordId as string,
    revision: revision as string,
    provenance: provenance as string,
  };
  if (effectiveFrom !== undefined) source.effectiveFrom = effectiveFrom;
  if (effectiveTo !== undefined) source.effectiveTo = effectiveTo;
  return source;
}

function parseLine(
  raw: unknown,
  index: number,
  expectedCurrency: string | undefined,
  seenIds: Set<string>,
  issues: EstimateIssue[],
): EstimateLine | null {
  const base = `lines[${index}]`;
  if (!isRecord(raw)) {
    issues.push({ path: base, message: `${base} must be an object.` });
    return null;
  }
  const before = issues.length;

  const id = requireText(raw.id, `${base}.id`, null, issues);
  if (id !== null) {
    if (seenIds.has(id)) {
      issues.push({ path: `${base}.id`, message: `${base}.id is duplicated.` });
    } else {
      seenIds.add(id);
    }
  }
  const scopeId = requireText(raw.scopeId, `${base}.scopeId`, null, issues);
  const description = requireText(
    raw.description,
    `${base}.description`,
    MAX_DESCRIPTION_LENGTH,
    issues,
  );
  const unit = requireText(raw.unit, `${base}.unit`, null, issues);

  let kind: ProposalCostKind | null = null;
  if (typeof raw.kind !== "string" || !COST_KINDS.includes(raw.kind)) {
    issues.push({
      path: `${base}.kind`,
      message: `${base}.kind must be direct, allowance, tax, change-order or excluded.`,
    });
  } else if (raw.kind === "change-order") {
    // Change orders are a post-execution instrument, never an estimate line.
    issues.push({
      path: `${base}.kind`,
      message: "Change orders are not part of an estimate",
    });
  } else {
    kind = raw.kind as ProposalCostKind;
  }

  let quantity: number | null = null;
  if (
    typeof raw.quantity !== "number" ||
    !Number.isFinite(raw.quantity) ||
    raw.quantity <= 0
  ) {
    issues.push({
      path: `${base}.quantity`,
      message: `${base}.quantity must be a finite number greater than zero.`,
    });
  } else if (!hasAtMostFourDecimals(raw.quantity)) {
    issues.push({
      path: `${base}.quantity`,
      message: `${base}.quantity must have at most four decimal places.`,
    });
  } else {
    quantity = raw.quantity;
  }

  let unitPriceMinor: number | null = null;
  if (
    typeof raw.unitPriceMinor !== "number" ||
    !Number.isSafeInteger(raw.unitPriceMinor) ||
    raw.unitPriceMinor < 0
  ) {
    issues.push({
      path: `${base}.unitPriceMinor`,
      message: `${base}.unitPriceMinor must be a non-negative safe integer.`,
    });
  } else {
    unitPriceMinor = raw.unitPriceMinor;
  }

  let reimbursable: boolean | null = null;
  if (typeof raw.reimbursable !== "boolean") {
    issues.push({
      path: `${base}.reimbursable`,
      message: `${base}.reimbursable must be a boolean.`,
    });
  } else {
    reimbursable = raw.reimbursable;
  }

  let amountCurrency: Currency | null = null;
  let amountMinor: number | null = null;
  const amountPath = `${base}.amount`;
  if (!isRecord(raw.amount)) {
    issues.push({
      path: amountPath,
      message: `${amountPath} must be an amount object.`,
    });
  } else {
    if (
      typeof raw.amount.currency !== "string" ||
      !CURRENCIES.includes(raw.amount.currency)
    ) {
      issues.push({
        path: `${amountPath}.currency`,
        message: `${amountPath}.currency must be USD, CAD, EUR or GBP.`,
      });
    } else if (
      expectedCurrency !== undefined &&
      raw.amount.currency !== expectedCurrency
    ) {
      issues.push({
        path: `${amountPath}.currency`,
        message: `${amountPath}.currency must match the estimate currency.`,
      });
    } else {
      amountCurrency = raw.amount.currency as Currency;
    }
    if (
      typeof raw.amount.amountMinor !== "number" ||
      !Number.isSafeInteger(raw.amount.amountMinor) ||
      raw.amount.amountMinor < 0
    ) {
      issues.push({
        path: `${amountPath}.amountMinor`,
        message: `${amountPath}.amountMinor must be a non-negative safe integer.`,
      });
    } else {
      amountMinor = raw.amount.amountMinor;
    }
  }

  if (quantity !== null && unitPriceMinor !== null && amountMinor !== null) {
    const expected = Math.round(quantity * unitPriceMinor);
    if (!Number.isSafeInteger(expected) || amountMinor !== expected) {
      issues.push({
        path: `${amountPath}.amountMinor`,
        message: `${amountPath}.amountMinor must equal Math.round(quantity × unitPriceMinor) (${expected}).`,
      });
    }
  }

  const source = parseSource(raw.source, `${base}.source`, issues);

  if (issues.length !== before) return null;
  return {
    id: id as string,
    scopeId: scopeId as string,
    description: description as string,
    kind: kind as ProposalCostKind,
    quantity: quantity as number,
    unit: unit as string,
    unitPriceMinor: unitPriceMinor as number,
    amount: {
      currency: amountCurrency as Currency,
      amountMinor: amountMinor as number,
    },
    reimbursable: reimbursable as boolean,
    source: source as ProposalSourceReference,
  };
}

function parseBasis(
  value: unknown,
  issues: EstimateIssue[],
): EstimateBasis | null {
  if (value === null) return null;
  const path = "basis";
  if (!isRecord(value)) {
    issues.push({ path, message: `${path} must be null or a basis object.` });
    return null;
  }
  const before = issues.length;
  const rateLibraryRevision = requireText(
    value.rateLibraryRevision,
    `${path}.rateLibraryRevision`,
    null,
    issues,
  );
  const approvedBy = requireText(
    value.approvedBy,
    `${path}.approvedBy`,
    null,
    issues,
  );
  const approvedAt = requireText(
    value.approvedAt,
    `${path}.approvedAt`,
    null,
    issues,
  );
  if (approvedAt !== null && !isIsoUtc(approvedAt)) {
    issues.push({
      path: `${path}.approvedAt`,
      message: `${path}.approvedAt must be an ISO-8601 UTC date or timestamp.`,
    });
  }
  if (issues.length !== before) return null;
  return {
    rateLibraryRevision: rateLibraryRevision as string,
    approvedBy: approvedBy as string,
    approvedAt: approvedAt as string,
  };
}

/** Parse unvalidated pricing JSON into an EstimatePricing, collecting every issue. */
export function parseEstimatePricing(input: unknown): ParseEstimateResult {
  if (!isRecord(input)) {
    return {
      ok: false,
      issues: [{ path: "", message: "Estimate pricing must be an object." }],
    };
  }
  const issues: EstimateIssue[] = [];

  for (const key of Object.keys(input)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      issues.push({
        path: key,
        message: `Unknown estimate pricing field "${key}".`,
      });
    }
  }

  let currency: Currency | null = null;
  if (
    typeof input.currency !== "string" ||
    !CURRENCIES.includes(input.currency)
  ) {
    issues.push({
      path: "currency",
      message: "currency must be USD, CAD, EUR or GBP.",
    });
  } else {
    currency = input.currency as Currency;
  }

  const lines: EstimateLine[] = [];
  if (!Array.isArray(input.lines)) {
    issues.push({ path: "lines", message: "lines must be an array." });
  } else if (input.lines.length > MAX_LINES) {
    issues.push({
      path: "lines",
      message: `lines must contain at most ${MAX_LINES} entries.`,
    });
  } else {
    const seenIds = new Set<string>();
    const expectedCurrency =
      typeof input.currency === "string" ? input.currency : undefined;
    input.lines.forEach((raw, index) => {
      const line = parseLine(raw, index, expectedCurrency, seenIds, issues);
      if (line !== null) lines.push(line);
    });
  }

  let feeRateBps: number | null = null;
  if (input.feeRateBps !== null) {
    if (
      typeof input.feeRateBps !== "number" ||
      !Number.isInteger(input.feeRateBps) ||
      input.feeRateBps < 0 ||
      input.feeRateBps > MAX_FEE_RATE_BPS
    ) {
      issues.push({
        path: "feeRateBps",
        message: `feeRateBps must be null or an integer from 0 through ${MAX_FEE_RATE_BPS}.`,
      });
    } else {
      feeRateBps = input.feeRateBps;
    }
  }

  const basis = parseBasis(input.basis, issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      currency: currency as Currency,
      lines,
      feeRateBps,
      basis,
    },
  };
}

/** Business readiness only; this never throws for missing or suspicious data. */
export function assessEstimateIssuable(
  p: EstimatePricing,
): EstimateIssuability {
  const blockers: string[] = [];
  if (p.basis === null) {
    blockers.push("The estimate has no approved price basis.");
  }
  if (p.lines.length === 0) {
    blockers.push("The estimate has no cost lines.");
  }
  for (const line of p.lines) {
    if (line.kind === "excluded" && line.amount.amountMinor !== 0) {
      blockers.push(`Excluded line "${line.id}" must carry a zero amount.`);
    }
    if (
      line.kind === "direct" &&
      line.amount.amountMinor === 0 &&
      line.source.provenance !== "not-applicable"
    ) {
      blockers.push(
        `Direct line "${line.id}" has a zero amount without not-applicable provenance.`,
      );
    }
  }
  return { issuable: blockers.length === 0, blockers };
}

function addCents(current: number, delta: number, label: string): number {
  const next = current + delta;
  if (!Number.isSafeInteger(next)) {
    throw new EstimateError(
      `${label} total is outside the supported safe integer range.`,
    );
  }
  return next;
}

/** Estimate totals. Change-order lines are rejected; excluded lines contribute zero. */
export function estimateTotals(p: EstimatePricing): EstimateTotals {
  let directMinor = 0;
  let allowanceMinor = 0;
  let taxMinor = 0;
  for (const line of p.lines) {
    if (line.kind === "change-order") {
      throw new EstimateError(
        `Change-order line "${line.id}" cannot enter an estimate total.`,
      );
    }
    const amount = line.amount.amountMinor;
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new EstimateError(
        `Line "${line.id}" amount must be non-negative integer minor units.`,
      );
    }
    if (line.kind === "excluded") continue;
    if (line.kind === "direct") {
      directMinor = addCents(directMinor, amount, "Direct cost");
    } else if (line.kind === "allowance") {
      allowanceMinor = addCents(allowanceMinor, amount, "Allowance");
    } else {
      taxMinor = addCents(taxMinor, amount, "Tax");
    }
  }
  let feeMinor: number;
  try {
    feeMinor = feeOnCostCents(directMinor, p.feeRateBps ?? 0);
  } catch (error) {
    throw new EstimateError(
      error instanceof Error ? error.message : "Fee rate is invalid.",
    );
  }
  let totalMinor = directMinor;
  totalMinor = addCents(totalMinor, allowanceMinor, "Estimated");
  totalMinor = addCents(totalMinor, taxMinor, "Estimated");
  totalMinor = addCents(totalMinor, feeMinor, "Estimated");
  return { directMinor, allowanceMinor, taxMinor, feeMinor, totalMinor };
}

/** Map validated estimate lines onto the existing proposal cost-line shape. */
export function toProposalCostLines(p: EstimatePricing): ProposalCostLine[] {
  return p.lines.map((line) => ({
    id: line.id,
    scopeId: line.scopeId,
    description: line.description,
    kind: line.kind,
    amount: {
      currency: line.amount.currency,
      amountMinor: line.amount.amountMinor,
    },
    reimbursable: line.reimbursable,
    source: { ...line.source },
  }));
}
