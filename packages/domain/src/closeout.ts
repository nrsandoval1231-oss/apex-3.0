/**
 * Closeout: completion and closure are distinct states.
 *
 * `complete` means the construction work is done. `closed` means an
 * administrator confirmed that every required milestone has evidence, every
 * billing milestone has an explicit settled reconciliation status and no
 * change order is open; only then does the project become read-only history.
 * Reconciliation records may still be written while the project is
 * `complete`, which is why completion cannot already be read-only.
 */
import {
  canMutateConstruction,
  type ConstructionProjectStatus,
  type StaffRole,
} from "./construction.js";
import {
  checkSchedule,
  financialRecordsWritable,
  isSettledReconciliation,
  type BillingMilestone,
} from "./billing.js";

export interface ProjectAccess {
  /** Milestones, gates and evidence may change. */
  readonly construction: boolean;
  /** References and reconciliation may change. */
  readonly financial: boolean;
  /** Nothing may change; the retained evidence stays readable. */
  readonly readOnly: boolean;
}
export function projectAccess(
  status: ConstructionProjectStatus | string,
): ProjectAccess {
  const construction = canMutateConstruction(status);
  const financial = financialRecordsWritable(status);
  return { construction, financial, readOnly: !construction && !financial };
}

export interface CloseoutMilestone {
  readonly id: string;
  readonly name: string;
  readonly required: boolean;
  readonly status: "planned" | "complete";
  /** The milestone's required gates were satisfied when it was completed. */
  readonly evidenceSatisfied: boolean;
}
export interface CloseoutInput {
  readonly projectStatus: string;
  readonly milestones: readonly CloseoutMilestone[];
  readonly billing: readonly BillingMilestone[];
  /** Contract total in integer cents, from the executed contract. */
  readonly contractTotalCents: number | null;
  readonly openChangeOrderIds: readonly string[];
}
export type BlockerCode =
  | "project_not_complete"
  | "no_milestones"
  | "milestone_incomplete"
  | "milestone_evidence_missing"
  | "no_billing_schedule"
  | "schedule_total_mismatch"
  | "billing_unreconciled"
  | "billing_discrepancy"
  | "open_change_order";
export interface Blocker {
  readonly code: BlockerCode;
  readonly subjectId?: string;
  readonly message: string;
}
export interface CloseoutReadiness {
  readonly ready: boolean;
  readonly blockers: Blocker[];
}

export function evaluateCloseoutReadiness(
  input: CloseoutInput,
): CloseoutReadiness {
  const blockers: Blocker[] = [];
  if (input.projectStatus !== "complete")
    blockers.push({
      code: "project_not_complete",
      message: "The project must be marked complete before it can be closed.",
    });
  const required = input.milestones.filter((m) => m.required);
  if (required.length === 0)
    blockers.push({
      code: "no_milestones",
      message: "No required construction milestones are recorded.",
    });
  for (const m of required) {
    if (m.status !== "complete")
      blockers.push({
        code: "milestone_incomplete",
        subjectId: m.id,
        message: `Milestone "${m.name}" is not complete.`,
      });
    else if (!m.evidenceSatisfied)
      blockers.push({
        code: "milestone_evidence_missing",
        subjectId: m.id,
        message: `Milestone "${m.name}" has no satisfied evidence record.`,
      });
  }
  if (input.billing.length === 0)
    blockers.push({
      code: "no_billing_schedule",
      message: "No billing milestones are recorded for this contract.",
    });
  else if (input.contractTotalCents === null)
    blockers.push({
      code: "schedule_total_mismatch",
      message:
        "The contract total is unknown, so the schedule cannot be checked.",
    });
  else {
    const check = checkSchedule(input.billing, input.contractTotalCents);
    if (check.status !== "matches")
      blockers.push({
        code: "schedule_total_mismatch",
        message: `Billing schedule differs from the contract total by ${check.differenceCents} cents.`,
      });
  }
  for (const b of input.billing) {
    if (b.reconciliation.status === "discrepancy")
      blockers.push({
        code: "billing_discrepancy",
        subjectId: b.id,
        message: `Billing milestone "${b.label}" has an unresolved discrepancy.`,
      });
    else if (!isSettledReconciliation(b.reconciliation.status))
      blockers.push({
        code: "billing_unreconciled",
        subjectId: b.id,
        message: `Billing milestone "${b.label}" has no reconciliation status.`,
      });
  }
  for (const id of input.openChangeOrderIds)
    blockers.push({
      code: "open_change_order",
      subjectId: id,
      message: "A change order is still open.",
    });
  return { ready: blockers.length === 0, blockers };
}

export interface CloseoutConfirmation {
  readonly confirmedBy: string;
  readonly confirmedAt: string;
  readonly note: string;
}
export type CloseoutDecision =
  | {
      ok: true;
      nextStatus: "closed";
      confirmation: CloseoutConfirmation;
    }
  | {
      ok: false;
      code: "forbidden" | "not_ready" | "note_required";
      blockers: Blocker[];
    };

/** Closure is an administrator-only confirmation made against the evaluated readiness. */
export function confirmCloseout(
  input: CloseoutInput & {
    role: StaffRole;
    actorId: string;
    at: string;
    note: string;
  },
): CloseoutDecision {
  if (input.role !== "admin")
    return { ok: false, code: "forbidden", blockers: [] };
  const readiness = evaluateCloseoutReadiness(input);
  if (!readiness.ready)
    return { ok: false, code: "not_ready", blockers: readiness.blockers };
  if (input.note.trim().length < 3)
    return { ok: false, code: "note_required", blockers: [] };
  return {
    ok: true,
    nextStatus: "closed",
    confirmation: {
      confirmedBy: input.actorId,
      confirmedAt: input.at,
      note: input.note.trim(),
    },
  };
}

/** A project may be marked complete only when every required milestone is done with evidence. */
export function canMarkProjectComplete(
  milestones: readonly CloseoutMilestone[],
): { ok: boolean; incomplete: string[] } {
  const incomplete = milestones
    .filter(
      (m) => m.required && (m.status !== "complete" || !m.evidenceSatisfied),
    )
    .map((m) => m.id);
  return { ok: incomplete.length === 0, incomplete };
}
