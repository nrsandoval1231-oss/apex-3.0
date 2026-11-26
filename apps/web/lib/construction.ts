import { z } from "zod";
import {
  EVIDENCE_OUTCOMES,
  EVIDENCE_TYPES,
  type EvidenceOutcome,
  type EvidenceType,
} from "../../../packages/domain/src/construction";

// Shared by the server module and the Construction panel; no server imports.
export { EVIDENCE_OUTCOMES, EVIDENCE_TYPES };
export type { EvidenceOutcome, EvidenceType };

export const evidenceTypeLabels: Record<EvidenceType, string> = {
  inspection: "Inspection",
  photo_reference: "Photo reference",
  sign_off: "Sign-off",
  document_reference: "Document reference",
  measurement: "Measurement",
  other: "Other",
};

/** Plain reference text: no links. Files are not uploaded in this slice. */
export function referenceText(value: string): boolean {
  return !/:\/\/|^\s*(www\.|javascript:|data:)/i.test(value);
}
const reference = z
  .string()
  .trim()
  .max(500)
  .refine(referenceText, "Enter reference text, not a link")
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional()
  .default(null);
const uuid = z.string().uuid();

export const templateInput = z
  .object({
    templateKey: z.string().min(1).max(64),
    templateVersion: z.number().int().positive(),
  })
  .strict();
export const gateInput = z
  .object({
    key: z
      .string()
      .trim()
      .regex(
        /^[a-z0-9][a-z0-9-]{0,63}$/,
        "Use lowercase letters, numbers and hyphens",
      ),
    label: z.string().trim().min(1).max(200),
    evidenceType: z.enum(EVIDENCE_TYPES),
  })
  .strict();
export const evidenceInput = z
  .object({
    gateId: uuid.nullable().optional().default(null),
    evidenceType: z.enum(EVIDENCE_TYPES),
    outcome: z.enum(EVIDENCE_OUTCOMES).optional(),
    description: z.string().trim().min(1).max(2000),
    reference,
    supersedesId: uuid.nullable().optional().default(null),
    idempotencyKey: uuid,
  })
  .strict();
export const completeInput = z
  .object({
    expectedVersion: z.number().int().positive(),
    idempotencyKey: uuid,
  })
  .strict();
export const reopenInput = completeInput
  .extend({ reason: z.string().trim().min(3).max(1000) })
  .strict();

export type GateState = "met" | "unmet" | "failed" | "wrong_type";
export type ConstructionGate = {
  id: string;
  key: string;
  label: string;
  evidenceType: EvidenceType;
  required: boolean;
  state: GateState;
  currentEvidenceId: string | null;
};
export type ConstructionEvidence = {
  id: string;
  milestoneId: string;
  gateId: string | null;
  evidenceType: EvidenceType;
  outcome: EvidenceOutcome;
  description: string;
  reference: string | null;
  supersedesId: string | null;
  recordedBy: string;
  recordedAt: string;
  /** False once a later record supersedes this one. */
  current: boolean;
};
export type ConstructionTransition = {
  id: string;
  milestoneId: string;
  action: "complete" | "reopen";
  actorId: string;
  occurredAt: string;
  reason: string | null;
  toVersion: number;
};
export type ConstructionMilestone = {
  id: string;
  name: string;
  status: "planned" | "complete";
  version: number;
  phaseId: string | null;
  sequence: number | null;
  plannedDate: string | null;
  completedAt: string | null;
  completedBy: string | null;
  gates: ConstructionGate[];
  /** What the server would say if completion were attempted right now. */
  blockers: string[];
};
export type ConstructionView = {
  project: { id: string; status: string };
  canManage: boolean;
  /** Construction records can change only while the project is open for work. */
  writable: boolean;
  plan: {
    templateKey: string;
    templateVersion: number;
    templateStatus: "unapproved_default" | "approved";
    appliedBy: string;
    appliedAt: string;
  } | null;
  /** Templates this server can apply, so the UI never invents a phase list. */
  templates: {
    key: string;
    version: number;
    name: string;
    status: "unapproved_default" | "approved";
    phaseCount: number;
  }[];
  phases: { id: string; key: string; name: string; sequence: number }[];
  milestones: ConstructionMilestone[];
  evidence: ConstructionEvidence[];
  transitions: ConstructionTransition[];
};
