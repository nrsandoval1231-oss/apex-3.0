/**
 * Billing milestones: eligibility and external references.
 *
 * Three facts are kept strictly apart and never inferred from one another:
 *  1. eligibility  - construction evidence says a contract payment may be billed;
 *  2. invoice reference - staff recorded an external (QuickBooks) invoice number;
 *  3. payment reference - staff recorded an external payment or deposit reference.
 * Eligibility does not prove an invoice exists, and neither reference proves
 * money was received. References are staff-entered and unverified. The
 * `verified` state exists so a future provider adapter has somewhere to land,
 * but nothing in this module can produce it.
 */
import { canManageConstruction, type StaffRole } from "./construction.js";

export type Eligibility = "not_eligible" | "eligible";
export type ReferenceKind = "invoice" | "payment";
/** `verified` is intentionally unreachable from every function in this module. */
export type ReferenceState = "unknown" | "referenced" | "verified";

export interface ExternalReference {
  readonly state: ReferenceState;
  readonly reference: string | null;
  readonly recordedBy: string | null;
  readonly recordedAt: string | null;
}
export const UNKNOWN_REFERENCE: ExternalReference = Object.freeze({
  state: "unknown",
  reference: null,
  recordedBy: null,
  recordedAt: null,
});

export type ReconciliationStatus =
  "unreconciled" | "reconciled" | "discrepancy" | "not_applicable";
export interface Reconciliation {
  readonly status: ReconciliationStatus;
  readonly note: string | null;
  readonly recordedBy: string | null;
  readonly recordedAt: string | null;
}
export const UNRECONCILED: Reconciliation = Object.freeze({
  status: "unreconciled",
  note: null,
  recordedBy: null,
  recordedAt: null,
});
/** Statuses that count as an explicit, closeable outcome. */
export function isSettledReconciliation(status: ReconciliationStatus) {
  return status === "reconciled" || status === "not_applicable";
}

export interface EligibilityBasis {
  readonly completionId: string;
  readonly at: string;
}
export interface BillingMilestone {
  readonly id: string;
  readonly constructionMilestoneId: string;
  readonly label: string;
  /** Integer cents taken from the contract payment schedule supplied by staff. */
  readonly amountCents: number;
  readonly eligibility: Eligibility;
  readonly eligibilityBasis: EligibilityBasis | null;
  readonly invoiceReference: ExternalReference;
  readonly paymentReference: ExternalReference;
  readonly reconciliation: Reconciliation;
}

export type Failure<C extends string> = { ok: false; code: C; message: string };
export type Result<T, C extends string> = ({ ok: true } & T) | Failure<C>;
const fail = <C extends string>(code: C, message: string): Failure<C> => ({
  ok: false,
  code,
  message,
});

export const MAX_AMOUNT_CENTS = Number.MAX_SAFE_INTEGER;
export function isValidAmountCents(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_AMOUNT_CENTS
  );
}

export function newBillingMilestone(input: {
  id: string;
  constructionMilestoneId: string;
  label: string;
  amountCents: number;
}): Result<
  { milestone: BillingMilestone },
  "invalid_amount" | "invalid_label"
> {
  if (!isValidAmountCents(input.amountCents))
    return fail(
      "invalid_amount",
      "Amount must be a positive whole number of cents.",
    );
  if (input.label.trim().length < 1 || input.label.length > 200)
    return fail("invalid_label", "Label must be 1 to 200 characters.");
  return {
    ok: true,
    milestone: {
      id: input.id,
      constructionMilestoneId: input.constructionMilestoneId,
      label: input.label.trim(),
      amountCents: input.amountCents,
      eligibility: "not_eligible",
      eligibilityBasis: null,
      invoiceReference: UNKNOWN_REFERENCE,
      paymentReference: UNKNOWN_REFERENCE,
      reconciliation: UNRECONCILED,
    },
  };
}

export interface ScheduleItem {
  readonly id: string;
  readonly constructionMilestoneId: string;
  readonly amountCents: number;
}
export interface ScheduleCheck {
  readonly sumCents: number;
  readonly contractTotalCents: number;
  /** schedule sum minus contract total; positive means the schedule over-bills. */
  readonly differenceCents: number;
  readonly status: "matches" | "under" | "over" | "invalid";
  readonly problems: string[];
}
/**
 * Sum-of-schedule against the contract total, entirely in integer cents.
 * Percentages are never inferred: the amounts are what staff entered.
 */
export function checkSchedule(
  items: readonly ScheduleItem[],
  contractTotalCents: number,
): ScheduleCheck {
  const problems: string[] = [];
  if (!Number.isSafeInteger(contractTotalCents) || contractTotalCents <= 0)
    problems.push("Contract total must be a positive whole number of cents.");
  const links = new Set<string>();
  const ids = new Set<string>();
  let sum = 0;
  for (const item of items) {
    if (!isValidAmountCents(item.amountCents)) {
      problems.push(`Item ${item.id} has an invalid amount.`);
      continue;
    }
    if (ids.has(item.id)) problems.push(`Item ${item.id} is repeated.`);
    ids.add(item.id);
    if (links.has(item.constructionMilestoneId))
      problems.push(
        `Construction milestone ${item.constructionMilestoneId} is linked more than once.`,
      );
    links.add(item.constructionMilestoneId);
    sum += item.amountCents;
    if (!Number.isSafeInteger(sum)) {
      problems.push("Schedule total exceeds the safe integer range.");
      break;
    }
  }
  const valid = problems.length === 0;
  const difference = valid ? sum - contractTotalCents : 0;
  return {
    sumCents: sum,
    contractTotalCents,
    differenceCents: difference,
    status: !valid
      ? "invalid"
      : difference === 0
        ? "matches"
        : difference < 0
          ? "under"
          : "over",
    problems,
  };
}

/** Evidence of the linked construction milestone's authorized completion. */
export interface CompletionEvidence {
  readonly milestoneId: string;
  readonly milestoneStatus: "planned" | "complete";
  readonly completionId: string;
  readonly completedAt: string;
  /** Role of the person who completed it; only managers and admins may. */
  readonly completedByRole: StaffRole;
  /** The required gates were satisfied at completion (not merely claimed). */
  readonly gatesSatisfied: boolean;
}

type GrantFailure =
  | "wrong_milestone"
  | "not_complete"
  | "unauthorized_completion"
  | "gates_unmet"
  | "project_read_only";
/**
 * not_eligible -> eligible happens only through the linked milestone's
 * authorized completion with every required gate satisfied. Re-granting from
 * the same completion is a no-op so retries are safe.
 */
export function grantEligibility(
  milestone: BillingMilestone,
  completion: CompletionEvidence,
  projectStatus: string,
): Result<{ milestone: BillingMilestone; changed: boolean }, GrantFailure> {
  if (completion.milestoneId !== milestone.constructionMilestoneId)
    return fail(
      "wrong_milestone",
      "Evidence belongs to a different milestone.",
    );
  if (completion.milestoneStatus !== "complete")
    return fail(
      "not_complete",
      "The linked construction milestone is not complete.",
    );
  if (!canManageConstruction(completion.completedByRole))
    return fail(
      "unauthorized_completion",
      "The completion was not made by an authorized manager.",
    );
  if (!completion.gatesSatisfied)
    return fail(
      "gates_unmet",
      "Required evidence was not satisfied at completion.",
    );
  if (!financialRecordsWritable(projectStatus))
    return fail(
      "project_read_only",
      "The project is closed to financial changes.",
    );
  if (
    milestone.eligibility === "eligible" &&
    milestone.eligibilityBasis?.completionId === completion.completionId
  )
    return { ok: true, milestone, changed: false };
  return {
    ok: true,
    changed: true,
    milestone: {
      ...milestone,
      eligibility: "eligible",
      eligibilityBasis: {
        completionId: completion.completionId,
        at: completion.completedAt,
      },
    },
  };
}

/** True when any external reference (even an unverified one) exists. */
export function hasExternalReference(milestone: BillingMilestone): boolean {
  return (
    milestone.invoiceReference.state !== "unknown" ||
    milestone.paymentReference.state !== "unknown"
  );
}

/** True when any billing milestone linked to the construction milestone holds a reference. */
export function reopenBlockedByReferences(
  constructionMilestoneId: string,
  billing: readonly BillingMilestone[],
): boolean {
  return billing.some(
    (b) =>
      b.constructionMilestoneId === constructionMilestoneId &&
      hasExternalReference(b),
  );
}

type RevokeFailure =
  | "forbidden"
  | "not_eligible"
  | "reason_required"
  | "external_reference_exists"
  | "project_read_only";
/**
 * Eligibility is withdrawn only alongside a reopened milestone, with a reason,
 * and only while no external reference exists. After a reference exists the
 * correction belongs in the accounting system and a reconciliation record.
 */
export function revokeEligibility(
  milestone: BillingMilestone,
  input: { role: StaffRole; reason: string; projectStatus: string },
): Result<{ milestone: BillingMilestone }, RevokeFailure> {
  if (!canManageConstruction(input.role))
    return fail("forbidden", "A manager or administrator is required.");
  if (!financialRecordsWritable(input.projectStatus))
    return fail(
      "project_read_only",
      "The project is closed to financial changes.",
    );
  if (milestone.eligibility !== "eligible")
    return fail("not_eligible", "Billing milestone is not eligible.");
  if (input.reason.trim().length < 3)
    return fail("reason_required", "A reason is required.");
  if (hasExternalReference(milestone))
    return fail(
      "external_reference_exists",
      "An external invoice or payment reference exists; eligibility cannot be revoked.",
    );
  return {
    ok: true,
    milestone: {
      ...milestone,
      eligibility: "not_eligible",
      eligibilityBasis: null,
    },
  };
}

export const MAX_REFERENCE_LENGTH = 200;
/** Reference text only: no links, no control characters. */
export function validateReferenceText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length < 1 || text.length > MAX_REFERENCE_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  if (/:\/\/|^(www\.|javascript:|data:)/i.test(text)) return null;
  return text;
}

type ReferenceFailure =
  "forbidden" | "not_eligible" | "invalid_reference" | "project_read_only";
/**
 * Staff record an external reference as an unverified fact. The resulting
 * state is always `referenced`; callers cannot choose a state, and no input
 * can yield `verified`. Eligibility is required first so nothing is
 * referenced against work that is not yet billable.
 */
export function recordReference(
  milestone: BillingMilestone,
  kind: ReferenceKind,
  input: {
    role: StaffRole;
    reference: string;
    actorId: string;
    at: string;
    projectStatus: string;
  },
): Result<{ milestone: BillingMilestone }, ReferenceFailure> {
  if (!canManageConstruction(input.role))
    return fail("forbidden", "A manager or administrator is required.");
  if (!financialRecordsWritable(input.projectStatus))
    return fail(
      "project_read_only",
      "The project is closed to financial changes.",
    );
  if (milestone.eligibility !== "eligible")
    return fail("not_eligible", "Billing milestone is not eligible.");
  const text = validateReferenceText(input.reference);
  if (!text)
    return fail(
      "invalid_reference",
      "Enter a reference of 1 to 200 characters without links.",
    );
  const next: ExternalReference = {
    state: "referenced",
    reference: text,
    recordedBy: input.actorId,
    recordedAt: input.at,
  };
  return {
    ok: true,
    milestone:
      kind === "invoice"
        ? { ...milestone, invoiceReference: next }
        : { ...milestone, paymentReference: next },
  };
}

type ReconcileFailure =
  | "forbidden"
  | "note_required"
  | "not_eligible"
  | "references_unknown"
  | "project_read_only";
/**
 * Explicit reconciliation status per billing milestone. `reconciled` is staff
 * confirming the records agree with accounting; it requires both references to
 * be recorded, so unknown invoice or payment state can never be reconciled
 * silently. Anything else the staff cannot stand behind is `discrepancy`, or
 * `not_applicable` with a reason.
 */
export function recordReconciliation(
  milestone: BillingMilestone,
  input: {
    role: StaffRole;
    status: ReconciliationStatus;
    note: string;
    actorId: string;
    at: string;
    projectStatus: string;
  },
): Result<{ milestone: BillingMilestone }, ReconcileFailure> {
  if (!canManageConstruction(input.role))
    return fail("forbidden", "A manager or administrator is required.");
  if (!financialRecordsWritable(input.projectStatus))
    return fail(
      "project_read_only",
      "The project is closed to financial changes.",
    );
  if (input.note.trim().length < 3)
    return fail("note_required", "A note is required.");
  if (input.status === "reconciled") {
    if (milestone.eligibility !== "eligible")
      return fail(
        "not_eligible",
        "Only an eligible billing milestone can be reconciled.",
      );
    if (
      milestone.invoiceReference.state === "unknown" ||
      milestone.paymentReference.state === "unknown"
    )
      return fail(
        "references_unknown",
        "Record both the invoice and payment references before reconciling; unknown stays unknown.",
      );
  }
  return {
    ok: true,
    milestone: {
      ...milestone,
      reconciliation: {
        status: input.status,
        note: input.note.trim(),
        recordedBy: input.actorId,
        recordedAt: input.at,
      },
    },
  };
}

/** Planned and active work, and a completed project awaiting reconciliation, accept financial records. */
export function financialRecordsWritable(projectStatus: string): boolean {
  return ["planned", "active", "on_hold", "complete"].includes(projectStatus);
}
