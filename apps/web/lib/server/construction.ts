import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as c from "../../../../packages/database/src/schema-construction";
import {
  DEFAULT_CONSTRUCTION_TEMPLATE,
  canManageConstruction,
  canMutateConstruction,
  decideMilestoneCompletion,
  decideMilestoneReopen,
  evaluateGates,
  evidenceHeads,
  validateTemplate,
  type ConstructionTemplate,
  type EvidenceRecord,
  type GateRecord,
  type MilestoneDecision,
} from "../../../../packages/domain/src/construction";
import { withDatabase, type Database } from "./db";
import { reportServerError } from "./observability";
import { readJsonBody } from "./http";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import {
  completeInput,
  evidenceInput,
  gateInput,
  reopenInput,
  templateInput,
  type ConstructionEvidence,
  type ConstructionGate,
  type ConstructionMilestone,
  type ConstructionView,
  type GateState,
} from "../construction";

/** An operation error that also carries machine-readable detail for the client. */
export class ConstructionError extends OperationError {
  constructor(
    status: number,
    message: string,
    public details?: unknown,
  ) {
    super(status, message);
  }
}

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Phase 2 hook. Billing eligibility derived from a milestone's completion may
 * carry an external invoice or payment reference; once it does the milestone
 * can no longer be reopened. Until billing persistence exists nothing can hold
 * such a reference, so the default answers false. The commercial-ledger billing
 * module replaces this function and the database enforces the same rule.
 */
export const constructionHooks: {
  milestoneHasExternalReference: (
    tx: Tx,
    context: Context,
    milestoneId: string,
  ) => Promise<boolean>;
} = {
  milestoneHasExternalReference: async () => false,
};

/** Templates are versioned data; only validated templates are ever offered. */
export const CONSTRUCTION_TEMPLATES: readonly ConstructionTemplate[] = [
  DEFAULT_CONSTRUCTION_TEMPLATE,
].filter((t) => validateTemplate(t).length === 0);

const uuidPattern =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
function requireId(id: string, what: string) {
  if (!uuidPattern.test(id)) throw new OperationError(404, `${what} not found`);
}
function requireManager(context: Context) {
  if (!canManageConstruction(context.role))
    throw new OperationError(
      403,
      "A project manager is required for construction changes",
    );
}
function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | {
          success: false;
          error: { issues: { path: PropertyKey[]; message: string }[] };
        };
  },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new OperationError(
      400,
      result.error.issues
        .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
        .join("; "),
    );
  return result.data;
}
async function lockKey(tx: Tx, tenantId: string, scope: string, key: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:${scope}:${key}`}, 0))`,
  );
}
async function loadProject(tx: Tx, context: Context, projectId: string) {
  const [project] = await tx
    .select()
    .from(s.projects)
    .where(
      and(
        eq(s.projects.tenantId, context.tenantId),
        eq(s.projects.id, projectId),
      ),
    )
    .for("no key update");
  if (!project) throw new OperationError(404, "Project not found");
  return project;
}
function assertOpen(status: string) {
  if (!canMutateConstruction(status))
    throw new OperationError(
      409,
      "Construction records are read-only once a project is complete, closed or cancelled",
    );
}
async function logActivity(
  tx: Tx,
  context: Context,
  projectId: string,
  eventType: string,
  summary: string,
) {
  await tx.insert(s.activity).values({
    id: crypto.randomUUID(),
    tenantId: context.tenantId,
    projectId,
    eventType,
    actorId: context.userId,
    summary,
  });
}

function toGateRecord(g: typeof c.milestoneGates.$inferSelect): GateRecord {
  return {
    id: g.id,
    label: g.label,
    evidenceType: g.evidenceType as GateRecord["evidenceType"],
    required: g.required,
  };
}
function toEvidenceRecord(
  e: typeof c.milestoneEvidence.$inferSelect,
): EvidenceRecord {
  return {
    id: e.id,
    gateId: e.gateId,
    supersedesId: e.supersedesId,
    evidenceType: e.evidenceType as EvidenceRecord["evidenceType"],
    outcome: e.outcome as EvidenceRecord["outcome"],
  };
}

export async function getConstructionView(
  db: Database,
  context: Context,
  projectId: string,
): Promise<ConstructionView> {
  requireId(projectId, "Project");
  const tenant = context.tenantId;
  const [project] = await db
    .select({ id: s.projects.id, status: s.projects.status })
    .from(s.projects)
    .where(and(eq(s.projects.tenantId, tenant), eq(s.projects.id, projectId)));
  if (!project) throw new OperationError(404, "Project not found");
  const [plan, phases, milestones, gates, evidence, transitions] =
    await Promise.all([
      db
        .select()
        .from(c.constructionPlans)
        .where(
          and(
            eq(c.constructionPlans.tenantId, tenant),
            eq(c.constructionPlans.projectId, projectId),
          ),
        ),
      db
        .select()
        .from(c.constructionPhases)
        .where(
          and(
            eq(c.constructionPhases.tenantId, tenant),
            eq(c.constructionPhases.projectId, projectId),
          ),
        )
        .orderBy(asc(c.constructionPhases.sequence)),
      db
        .select()
        .from(s.milestones)
        .where(
          and(
            eq(s.milestones.tenantId, tenant),
            eq(s.milestones.projectId, projectId),
          ),
        ),
      db
        .select()
        .from(c.milestoneGates)
        .where(
          and(
            eq(c.milestoneGates.tenantId, tenant),
            eq(c.milestoneGates.projectId, projectId),
          ),
        ),
      db
        .select()
        .from(c.milestoneEvidence)
        .where(
          and(
            eq(c.milestoneEvidence.tenantId, tenant),
            eq(c.milestoneEvidence.projectId, projectId),
          ),
        )
        .orderBy(asc(c.milestoneEvidence.recordedAt)),
      db
        .select()
        .from(c.milestoneTransitions)
        .where(
          and(
            eq(c.milestoneTransitions.tenantId, tenant),
            eq(c.milestoneTransitions.projectId, projectId),
          ),
        )
        .orderBy(asc(c.milestoneTransitions.occurredAt)),
    ]);
  const superseded = new Set(
    evidence.flatMap((e) => (e.supersedesId ? [e.supersedesId] : [])),
  );
  const phaseOrder = new Map(phases.map((p) => [p.id, p.sequence]));
  const orderedMilestones = [...milestones].sort(
    (a, b) =>
      (a.phaseId ? (phaseOrder.get(a.phaseId) ?? 999) : 1000) -
        (b.phaseId ? (phaseOrder.get(b.phaseId) ?? 999) : 1000) ||
      (a.sequence ?? 0) - (b.sequence ?? 0) ||
      (a.plannedDate ?? "9999").localeCompare(b.plannedDate ?? "9999") ||
      a.name.localeCompare(b.name),
  );
  const view: ConstructionMilestone[] = orderedMilestones.map((m) => {
    const mGates = gates
      .filter((g) => g.milestoneId === m.id)
      .sort((a, b) => a.sequence - b.sequence);
    const mEvidence = evidence.filter((e) => e.milestoneId === m.id);
    const records = mEvidence.map(toEvidenceRecord);
    const heads = evidenceHeads(records);
    const gateViews: ConstructionGate[] = mGates.map((g) => {
      const single = evaluateGates([toGateRecord(g)], records);
      const reason = single.unmet[0]?.reason;
      const state: GateState = single.satisfied
        ? "met"
        : reason === "failed" || reason === "wrong_type"
          ? reason
          : "unmet";
      return {
        id: g.id,
        key: g.key,
        label: g.label,
        evidenceType: g.evidenceType as GateRecord["evidenceType"],
        required: g.required,
        state,
        currentEvidenceId: heads.find((h) => h.gateId === g.id)?.id ?? null,
      };
    });
    return {
      id: m.id,
      name: m.name,
      status: m.status as "planned" | "complete",
      version: m.version,
      phaseId: m.phaseId,
      sequence: m.sequence,
      plannedDate: m.plannedDate,
      completedAt: m.completedAt?.toISOString() ?? null,
      completedBy: m.completedBy,
      gates: gateViews,
      blockers: evaluateGates(mGates.map(toGateRecord), records).unmet.map(
        (u) => u.label,
      ),
    };
  });
  const evidenceView: ConstructionEvidence[] = evidence.map((e) => ({
    id: e.id,
    milestoneId: e.milestoneId,
    gateId: e.gateId,
    evidenceType: e.evidenceType as ConstructionEvidence["evidenceType"],
    outcome: e.outcome as ConstructionEvidence["outcome"],
    description: e.description,
    reference: e.reference,
    supersedesId: e.supersedesId,
    recordedBy: e.recordedBy,
    recordedAt: e.recordedAt.toISOString(),
    current: !superseded.has(e.id),
  }));
  return {
    project,
    canManage: canManageConstruction(context.role),
    writable: canMutateConstruction(project.status),
    plan: plan[0]
      ? {
          templateKey: plan[0].templateKey,
          templateVersion: plan[0].templateVersion,
          templateStatus: plan[0].templateStatus as
            "unapproved_default" | "approved",
          appliedBy: plan[0].appliedBy,
          appliedAt: plan[0].appliedAt.toISOString(),
        }
      : null,
    templates: CONSTRUCTION_TEMPLATES.map((t) => ({
      key: t.key,
      version: t.version,
      name: t.name,
      status: t.status,
      phaseCount: t.phases.length,
    })),
    phases: phases.map((p) => ({
      id: p.id,
      key: p.phaseKey,
      name: p.name,
      sequence: p.sequence,
    })),
    milestones: view,
    evidence: evidenceView,
    transitions: transitions.map((t) => ({
      id: t.id,
      milestoneId: t.milestoneId,
      action: t.action as "complete" | "reopen",
      actorId: t.actorId,
      occurredAt: t.occurredAt.toISOString(),
      reason: t.reason,
      toVersion: t.toVersion,
    })),
  };
}

/**
 * Applies a versioned template to a project, creating its phases, milestones
 * and gates. One plan per project; a repeat of the same request returns the
 * existing plan, and a different template is refused rather than merged.
 */
export async function applyConstructionTemplate(
  db: Database,
  context: Context,
  projectId: string,
  body: unknown,
) {
  requireManager(context);
  requireId(projectId, "Project");
  const input = parse(templateInput, body);
  const template = CONSTRUCTION_TEMPLATES.find(
    (t) => t.key === input.templateKey && t.version === input.templateVersion,
  );
  if (!template) throw new OperationError(404, "Template not found");
  return db.transaction(async (tx) => {
    const project = await loadProject(tx, context, projectId);
    await lockKey(tx, context.tenantId, "plan", projectId);
    const [existing] = await tx
      .select()
      .from(c.constructionPlans)
      .where(
        and(
          eq(c.constructionPlans.tenantId, context.tenantId),
          eq(c.constructionPlans.projectId, projectId),
        ),
      );
    if (existing) {
      if (
        existing.templateKey === template.key &&
        existing.templateVersion === template.version
      )
        return { id: existing.id, replayed: true };
      throw new OperationError(
        409,
        "This project already has a different construction template applied",
      );
    }
    assertOpen(project.status);
    const planId = crypto.randomUUID();
    await tx.insert(c.constructionPlans).values({
      id: planId,
      tenantId: context.tenantId,
      projectId,
      templateKey: template.key,
      templateVersion: template.version,
      templateStatus: template.status,
      appliedBy: context.userId,
    });
    let milestoneCount = 0;
    for (const [phaseIndex, phase] of template.phases.entries()) {
      const phaseId = crypto.randomUUID();
      await tx.insert(c.constructionPhases).values({
        id: phaseId,
        tenantId: context.tenantId,
        projectId,
        phaseKey: phase.key,
        name: phase.name,
        sequence: phaseIndex + 1,
      });
      for (const [index, milestone] of phase.milestones.entries()) {
        const milestoneId = crypto.randomUUID();
        milestoneCount += 1;
        await tx.insert(s.milestones).values({
          id: milestoneId,
          tenantId: context.tenantId,
          projectId,
          name: milestone.name,
          phaseId,
          sequence: index + 1,
          templateKey: milestone.key,
        });
        if (milestone.gates.length)
          await tx.insert(c.milestoneGates).values(
            milestone.gates.map((g, gateIndex) => ({
              id: crypto.randomUUID(),
              sequence: gateIndex + 1,
              tenantId: context.tenantId,
              projectId,
              milestoneId,
              key: g.key,
              label: g.label,
              evidenceType: g.evidenceType,
              createdBy: context.userId,
            })),
          );
      }
    }
    await logActivity(
      tx,
      context,
      projectId,
      "construction.plan_applied",
      `Applied construction template “${template.name}” v${template.version} (${template.phases.length} phases, ${milestoneCount} milestones)${template.status === "unapproved_default" ? " — placeholder awaiting owner approval" : ""}`,
    );
    return { id: planId, replayed: false };
  });
}

async function loadMilestone(tx: Tx, context: Context, milestoneId: string) {
  requireId(milestoneId, "Milestone");
  const [milestone] = await tx
    .select()
    .from(s.milestones)
    .where(
      and(
        eq(s.milestones.tenantId, context.tenantId),
        eq(s.milestones.id, milestoneId),
      ),
    )
    .for("update");
  if (!milestone) throw new OperationError(404, "Milestone not found");
  return milestone;
}

/** Adds a required evidence item to a milestone that is not complete yet. */
export async function addGate(
  db: Database,
  context: Context,
  milestoneId: string,
  body: unknown,
) {
  requireManager(context);
  requireId(milestoneId, "Milestone");
  const input = parse(gateInput, body);
  return db.transaction(async (tx) => {
    const milestone = await loadMilestone(tx, context, milestoneId);
    const project = await loadProject(tx, context, milestone.projectId);
    assertOpen(project.status);
    if (milestone.status !== "planned")
      throw new OperationError(
        409,
        "Reopen the milestone before adding a requirement",
      );
    const [clash] = await tx
      .select({ id: c.milestoneGates.id })
      .from(c.milestoneGates)
      .where(
        and(
          eq(c.milestoneGates.tenantId, context.tenantId),
          eq(c.milestoneGates.milestoneId, milestoneId),
          eq(c.milestoneGates.key, input.key),
        ),
      );
    if (clash)
      throw new OperationError(
        409,
        "This milestone already has that requirement key",
      );
    const id = crypto.randomUUID();
    const [last] = await tx
      .select({ sequence: c.milestoneGates.sequence })
      .from(c.milestoneGates)
      .where(
        and(
          eq(c.milestoneGates.tenantId, context.tenantId),
          eq(c.milestoneGates.milestoneId, milestoneId),
        ),
      )
      .orderBy(desc(c.milestoneGates.sequence))
      .limit(1);
    await tx.insert(c.milestoneGates).values({
      id,
      tenantId: context.tenantId,
      projectId: milestone.projectId,
      milestoneId,
      sequence: (last?.sequence ?? 0) + 1,
      key: input.key,
      label: input.label,
      evidenceType: input.evidenceType,
      createdBy: context.userId,
    });
    await logActivity(
      tx,
      context,
      milestone.projectId,
      "gate.added",
      `Added requirement “${input.label}” to milestone “${milestone.name}”`,
    );
    return { id };
  });
}

/**
 * Records one evidence item. A gate's first record supersedes nothing; each
 * later record supersedes the gate's current one, so history is never edited.
 * The idempotency key makes a retried request return the original record.
 */
export async function recordEvidence(
  db: Database,
  context: Context,
  milestoneId: string,
  body: unknown,
) {
  requireManager(context);
  requireId(milestoneId, "Milestone");
  const input = parse(evidenceInput, body);
  return db.transaction(async (tx) => {
    await lockKey(tx, context.tenantId, "evidence", input.idempotencyKey);
    const [replay] = await tx
      .select()
      .from(c.milestoneEvidence)
      .where(
        and(
          eq(c.milestoneEvidence.tenantId, context.tenantId),
          eq(c.milestoneEvidence.idempotencyKey, input.idempotencyKey),
        ),
      );
    const outcomeFor = (hasGate: boolean) =>
      hasGate ? input.outcome : (input.outcome ?? "noted");
    if (replay) {
      const same =
        replay.milestoneId === milestoneId &&
        replay.gateId === input.gateId &&
        replay.evidenceType === input.evidenceType &&
        replay.outcome === outcomeFor(input.gateId !== null) &&
        replay.description === input.description &&
        replay.reference === input.reference &&
        replay.supersedesId === input.supersedesId;
      if (!same)
        throw new OperationError(
          409,
          "This idempotency key was already used for different evidence",
        );
      return { id: replay.id, replayed: true };
    }
    const milestone = await loadMilestone(tx, context, milestoneId);
    const project = await loadProject(tx, context, milestone.projectId);
    assertOpen(project.status);
    if (milestone.status !== "planned")
      throw new OperationError(
        409,
        "Evidence cannot be recorded on a completed milestone; reopen it first",
      );
    let outcome: EvidenceRecord["outcome"];
    if (input.gateId) {
      const [gate] = await tx
        .select()
        .from(c.milestoneGates)
        .where(
          and(
            eq(c.milestoneGates.tenantId, context.tenantId),
            eq(c.milestoneGates.milestoneId, milestoneId),
            eq(c.milestoneGates.id, input.gateId),
          ),
        );
      if (!gate) throw new OperationError(404, "Requirement not found");
      if (gate.evidenceType !== input.evidenceType)
        throw new OperationError(
          400,
          `This requirement needs ${gate.evidenceType.replaceAll("_", " ")} evidence`,
        );
      if (input.outcome !== "passed" && input.outcome !== "failed")
        throw new OperationError(
          400,
          "Record whether the requirement passed or failed",
        );
      outcome = input.outcome;
      const records = (
        await tx
          .select()
          .from(c.milestoneEvidence)
          .where(
            and(
              eq(c.milestoneEvidence.tenantId, context.tenantId),
              eq(c.milestoneEvidence.gateId, input.gateId),
            ),
          )
      ).map(toEvidenceRecord);
      const head = evidenceHeads(records)[0]?.id ?? null;
      if (input.supersedesId !== head)
        throw new OperationError(
          409,
          "This requirement's evidence changed. Refresh before saving.",
        );
    } else {
      if (input.outcome && input.outcome !== "noted")
        throw new OperationError(
          400,
          "Supporting evidence outside a requirement is recorded as noted",
        );
      outcome = "noted";
      if (input.supersedesId) {
        const [target] = await tx
          .select()
          .from(c.milestoneEvidence)
          .where(
            and(
              eq(c.milestoneEvidence.tenantId, context.tenantId),
              eq(c.milestoneEvidence.milestoneId, milestoneId),
              eq(c.milestoneEvidence.id, input.supersedesId),
            ),
          );
        if (!target || target.gateId !== null)
          throw new OperationError(400, "Record to supersede not found");
        const [already] = await tx
          .select({ id: c.milestoneEvidence.id })
          .from(c.milestoneEvidence)
          .where(
            and(
              eq(c.milestoneEvidence.tenantId, context.tenantId),
              eq(c.milestoneEvidence.supersedesId, input.supersedesId),
            ),
          );
        if (already)
          throw new OperationError(
            409,
            "That record was already superseded. Refresh before saving.",
          );
      }
    }
    const id = crypto.randomUUID();
    await tx.insert(c.milestoneEvidence).values({
      id,
      tenantId: context.tenantId,
      projectId: milestone.projectId,
      milestoneId,
      gateId: input.gateId,
      evidenceType: input.evidenceType,
      outcome,
      description: input.description,
      reference: input.reference,
      supersedesId: input.supersedesId,
      recordedBy: context.userId,
      idempotencyKey: input.idempotencyKey,
    });
    await logActivity(
      tx,
      context,
      milestone.projectId,
      "evidence.recorded",
      `Recorded ${input.evidenceType.replaceAll("_", " ")} evidence (${outcome}) on milestone “${milestone.name}”${input.supersedesId ? " — supersedes an earlier record" : ""}`,
    );
    return { id, replayed: false };
  });
}

function decisionError(decision: Exclude<MilestoneDecision, { ok: true }>) {
  switch (decision.code) {
    case "forbidden":
      return new ConstructionError(
        403,
        "A project manager is required for construction changes",
      );
    case "project_read_only":
      return new ConstructionError(
        409,
        "Construction records are read-only once a project is complete, closed or cancelled",
      );
    case "stale":
      return new ConstructionError(
        409,
        "This milestone changed. Refresh before saving.",
      );
    case "already_complete":
      return new ConstructionError(409, "This milestone is already complete");
    case "not_complete":
      return new ConstructionError(409, "This milestone is not complete");
    case "gates_unmet":
      return new ConstructionError(
        422,
        `Required evidence is missing: ${decision.unmet?.map((u) => u.label).join("; ")}`,
        { unmet: decision.unmet },
      );
    case "reason_required":
      return new ConstructionError(
        400,
        "Give a reason of at least 3 characters",
      );
    case "external_reference_exists":
      return new ConstructionError(
        409,
        "This milestone produced billing that already has an external invoice or payment reference, so it can no longer be reopened",
      );
  }
}

async function loadGatesAndEvidence(
  tx: Tx,
  context: Context,
  milestoneId: string,
) {
  const [gates, evidence] = await Promise.all([
    tx
      .select()
      .from(c.milestoneGates)
      .where(
        and(
          eq(c.milestoneGates.tenantId, context.tenantId),
          eq(c.milestoneGates.milestoneId, milestoneId),
        ),
      ),
    tx
      .select()
      .from(c.milestoneEvidence)
      .where(
        and(
          eq(c.milestoneEvidence.tenantId, context.tenantId),
          eq(c.milestoneEvidence.milestoneId, milestoneId),
        ),
      ),
  ]);
  return {
    gates: gates.map(toGateRecord),
    evidence: evidence.map(toEvidenceRecord),
  };
}

async function replayTransition(
  tx: Tx,
  context: Context,
  milestoneId: string,
  action: "complete" | "reopen",
  key: string,
) {
  await lockKey(tx, context.tenantId, "transition", key);
  const [existing] = await tx
    .select()
    .from(c.milestoneTransitions)
    .where(
      and(
        eq(c.milestoneTransitions.tenantId, context.tenantId),
        eq(c.milestoneTransitions.idempotencyKey, key),
      ),
    );
  if (!existing) return null;
  if (existing.milestoneId !== milestoneId || existing.action !== action)
    throw new OperationError(
      409,
      "This idempotency key was already used for a different command",
    );
  return {
    id: existing.id,
    status: action === "complete" ? "complete" : "planned",
    version: existing.toVersion,
    replayed: true,
  };
}

/**
 * Authorized completion: admin/manager only, against the version the caller
 * saw, with every required gate currently passed. The transition record keeps
 * the exact evidence that justified it. A retry with the same key returns the
 * original result instead of failing as stale.
 */
export async function completeMilestone(
  db: Database,
  context: Context,
  milestoneId: string,
  body: unknown,
) {
  requireManager(context);
  requireId(milestoneId, "Milestone");
  const input = parse(completeInput, body);
  return db.transaction(async (tx) => {
    const replay = await replayTransition(
      tx,
      context,
      milestoneId,
      "complete",
      input.idempotencyKey,
    );
    if (replay) return replay;
    const milestone = await loadMilestone(tx, context, milestoneId);
    const project = await loadProject(tx, context, milestone.projectId);
    const { gates, evidence } = await loadGatesAndEvidence(
      tx,
      context,
      milestoneId,
    );
    const decision = decideMilestoneCompletion({
      role: context.role,
      projectStatus: project.status,
      milestoneStatus: milestone.status as "planned" | "complete",
      version: milestone.version,
      expectedVersion: input.expectedVersion,
      gates,
      evidence,
    });
    if (!decision.ok) throw decisionError(decision);
    const basis = evidenceHeads(evidence)
      .filter((e) => e.gateId !== null)
      .map((e) => e.id);
    const transitionId = crypto.randomUUID();
    const version = milestone.version + 1;
    await tx.insert(c.milestoneTransitions).values({
      id: transitionId,
      tenantId: context.tenantId,
      projectId: milestone.projectId,
      milestoneId,
      action: "complete",
      fromVersion: milestone.version,
      toVersion: version,
      actorId: context.userId,
      evidenceBasis: basis,
      idempotencyKey: input.idempotencyKey,
    });
    await tx
      .update(s.milestones)
      .set({
        status: "complete",
        completedAt: new Date(),
        completedBy: context.userId,
        version,
      })
      .where(
        and(
          eq(s.milestones.tenantId, context.tenantId),
          eq(s.milestones.id, milestoneId),
        ),
      );
    await logActivity(
      tx,
      context,
      milestone.projectId,
      "milestone.completed",
      `Completed milestone “${milestone.name}” with ${basis.length} required evidence record${basis.length === 1 ? "" : "s"}`,
    );
    return { id: transitionId, status: "complete", version, replayed: false };
  });
}

/**
 * Reopening is a separate, audited decision with a stated reason. It is
 * refused once billing derived from the completion holds an external
 * reference (see constructionHooks).
 */
export async function reopenMilestone(
  db: Database,
  context: Context,
  milestoneId: string,
  body: unknown,
) {
  requireManager(context);
  requireId(milestoneId, "Milestone");
  const input = parse(reopenInput, body);
  return db.transaction(async (tx) => {
    const replay = await replayTransition(
      tx,
      context,
      milestoneId,
      "reopen",
      input.idempotencyKey,
    );
    if (replay) return replay;
    const milestone = await loadMilestone(tx, context, milestoneId);
    const project = await loadProject(tx, context, milestone.projectId);
    const decision = decideMilestoneReopen({
      role: context.role,
      projectStatus: project.status,
      milestoneStatus: milestone.status as "planned" | "complete",
      version: milestone.version,
      expectedVersion: input.expectedVersion,
      reason: input.reason,
      hasExternalReference:
        await constructionHooks.milestoneHasExternalReference(
          tx,
          context,
          milestoneId,
        ),
    });
    if (!decision.ok) throw decisionError(decision);
    const transitionId = crypto.randomUUID();
    const version = milestone.version + 1;
    await tx.insert(c.milestoneTransitions).values({
      id: transitionId,
      tenantId: context.tenantId,
      projectId: milestone.projectId,
      milestoneId,
      action: "reopen",
      fromVersion: milestone.version,
      toVersion: version,
      actorId: context.userId,
      reason: input.reason,
      idempotencyKey: input.idempotencyKey,
    });
    await tx
      .update(s.milestones)
      .set({ status: "planned", completedAt: null, completedBy: null, version })
      .where(
        and(
          eq(s.milestones.tenantId, context.tenantId),
          eq(s.milestones.id, milestoneId),
        ),
      );
    await logActivity(
      tx,
      context,
      milestone.projectId,
      "milestone.reopened",
      `Reopened milestone “${milestone.name}” — ${input.reason}`,
    );
    return { id: transitionId, status: "planned", version, replayed: false };
  });
}

export type ConstructionRoute =
  "view" | "apply" | "gate" | "evidence" | "complete" | "reopen";

async function handleRequest(
  request: Request,
  route: ConstructionRoute,
  id: string,
) {
  try {
    if (request.method !== "GET") assertSameOrigin(request);
    const { db, context } = await authorize(request);
    const headers = { "Cache-Control": "private, no-store" };
    if (route === "view" && request.method === "GET")
      return Response.json(await getConstructionView(db, context, id), {
        headers,
      });
    const body = await readJsonBody(request, {
      limit: 16384,
      checkContentLength: true,
      requireJsonContentType: false,
      fail: (failure) =>
        failure === "too-large"
          ? new OperationError(413, "Request is too large")
          : new OperationError(400, "Invalid JSON"),
    });
    const run = {
      apply: () => applyConstructionTemplate(db, context, id, body),
      gate: () => addGate(db, context, id, body),
      evidence: () => recordEvidence(db, context, id, body),
      complete: () => completeMilestone(db, context, id, body),
      reopen: () => reopenMilestone(db, context, id, body),
    }[route as Exclude<ConstructionRoute, "view">];
    if (!run) throw new OperationError(405, "Method not allowed");
    const result = await run();
    const replayed = "replayed" in result && result.replayed === true;
    return Response.json(result, { status: replayed ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof OperationError)
      return Response.json(
        {
          error: error.message,
          ...(error instanceof ConstructionError && error.details
            ? { details: error.details }
            : {}),
        },
        { status: error.status, headers: { "Cache-Control": "no-store" } },
      );
    reportServerError(error, { route: "construction", status: 503 });
    return Response.json(
      { error: "Construction records are unavailable. Please retry." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export function handleConstruction(
  request: Request,
  route: ConstructionRoute,
  id: string,
) {
  return withDatabase(() => handleRequest(request, route, id));
}
