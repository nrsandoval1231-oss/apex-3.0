/**
 * Construction execution rules: phase templates, readiness gates, evidence
 * heads and authorized milestone completion. Pure and framework independent;
 * persistence, sessions and clocks stay outside the domain.
 */

export type StaffRole = "admin" | "manager" | "member";

/** Database project statuses plus the closed state set only by confirmed closeout. */
export type ConstructionProjectStatus =
  "planned" | "active" | "on_hold" | "complete" | "cancelled" | "closed";

export const EVIDENCE_TYPES = [
  "inspection",
  "photo_reference",
  "sign_off",
  "document_reference",
  "measurement",
  "other",
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/** `passed` and `failed` are gate outcomes; `noted` is supporting evidence only. */
export const EVIDENCE_OUTCOMES = ["passed", "failed", "noted"] as const;
export type EvidenceOutcome = (typeof EVIDENCE_OUTCOMES)[number];

export interface GateDefinition {
  readonly key: string;
  readonly label: string;
  readonly evidenceType: EvidenceType;
}
export interface MilestoneTemplate {
  readonly key: string;
  readonly name: string;
  readonly gates: readonly GateDefinition[];
}
export interface PhaseTemplate {
  readonly key: string;
  readonly name: string;
  readonly milestones: readonly MilestoneTemplate[];
}
/**
 * A phase template is data with a version. `unapproved_default` means the owner
 * has not approved the phase list: it is a starting point, never business policy.
 */
export interface ConstructionTemplate {
  readonly key: string;
  readonly version: number;
  readonly name: string;
  readonly status: "unapproved_default" | "approved";
  readonly phases: readonly PhaseTemplate[];
}

/**
 * OWNER DECISION: the real phase list (the blueprint mentions a full eleven
 * phases) and its gate requirements are not decided. This small explicit
 * default exists only so a project can be executed end to end; it must be
 * replaced by an owner-approved template version before it is relied upon.
 * Gate wording is generic and states no code, permit or engineering rule.
 */
export const DEFAULT_CONSTRUCTION_TEMPLATE: ConstructionTemplate = {
  key: "apex-default",
  version: 1,
  name: "Default pool construction sequence (unapproved placeholder)",
  status: "unapproved_default",
  phases: [
    {
      key: "layout-excavation",
      name: "Layout and excavation",
      milestones: [
        {
          key: "excavation-complete",
          name: "Excavation complete",
          gates: [
            {
              key: "layout-confirmed",
              label: "Layout confirmed with customer",
              evidenceType: "sign_off",
            },
            {
              key: "excavation-inspection",
              label: "Excavation inspection passed",
              evidenceType: "inspection",
            },
          ],
        },
      ],
    },
    {
      key: "structure",
      name: "Structure",
      milestones: [
        {
          key: "structure-complete",
          name: "Structure complete",
          gates: [
            {
              key: "structure-inspection",
              label: "Structure inspection passed",
              evidenceType: "inspection",
            },
            {
              key: "structure-photos",
              label: "Structure photo reference recorded",
              evidenceType: "photo_reference",
            },
          ],
        },
      ],
    },
    {
      key: "mechanical",
      name: "Plumbing and electrical",
      milestones: [
        {
          key: "mechanical-complete",
          name: "Plumbing and electrical complete",
          gates: [
            {
              key: "mechanical-inspection",
              label: "Plumbing and electrical inspection passed",
              evidenceType: "inspection",
            },
          ],
        },
      ],
    },
    {
      key: "finishes",
      name: "Finishes",
      milestones: [
        {
          key: "finishes-complete",
          name: "Finishes complete",
          gates: [
            {
              key: "finishes-photos",
              label: "Finish photo reference recorded",
              evidenceType: "photo_reference",
            },
            {
              key: "finishes-walkthrough",
              label: "Finish walkthrough signed off",
              evidenceType: "sign_off",
            },
          ],
        },
      ],
    },
    {
      key: "handover",
      name: "Final inspection and handover",
      milestones: [
        {
          key: "handover-complete",
          name: "Final inspection and handover",
          gates: [
            {
              key: "final-inspection",
              label: "Final inspection passed",
              evidenceType: "inspection",
            },
            {
              key: "handover-sign-off",
              label: "Customer handover signed off",
              evidenceType: "sign_off",
            },
          ],
        },
      ],
    },
  ],
};

const KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Returns every problem found; an empty list means the template is usable. */
export function validateTemplate(template: ConstructionTemplate): string[] {
  const problems: string[] = [];
  if (!KEY.test(template.key)) problems.push("Template key is invalid");
  if (!Number.isInteger(template.version) || template.version < 1)
    problems.push("Template version must be a positive integer");
  if (template.phases.length === 0) problems.push("Template has no phases");
  const phaseKeys = new Set<string>();
  const milestoneKeys = new Set<string>();
  for (const phase of template.phases) {
    if (!KEY.test(phase.key) || phaseKeys.has(phase.key))
      problems.push(`Phase key "${phase.key}" is invalid or repeated`);
    phaseKeys.add(phase.key);
    if (phase.name.trim() === "")
      problems.push(`Phase ${phase.key} is unnamed`);
    if (phase.milestones.length === 0)
      problems.push(`Phase ${phase.key} has no milestones`);
    for (const milestone of phase.milestones) {
      if (!KEY.test(milestone.key) || milestoneKeys.has(milestone.key))
        problems.push(
          `Milestone key "${milestone.key}" is invalid or repeated`,
        );
      milestoneKeys.add(milestone.key);
      const gateKeys = new Set<string>();
      for (const gate of milestone.gates) {
        if (!KEY.test(gate.key) || gateKeys.has(gate.key))
          problems.push(`Gate key "${gate.key}" is invalid or repeated`);
        gateKeys.add(gate.key);
        if (gate.label.trim() === "")
          problems.push(`Gate ${gate.key} has no label`);
        if (!EVIDENCE_TYPES.includes(gate.evidenceType))
          problems.push(`Gate ${gate.key} has an unknown evidence type`);
      }
    }
  }
  return problems;
}

/** Construction records change only while the project is open for work. */
export function canMutateConstruction(status: string): boolean {
  return status === "planned" || status === "active" || status === "on_hold";
}

/** Completing, reopening and recording evidence are admin/manager actions. */
export function canManageConstruction(role: StaffRole): boolean {
  return role === "admin" || role === "manager";
}

export interface GateRecord {
  readonly id: string;
  readonly label: string;
  readonly evidenceType: EvidenceType;
  readonly required: boolean;
}
export interface EvidenceRecord {
  readonly id: string;
  readonly gateId: string | null;
  readonly supersedesId: string | null;
  readonly evidenceType: EvidenceType;
  readonly outcome: EvidenceOutcome;
}

/** The records nothing has superseded: the current word on each gate. */
export function evidenceHeads<T extends EvidenceRecord>(
  records: readonly T[],
): T[] {
  const superseded = new Set(
    records.flatMap((r) => (r.supersedesId ? [r.supersedesId] : [])),
  );
  return records.filter((r) => !superseded.has(r.id));
}

export type UnmetReason = "no_evidence" | "failed" | "wrong_type";
export interface UnmetGate {
  readonly gateId: string;
  readonly label: string;
  readonly reason: UnmetReason;
}
/**
 * A required gate is met only when its current evidence is a `passed` record of
 * the gate's evidence type. Absent evidence and failed outcomes both block.
 */
export function evaluateGates(
  gates: readonly GateRecord[],
  records: readonly EvidenceRecord[],
): { satisfied: boolean; unmet: UnmetGate[] } {
  const heads = evidenceHeads(records);
  const unmet: UnmetGate[] = [];
  for (const gate of gates) {
    if (!gate.required) continue;
    const gateHeads = heads.filter((h) => h.gateId === gate.id);
    if (gateHeads.length === 0) {
      unmet.push({ gateId: gate.id, label: gate.label, reason: "no_evidence" });
      continue;
    }
    const passing = gateHeads.some(
      (h) => h.outcome === "passed" && h.evidenceType === gate.evidenceType,
    );
    if (passing) continue;
    unmet.push({
      gateId: gate.id,
      label: gate.label,
      reason: gateHeads.some((h) => h.evidenceType !== gate.evidenceType)
        ? "wrong_type"
        : "failed",
    });
  }
  return { satisfied: unmet.length === 0, unmet };
}

export type MilestoneDecision =
  | { ok: true }
  | {
      ok: false;
      code:
        | "forbidden"
        | "project_read_only"
        | "stale"
        | "already_complete"
        | "not_complete"
        | "gates_unmet"
        | "reason_required"
        | "external_reference_exists";
      unmet?: UnmetGate[];
    };

export interface CompletionInput {
  readonly role: StaffRole;
  readonly projectStatus: string;
  readonly milestoneStatus: "planned" | "complete";
  readonly version: number;
  readonly expectedVersion: number;
  readonly gates: readonly GateRecord[];
  readonly evidence: readonly EvidenceRecord[];
}
/** Authorization first, then freshness, then state, then the readiness gates. */
export function decideMilestoneCompletion(
  input: CompletionInput,
): MilestoneDecision {
  if (!canManageConstruction(input.role))
    return { ok: false, code: "forbidden" };
  if (!canMutateConstruction(input.projectStatus))
    return { ok: false, code: "project_read_only" };
  if (input.version !== input.expectedVersion)
    return { ok: false, code: "stale" };
  if (input.milestoneStatus === "complete")
    return { ok: false, code: "already_complete" };
  const gates = evaluateGates(input.gates, input.evidence);
  if (!gates.satisfied)
    return { ok: false, code: "gates_unmet", unmet: gates.unmet };
  return { ok: true };
}

export interface ReopenInput {
  readonly role: StaffRole;
  readonly projectStatus: string;
  readonly milestoneStatus: "planned" | "complete";
  readonly version: number;
  readonly expectedVersion: number;
  readonly reason: string;
  /** True when billing eligibility derived from this milestone has an external reference. */
  readonly hasExternalReference: boolean;
}
/**
 * Reopening is a separate, audited action. It is impossible once billing
 * eligibility produced by this completion carries an external invoice or
 * payment reference: that history can no longer be unwound inside the system.
 */
export function decideMilestoneReopen(input: ReopenInput): MilestoneDecision {
  if (!canManageConstruction(input.role))
    return { ok: false, code: "forbidden" };
  if (!canMutateConstruction(input.projectStatus))
    return { ok: false, code: "project_read_only" };
  if (input.version !== input.expectedVersion)
    return { ok: false, code: "stale" };
  if (input.milestoneStatus !== "complete")
    return { ok: false, code: "not_complete" };
  if (input.reason.trim().length < 3)
    return { ok: false, code: "reason_required" };
  if (input.hasExternalReference)
    return { ok: false, code: "external_reference_exists" };
  return { ok: true };
}
