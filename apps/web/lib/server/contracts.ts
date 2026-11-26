import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as c from "../../../../packages/database/src/schema-contracts";
import {
  ProposalInputError,
  assertProposalTransition,
  type ProposalSnapshot,
  type ProposalWorkflowState,
} from "../../../../packages/domain/src/proposal";
import {
  ACCEPTANCE_METHODS,
  SIGNER_ROLES,
  ContractRuleError,
  tryAdjustedContractTotalMinor,
  assertChangeOrderTransition,
  assertJobTransition,
  changeOrderApprovalDuties,
  type JobStatus,
  contractAcceptanceFingerprintSource,
  contractReference,
  decideContractAcceptance,
  jobReference,
  projectNameForContract,
  validateChangeOrderInput,
  type ContractAcceptanceCommand,
  type ChangeOrderStatus,
} from "../../../../packages/domain/src/contract";
import type { ProposalDocument } from "../proposal-document";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { withDatabase, type Database } from "./db";
import { sha256Hex } from "./artifact-storage";

/** Commercial records belong to administrators and managers; members receive none of them. */
function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(
      403,
      "A manager or administrator is required for contracts and jobs",
    );
}
const digest = (value: string) => sha256Hex(new TextEncoder().encode(value));
const uuid = z.string().uuid();
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(".");
    throw new OperationError(
      422,
      `Provide valid contract details${field ? ` (${field})` : ""}`,
    );
  }
  return parsed.data;
}
type Tx = Pick<Database, "select" | "insert" | "update" | "execute">;
const lockKey = (tx: Tx, tenantId: string, scope: string, key: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:${scope}:${key}`},0))`,
  );

const acceptanceInput = z
  .object({
    versionId: uuid,
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    expectedLockVersion: z.number().int().positive().optional(),
    signerName: z.string().trim().min(1).max(200),
    signerRole: z.enum(SIGNER_ROLES),
    method: z.enum(ACCEPTANCE_METHODS),
    executedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    documentReference: z.string().trim().min(1).max(500),
    notes: z.string().trim().max(4000).optional(),
    idempotencyKey: uuid,
  })
  .strict();

export type ContractDetail = Awaited<ReturnType<typeof loadContractDetail>>;

/**
 * PROPERTY SEAM (coordinator will extend after the canonical `properties` slice lands).
 * The single place where the project created from a contract inherits its canonical property link.
 * Today `leads` and `projects` carry no property reference, so the project address stays empty
 * rather than being retyped. Do not add dynamic SQL here: add the typed column on the project insert
 * in `projectValuesFromContract` and copy it from the opportunity when the schema provides it.
 */
function projectValuesFromContract(input: {
  tenantId: string;
  projectId: string;
  customerId: string;
  customerName: string;
  proposalTitle: string;
  lead: typeof s.leads.$inferSelect;
  contractNumber: string;
  proposalVersion: number;
}): typeof s.projects.$inferInsert {
  return {
    id: input.projectId,
    tenantId: input.tenantId,
    name: projectNameForContract(input.customerName, input.proposalTitle),
    customerId: input.customerId,
    // PROPERTY SEAM: address/location/property link come from the canonical property record.
    address: "",
    location: "",
    projectType: input.lead.serviceInterest.slice(0, 100),
    division: input.lead.division,
    status: "planned",
    managerId: input.lead.ownerId,
    description: `Created from executed contract ${input.contractNumber} (proposal version ${input.proposalVersion}).`,
  };
}

function constraintOf(error: unknown): string | undefined {
  for (
    let e: unknown = error, depth = 0;
    e && typeof e === "object" && depth < 5;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    if (code === "23505" && typeof constraint === "string") return constraint;
  }
  return undefined;
}

/**
 * Record that a contract was executed for the exact approved proposal version. One transaction
 * creates the Contract, its ContractAcceptance evidence, the Job and the Project, moves the proposal
 * to its terminal "contracted" state and the opportunity to won, and writes the audit events. A
 * repeat (same key, or the same evidence for the same proposal) returns the same records.
 */
export async function recordContractAcceptance(
  db: Database,
  context: Context,
  proposalId: string,
  raw: unknown,
): Promise<ContractDetail & { replayed: boolean }> {
  manager(context);
  if (!uuid.safeParse(proposalId).success)
    throw new OperationError(404, "Proposal not found");
  const input = parse(acceptanceInput, raw);
  const command: ContractAcceptanceCommand = {
    proposalId,
    versionId: input.versionId,
    contentHash: input.contentHash,
    ...(input.expectedLockVersion !== undefined
      ? { expectedLockVersion: input.expectedLockVersion }
      : {}),
    signerName: input.signerName,
    signerRole: input.signerRole,
    method: input.method,
    executedOn: input.executedOn,
    documentReference: input.documentReference,
    ...(input.notes ? { notes: input.notes } : {}),
  };
  const fingerprint = await digest(
    contractAcceptanceFingerprintSource(command),
  );
  try {
    return await db.transaction(async (tx) => {
      const t = tx as unknown as Tx & Database;
      await lockKey(
        t,
        context.tenantId,
        "contract-acceptance",
        input.idempotencyKey,
      );
      const [proposal] = await tx
        .select()
        .from(p.proposals)
        .where(
          and(
            eq(p.proposals.tenantId, context.tenantId),
            eq(p.proposals.id, proposalId),
          ),
        )
        // Serialises every concurrent acceptance of this proposal.
        .for("update");
      if (!proposal) throw new OperationError(404, "Proposal not found");
      const [receipt] = await tx
        .select({
          acceptance: c.contractAcceptances,
          proposalId: c.contracts.proposalId,
        })
        .from(c.contractAcceptances)
        .innerJoin(
          c.contracts,
          and(
            eq(c.contracts.tenantId, c.contractAcceptances.tenantId),
            eq(c.contracts.id, c.contractAcceptances.contractId),
          ),
        )
        .where(
          and(
            eq(c.contractAcceptances.tenantId, context.tenantId),
            eq(c.contractAcceptances.idempotencyKey, input.idempotencyKey),
          ),
        );
      if (
        receipt &&
        (receipt.proposalId !== proposalId ||
          receipt.acceptance.requestHash !== fingerprint)
      )
        throw new OperationError(
          409,
          "This idempotency key belongs to a different contract acceptance",
        );
      const [existing] = await tx
        .select({
          contractId: c.contracts.id,
          versionId: c.contracts.proposalVersionId,
          fingerprint: c.contractAcceptances.requestHash,
        })
        .from(c.contracts)
        .innerJoin(
          c.contractAcceptances,
          and(
            eq(c.contractAcceptances.tenantId, c.contracts.tenantId),
            eq(c.contractAcceptances.contractId, c.contracts.id),
          ),
        )
        .where(
          and(
            eq(c.contracts.tenantId, context.tenantId),
            eq(c.contracts.proposalId, proposalId),
          ),
        );
      const [version] = await tx
        .select()
        .from(p.proposalVersions)
        .where(
          and(
            eq(p.proposalVersions.tenantId, context.tenantId),
            eq(p.proposalVersions.proposalId, proposalId),
            eq(p.proposalVersions.id, input.versionId),
          ),
        );
      const [lead] = await tx
        .select()
        .from(s.leads)
        .where(
          and(
            eq(s.leads.tenantId, context.tenantId),
            eq(s.leads.id, proposal.opportunityId),
          ),
        )
        .for("update");
      if (!lead) throw new OperationError(404, "Opportunity not found");
      const document = version?.customerDocument as unknown as
        ProposalDocument | undefined;
      const decision = decideContractAcceptance({
        role: context.role,
        now: new Date().toISOString(),
        command,
        proposal: {
          status: proposal.status,
          currentVersion: proposal.currentVersion,
          lockVersion: proposal.lockVersion,
          customerId: proposal.customerId,
        },
        version: version
          ? {
              id: version.id,
              version: version.version,
              contentHash: version.contentHash,
              readiness:
                version.readiness === "ready" ? "ready" : "preliminary",
              createdAt: version.createdAt.toISOString(),
              expiresAt:
                (version.snapshot.source as unknown as ProposalSnapshot)
                  .expiresAt ?? null,
              financialAvailable:
                (version.snapshot.source as unknown as ProposalSnapshot)
                  .financial?.status === "available",
              totalMinor: document?.investment?.totalMinor ?? null,
              currency: document?.investment?.currency ?? null,
            }
          : null,
        opportunity: { stage: lead.stage, customerId: lead.customerId },
        existing: existing ?? null,
        fingerprint,
      });
      if (decision.outcome === "reject")
        throw new OperationError(decision.status, decision.message);
      if (decision.outcome === "replay")
        return {
          ...(await loadContractDetail(
            tx as unknown as Database,
            context.tenantId,
            decision.contractId,
          )),
          replayed: true,
        };
      // From here the decision is "create"; version and document are present by construction.
      const pinned = version!;
      const customerId = proposal.customerId!;
      const [customer] = await tx
        .select()
        .from(s.customers)
        .where(
          and(
            eq(s.customers.tenantId, context.tenantId),
            eq(s.customers.id, customerId),
          ),
        );
      if (!customer) throw new OperationError(404, "Customer not found");
      try {
        assertProposalTransition(
          proposal.status as ProposalWorkflowState,
          "contracted",
          {
            role: context.role,
            currentVersionId: pinned.id,
            expectedVersionId: input.versionId,
            customerAuthorized: false,
            readiness: pinned.readiness === "ready" ? "Ready" : "Preliminary",
            expiresAt: null,
            now: input.executedOn,
          },
        );
      } catch (error) {
        throw new OperationError(
          409,
          error instanceof Error ? error.message : "Transition is not allowed",
        );
      }
      const contractId = crypto.randomUUID();
      const projectId = crypto.randomUUID();
      const jobId = crypto.randomUUID();
      const contractNumber = contractReference(contractId);
      await tx.insert(s.projects).values(
        projectValuesFromContract({
          tenantId: context.tenantId,
          projectId,
          customerId,
          customerName: customer.name,
          proposalTitle: document!.title,
          lead,
          contractNumber,
          proposalVersion: pinned.version,
        }),
      );
      await tx.insert(c.contracts).values({
        id: contractId,
        tenantId: context.tenantId,
        contractNumber,
        proposalId,
        proposalVersionId: pinned.id,
        proposalContentHash: pinned.contentHash,
        proposalReadiness: pinned.readiness,
        opportunityId: proposal.opportunityId,
        customerId,
        currency: document!.investment!.currency,
        totalMinor: document!.investment!.totalMinor,
        createdBy: context.userId,
      });
      await tx.insert(c.contractAcceptances).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        contractId,
        proposalVersionId: pinned.id,
        proposalContentHash: pinned.contentHash,
        signerName: input.signerName,
        signerRole: input.signerRole,
        method: input.method,
        executedOn: input.executedOn,
        documentReference: input.documentReference,
        notes: input.notes ?? null,
        recordedBy: context.userId,
        idempotencyKey: input.idempotencyKey,
        requestHash: fingerprint,
      });
      await tx.insert(c.jobs).values({
        id: jobId,
        tenantId: context.tenantId,
        contractId,
        projectId,
        jobNumber: jobReference(jobId),
        createdBy: context.userId,
      });
      await tx
        .update(p.proposals)
        .set({ status: "contracted", lockVersion: proposal.lockVersion + 1 })
        .where(
          and(
            eq(p.proposals.tenantId, context.tenantId),
            eq(p.proposals.id, proposalId),
          ),
        );
      // The customer review link ends with the proposal; revoke any that is still open.
      await tx
        .update(p.proposalShareGrants)
        .set({
          revokedAt: sql`greatest(now(), ${p.proposalShareGrants.createdAt})`,
        })
        .where(
          and(
            eq(p.proposalShareGrants.tenantId, context.tenantId),
            eq(p.proposalShareGrants.proposalId, proposalId),
            sql`${p.proposalShareGrants.revokedAt} is null`,
          ),
        );
      await tx.insert(p.proposalEvents).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        proposalId,
        versionId: pinned.id,
        actorId: context.userId,
        eventType: "contracted",
        fromState: proposal.status,
        toState: "contracted",
        payload: {
          contentHash: pinned.contentHash,
          contractId,
          jobId,
          projectId,
          method: input.method,
          executedOn: input.executedOn,
          contractExecutionRecordedByStaff: true,
        },
        idempotencyKey: `contract-accepted:${input.idempotencyKey}`,
        requestHash: fingerprint,
      });
      if (lead.stage !== "won") {
        await tx
          .update(s.leads)
          .set({
            stage: "won",
            version: lead.version + 1,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(s.leads.tenantId, context.tenantId),
              eq(s.leads.id, lead.id),
            ),
          );
        await tx.insert(s.leadActivities).values({
          id: crypto.randomUUID(),
          tenantId: context.tenantId,
          leadId: lead.id,
          actorId: context.userId,
          eventType: "lead.won",
          summary: `Won: contract ${contractNumber} recorded for proposal version ${pinned.version}`,
          before: { stage: lead.stage },
          after: { stage: "won", contractId, jobId, projectId },
        });
      }
      await tx.insert(s.activity).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        projectId,
        actorId: context.userId,
        eventType: "project.created_from_contract",
        summary: `Project created with job ${jobReference(jobId)} from executed contract ${contractNumber} (proposal version ${pinned.version})`,
      });
      return {
        ...(await loadContractDetail(
          tx as unknown as Database,
          context.tenantId,
          contractId,
        )),
        replayed: false,
      };
    });
  } catch (error) {
    // Constraints are the last line of defence behind the row lock; never a raw 503 for a rival write.
    const constraint = constraintOf(error);
    if (constraint === "contracts_one_live_per_opportunity")
      throw new OperationError(
        409,
        "This opportunity already has a live contract. Use a change order for further scope.",
      );
    if (
      constraint === "contract_acceptances_tenant_id_idempotency_key_unique" ||
      constraint === "contracts_tenant_id_proposal_id_unique"
    )
      throw new OperationError(
        409,
        "A contract acceptance was recorded concurrently. Reload to see it.",
      );
    throw error;
  }
}

export async function loadContractDetail(
  db: Database,
  tenantId: string,
  contractId: string,
) {
  const [contract] = await db
    .select()
    .from(c.contracts)
    .where(
      and(eq(c.contracts.tenantId, tenantId), eq(c.contracts.id, contractId)),
    );
  if (!contract) throw new OperationError(404, "Contract not found");
  const [acceptance] = await db
    .select({
      row: c.contractAcceptances,
      recordedByName: s.user.name,
    })
    .from(c.contractAcceptances)
    .innerJoin(s.user, eq(s.user.id, c.contractAcceptances.recordedBy))
    .where(
      and(
        eq(c.contractAcceptances.tenantId, tenantId),
        eq(c.contractAcceptances.contractId, contractId),
      ),
    );
  const [job] = await db
    .select()
    .from(c.jobs)
    .where(
      and(eq(c.jobs.tenantId, tenantId), eq(c.jobs.contractId, contractId)),
    );
  const [project] = job
    ? await db
        .select({
          id: s.projects.id,
          name: s.projects.name,
          status: s.projects.status,
        })
        .from(s.projects)
        .where(
          and(
            eq(s.projects.tenantId, tenantId),
            eq(s.projects.id, job.projectId),
          ),
        )
    : [];
  const [proposal] = await db
    .select()
    .from(p.proposals)
    .where(
      and(
        eq(p.proposals.tenantId, tenantId),
        eq(p.proposals.id, contract.proposalId),
      ),
    );
  const [version] = await db
    .select({
      version: p.proposalVersions.version,
      document: p.proposalVersions.customerDocument,
    })
    .from(p.proposalVersions)
    .where(
      and(
        eq(p.proposalVersions.tenantId, tenantId),
        eq(p.proposalVersions.id, contract.proposalVersionId),
      ),
    );
  const [opportunity] = await db
    .select({ id: s.leads.id, name: s.leads.name, stage: s.leads.stage })
    .from(s.leads)
    .where(
      and(
        eq(s.leads.tenantId, tenantId),
        eq(s.leads.id, contract.opportunityId),
      ),
    );
  const [customer] = await db
    .select({ id: s.customers.id, name: s.customers.name })
    .from(s.customers)
    .where(
      and(
        eq(s.customers.tenantId, tenantId),
        eq(s.customers.id, contract.customerId),
      ),
    );
  const changeOrders = job
    ? await db
        .select({ row: c.changeOrders, decidedByName: s.user.name })
        .from(c.changeOrders)
        .leftJoin(s.user, eq(s.user.id, c.changeOrders.decidedBy))
        .where(
          and(
            eq(c.changeOrders.tenantId, tenantId),
            eq(c.changeOrders.jobId, job.id),
          ),
        )
        .orderBy(asc(c.changeOrders.sequence))
    : [];
  const approved = changeOrders
    .filter((co) => co.row.status === "approved")
    .map((co) => co.row.priceDeltaMinor);
  const adjusted = tryAdjustedContractTotalMinor(contract.totalMinor, approved);
  return {
    contract: {
      id: contract.id,
      contractNumber: contract.contractNumber,
      status: contract.status,
      readiness: contract.proposalReadiness,
      currency: contract.currency,
      totalMinor: contract.totalMinor,
      // Null when approved change orders put the value out of range (data from before the
      // approval-time check): reported, never thrown, so the contract can still be opened.
      adjustedTotalMinor: adjusted.ok ? adjusted.totalMinor : null,
      adjustedTotalFlag: adjusted.ok ? null : ("out-of-range" as const),
      lockVersion: contract.lockVersion,
      createdAt: contract.createdAt.toISOString(),
    },
    pinnedVersion: {
      proposalId: contract.proposalId,
      versionId: contract.proposalVersionId,
      version: version?.version ?? null,
      contentHash: contract.proposalContentHash,
      title:
        (version?.document as unknown as ProposalDocument | undefined)?.title ??
        "",
    },
    acceptance: acceptance
      ? {
          signerName: acceptance.row.signerName,
          signerRole: acceptance.row.signerRole,
          method: acceptance.row.method,
          executedOn: acceptance.row.executedOn,
          documentReference: acceptance.row.documentReference,
          notes: acceptance.row.notes,
          recordedBy: acceptance.row.recordedBy,
          recordedByName: acceptance.recordedByName,
          recordedAt: acceptance.row.recordedAt.toISOString(),
        }
      : null,
    job: job
      ? {
          id: job.id,
          jobNumber: job.jobNumber,
          status: job.status,
          projectId: job.projectId,
        }
      : null,
    project: project ?? null,
    proposal: proposal ? { id: proposal.id, status: proposal.status } : null,
    opportunity: opportunity ?? null,
    customer: customer ?? null,
    changeOrders: changeOrders.map(({ row, decidedByName }) => ({
      id: row.id,
      sequence: row.sequence,
      title: row.title,
      description: row.description,
      priceDeltaMinor: row.priceDeltaMinor,
      currency: row.currency,
      sourceReference: row.sourceReference,
      status: row.status,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      decidedBy: row.decidedBy,
      decidedByName,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decisionNote: row.decisionNote,
      selfApproved: row.selfApproved,
    })),
  };
}

const lookupInput = z
  .object({
    proposalId: uuid.optional(),
    projectId: uuid.optional(),
    opportunityId: uuid.optional(),
  })
  .strict();

/** Resolve the contract that originated a project, or belongs to a proposal or opportunity. */
export async function findContract(
  db: Database,
  context: Context,
  lookup: unknown,
): Promise<{ contract: ContractDetail | null }> {
  manager(context);
  const q = parse(lookupInput, lookup);
  if (Object.values(q).filter(Boolean).length !== 1)
    throw new OperationError(
      422,
      "Look up a contract by exactly one of proposalId, projectId or opportunityId",
    );
  const [found] = q.proposalId
    ? await db
        .select({ id: c.contracts.id })
        .from(c.contracts)
        .where(
          and(
            eq(c.contracts.tenantId, context.tenantId),
            eq(c.contracts.proposalId, q.proposalId),
          ),
        )
    : q.projectId
      ? await db
          .select({ id: c.jobs.contractId })
          .from(c.jobs)
          .where(
            and(
              eq(c.jobs.tenantId, context.tenantId),
              eq(c.jobs.projectId, q.projectId),
            ),
          )
      : await db
          .select({ id: c.contracts.id })
          .from(c.contracts)
          .where(
            and(
              eq(c.contracts.tenantId, context.tenantId),
              eq(c.contracts.opportunityId, q.opportunityId!),
            ),
          )
          .orderBy(desc(c.contracts.createdAt))
          .limit(1);
  const contractId = found?.id;
  return {
    contract: contractId
      ? await loadContractDetail(db, context.tenantId, contractId)
      : null,
  };
}

export async function getContract(
  db: Database,
  context: Context,
  id: string,
): Promise<ContractDetail> {
  manager(context);
  if (!uuid.safeParse(id).success)
    throw new OperationError(404, "Contract not found");
  return loadContractDetail(db, context.tenantId, id);
}

const changeOrderInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(4000),
    priceDeltaMinor: z.number().int(),
    sourceReference: z.string().trim().min(1).max(500),
    idempotencyKey: uuid,
  })
  .strict();

/** Propose a change order (a draft delta) against a live job. The contract is never touched. */
export async function createChangeOrder(
  db: Database,
  context: Context,
  jobId: string,
  raw: unknown,
) {
  manager(context);
  if (!uuid.safeParse(jobId).success)
    throw new OperationError(404, "Job not found");
  const input = parse(changeOrderInput, raw);
  try {
    validateChangeOrderInput(input);
  } catch (error) {
    if (error instanceof ContractRuleError)
      throw new OperationError(error.httpStatus, error.message);
    throw error;
  }
  const requestHash = await digest(
    JSON.stringify({
      jobId,
      title: input.title,
      description: input.description,
      priceDeltaMinor: input.priceDeltaMinor,
      sourceReference: input.sourceReference,
    }),
  );
  return db.transaction(async (tx) => {
    await lockKey(
      tx as unknown as Tx,
      context.tenantId,
      "change-order",
      input.idempotencyKey,
    );
    const [job] = await tx
      .select()
      .from(c.jobs)
      .where(and(eq(c.jobs.tenantId, context.tenantId), eq(c.jobs.id, jobId)))
      .for("update");
    if (!job) throw new OperationError(404, "Job not found");
    const [prior] = await tx
      .select()
      .from(c.changeOrders)
      .where(
        and(
          eq(c.changeOrders.tenantId, context.tenantId),
          eq(c.changeOrders.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (prior) {
      if (prior.requestHash !== requestHash || prior.jobId !== jobId)
        throw new OperationError(
          409,
          "This idempotency key belongs to a different change order",
        );
      return { id: prior.id, sequence: prior.sequence, replayed: true };
    }
    if (!["contracted", "in-progress", "on-hold"].includes(job.status))
      throw new OperationError(
        409,
        "Change orders can only be proposed for a live job",
      );
    const [contract] = await tx
      .select({ currency: c.contracts.currency })
      .from(c.contracts)
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.id, job.contractId),
        ),
      );
    const [last] = await tx
      .select({ sequence: c.changeOrders.sequence })
      .from(c.changeOrders)
      .where(
        and(
          eq(c.changeOrders.tenantId, context.tenantId),
          eq(c.changeOrders.jobId, jobId),
        ),
      )
      .orderBy(desc(c.changeOrders.sequence))
      .limit(1);
    const sequence = (last?.sequence ?? 0) + 1;
    const id = crypto.randomUUID();
    await tx.insert(c.changeOrders).values({
      id,
      tenantId: context.tenantId,
      jobId,
      sequence,
      title: input.title,
      description: input.description,
      priceDeltaMinor: input.priceDeltaMinor,
      currency: contract.currency,
      sourceReference: input.sourceReference,
      createdBy: context.userId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
    });
    await tx.insert(s.activity).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      projectId: job.projectId,
      actorId: context.userId,
      eventType: "change_order.proposed",
      summary: `Change order ${sequence} proposed: ${input.title}`,
    });
    return { id, sequence, replayed: false };
  });
}

const decisionInput = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().max(2000).optional(),
    // Approve a change order you proposed as the workspace owner (admin only; recorded).
    selfApproval: z.boolean().optional(),
  })
  .strict();

/** Decide a draft change order once. Repeating the same decision is a no-op that returns it. */
export async function decideChangeOrder(
  db: Database,
  context: Context,
  jobId: string,
  changeOrderId: string,
  raw: unknown,
) {
  manager(context);
  if (!uuid.safeParse(jobId).success || !uuid.safeParse(changeOrderId).success)
    throw new OperationError(404, "Change order not found");
  const input = parse(decisionInput, raw);
  const target: ChangeOrderStatus =
    input.decision === "approve" ? "approved" : "rejected";
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(c.jobs)
      .where(and(eq(c.jobs.tenantId, context.tenantId), eq(c.jobs.id, jobId)))
      .for("update");
    if (!job) throw new OperationError(404, "Change order not found");
    const [order] = await tx
      .select()
      .from(c.changeOrders)
      .where(
        and(
          eq(c.changeOrders.tenantId, context.tenantId),
          eq(c.changeOrders.jobId, jobId),
          eq(c.changeOrders.id, changeOrderId),
        ),
      )
      .for("update");
    if (!order) throw new OperationError(404, "Change order not found");
    if (order.status === target)
      return { id: order.id, status: order.status, replayed: true };
    const duties = changeOrderApprovalDuties({
      decision: input.decision,
      deciderId: context.userId,
      deciderRole: context.role,
      proposerId: order.createdBy,
      selfApproval: input.selfApproval === true,
    });
    if (!duties.ok) throw new OperationError(duties.status, duties.message);
    try {
      assertChangeOrderTransition(order.status as ChangeOrderStatus, target);
    } catch {
      throw new OperationError(
        409,
        "This change order was already decided and cannot be changed",
      );
    }
    if (!["contracted", "in-progress", "on-hold"].includes(job.status))
      throw new OperationError(
        409,
        "A change order cannot be decided for a completed or cancelled job",
      );
    if (target === "approved") {
      // Under the job row lock: the contract value including this order must stay in range.
      const [contract] = await tx
        .select({ totalMinor: c.contracts.totalMinor })
        .from(c.contracts)
        .where(
          and(
            eq(c.contracts.tenantId, context.tenantId),
            eq(c.contracts.id, job.contractId),
          ),
        );
      const approvedOrders = await tx
        .select({ delta: c.changeOrders.priceDeltaMinor })
        .from(c.changeOrders)
        .where(
          and(
            eq(c.changeOrders.tenantId, context.tenantId),
            eq(c.changeOrders.jobId, jobId),
            eq(c.changeOrders.status, "approved"),
          ),
        );
      const result = tryAdjustedContractTotalMinor(contract.totalMinor, [
        ...approvedOrders.map((row) => row.delta),
        order.priceDeltaMinor,
      ]);
      if (!result.ok)
        throw new OperationError(
          422,
          "Approving this change order would take the contract value below zero or out of the supported range. Reject it or propose a corrected one.",
        );
    }
    await tx
      .update(c.changeOrders)
      .set({
        status: target,
        decidedBy: context.userId,
        decidedAt: new Date(),
        decisionNote: input.note ?? null,
        selfApproved: duties.selfApproved,
      })
      .where(
        and(
          eq(c.changeOrders.tenantId, context.tenantId),
          eq(c.changeOrders.id, changeOrderId),
        ),
      );
    await tx.insert(s.activity).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      projectId: job.projectId,
      actorId: context.userId,
      eventType: `change_order.${target}`,
      summary: `Change order ${order.sequence} ${target}${duties.selfApproved ? " (owner exception)" : ""}: ${order.title}`,
    });
    return { id: order.id, status: target, replayed: false };
  });
}

const jobTransitionInput = z
  .object({
    to: z.enum(["in-progress", "on-hold", "completed", "cancelled"]),
    expectedLockVersion: z.number().int().positive(),
  })
  .strict();

/**
 * The only supported way to move a job through its lifecycle (construction and billing slices call
 * this rather than writing to `jobs`). Optimistic lock, legal transitions (also enforced by the
 * database), and an activity entry on the job's project. Repeating a transition that already
 * happened returns the job unchanged.
 */
export async function transitionJob(
  db: Database,
  context: Context,
  jobId: string,
  raw: unknown,
) {
  manager(context);
  if (!uuid.safeParse(jobId).success)
    throw new OperationError(404, "Job not found");
  const input = parse(jobTransitionInput, raw);
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(c.jobs)
      .where(and(eq(c.jobs.tenantId, context.tenantId), eq(c.jobs.id, jobId)))
      .for("update");
    if (!job) throw new OperationError(404, "Job not found");
    if (job.lockVersion !== input.expectedLockVersion) {
      if (job.status === input.to)
        return {
          id: job.id,
          status: job.status,
          lockVersion: job.lockVersion,
          replayed: true,
        };
      throw new OperationError(
        409,
        "This job changed. Refresh before updating its status.",
      );
    }
    try {
      assertJobTransition(job.status as JobStatus, input.to);
    } catch {
      throw new OperationError(
        409,
        `A job that is ${job.status.replaceAll("-", " ")} cannot become ${input.to.replaceAll("-", " ")}`,
      );
    }
    const [updated] = await tx
      .update(c.jobs)
      .set({
        status: input.to,
        lockVersion: job.lockVersion + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(c.jobs.tenantId, context.tenantId), eq(c.jobs.id, jobId)))
      .returning();
    await tx.insert(s.activity).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      projectId: job.projectId,
      actorId: context.userId,
      eventType: "job.status_changed",
      summary: `Job ${job.jobNumber} ${job.status} → ${input.to}`,
    });
    return {
      id: updated.id,
      status: updated.status,
      lockVersion: updated.lockVersion,
      replayed: false,
    };
  });
}

/**
 * Core modules call this before editing a project (dynamic import: contracts.ts imports operations.ts).
 * A project created from a contract keeps its customer and property, and is not cancelled while its
 * job is live; those changes go through the job's own transitions. The database enforces the same.
 */
export async function assertContractProjectEditable(
  tx: Pick<Database, "select">,
  tenantId: string,
  projectId: string,
  existing: {
    customerId: string | null;
    status: string;
    propertyId?: string | null;
  },
  next: {
    customerId?: string | null;
    status?: string;
    propertyId?: string | null;
  },
) {
  const [job] = await tx
    .select({ status: c.jobs.status, jobNumber: c.jobs.jobNumber })
    .from(c.jobs)
    .where(and(eq(c.jobs.tenantId, tenantId), eq(c.jobs.projectId, projectId)));
  if (!job) return;
  if (next.customerId !== undefined && next.customerId !== existing.customerId)
    throw new OperationError(
      409,
      `This project was created from contract job ${job.jobNumber}; its customer cannot be changed.`,
    );
  if (
    existing.propertyId &&
    next.propertyId !== undefined &&
    next.propertyId !== existing.propertyId
  )
    throw new OperationError(
      409,
      `This project was created from contract job ${job.jobNumber}; its property cannot be changed.`,
    );
  if (
    next.status === "cancelled" &&
    existing.status !== "cancelled" &&
    ["contracted", "in-progress", "on-hold"].includes(job.status)
  )
    throw new OperationError(
      409,
      `Job ${job.jobNumber} is ${job.status.replaceAll("-", " ")}. Cancel the job first; the project follows its job.`,
    );
}

/** An opportunity with a live contract cannot be marked lost or moved to another customer. */
export async function assertContractOpportunityEditable(
  tx: Pick<Database, "select">,
  tenantId: string,
  leadId: string,
  existing: { stage: string; customerId: string | null },
  next: { stage: string; customerId: string | null },
) {
  if (
    !(next.stage === "lost" && existing.stage !== "lost") &&
    next.customerId === existing.customerId
  )
    return;
  const [live] = await tx
    .select({ contractNumber: c.contracts.contractNumber })
    .from(c.contracts)
    .where(
      and(
        eq(c.contracts.tenantId, tenantId),
        eq(c.contracts.opportunityId, leadId),
        inArray(c.contracts.status, ["executed", "completed"]),
      ),
    );
  if (live)
    throw new OperationError(
      409,
      `Contract ${live.contractNumber} is recorded for this opportunity, so it cannot be marked lost or moved to another customer.`,
    );
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
export function contractErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof ContractRuleError)
    return reply(error.message, error.httpStatus);
  if (error instanceof ProposalInputError) return reply(error.message, 422);
  if (error instanceof ZodError)
    return reply("Provide valid contract details", 422);
  reportServerError(error, { route: "contracts", status: 503 });
  return reply("Contracts are unavailable. Please retry.", 503);
}
function body(request: Request) {
  return readJsonBody(request, {
    limit: 32768,
    checkContentLength: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Request is too large")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}

export type ContractRoute =
  | { kind: "record"; proposalId: string }
  | { kind: "lookup" }
  | { kind: "detail"; id: string }
  | { kind: "change-order-create"; jobId: string }
  | { kind: "change-order-decide"; jobId: string; changeOrderId: string };

export function handleContracts(request: Request, route: ContractRoute) {
  return withDatabase(async () => {
    try {
      const mutating = route.kind !== "lookup" && route.kind !== "detail";
      if (
        mutating !== (request.method === "POST") ||
        !["GET", "POST"].includes(request.method)
      )
        throw new OperationError(405, "Method not allowed");
      if (request.method !== "GET") assertSameOrigin(request);
      const { db, context } = await authorize(request);
      let data: unknown;
      let status = 200;
      switch (route.kind) {
        case "lookup":
          data = await findContract(
            db,
            context,
            Object.fromEntries(new URL(request.url).searchParams),
          );
          break;
        case "detail":
          data = await getContract(db, context, route.id);
          break;
        case "record": {
          const result = await recordContractAcceptance(
            db,
            context,
            route.proposalId,
            await body(request),
          );
          data = result;
          status = result.replayed ? 200 : 201;
          break;
        }
        case "change-order-create": {
          const result = await createChangeOrder(
            db,
            context,
            route.jobId,
            await body(request),
          );
          data = result;
          status = result.replayed ? 200 : 201;
          break;
        }
        case "change-order-decide":
          data = await decideChangeOrder(
            db,
            context,
            route.jobId,
            route.changeOrderId,
            await body(request),
          );
          break;
      }
      return Response.json(data, { status, headers: privateHeaders });
    } catch (error) {
      return contractErrorResponse(error);
    }
  });
}
