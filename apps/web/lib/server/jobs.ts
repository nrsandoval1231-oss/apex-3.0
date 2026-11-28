/**
 * Jobs are the operational child of an executed contract. This module is the
 * only place that creates them, so a contract can never produce two jobs or two
 * projects. Rules (which contract states may create a job, which status moves
 * are legal, the stable idempotency key) live in the pure domain module; this
 * file only loads tenant-scoped rows, writes them in one transaction and maps
 * failures to HTTP responses.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as c from "../../../../packages/database/src/schema-contracts";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import {
  assertJobTransition,
  jobIdempotencyKey,
  planJobFromContract,
  JobError,
  type ContractForJob,
  type JobStatus,
} from "../../../../packages/domain/src/job";
import type { Currency } from "../../../../packages/domain/src/proposal";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { withDatabase, type Database } from "./db";

/** The executor handed to a `db.transaction` callback (including savepoints). */
export type JobTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

/** Deliberate request rejection; never a generic RangeError. */
export class JobRequestError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "JobRequestError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const JOB_STATUSES = [
  "pending-schedule",
  "scheduled",
  "in-progress",
  "on-hold",
  "substantially-complete",
  "closed",
  "cancelled",
] as const;

const transitionRequest = z
  .object({
    action: z.literal("transition"),
    to: z.enum(JOB_STATUSES),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(403, "A manager is required to change a job");
}

function parse<T>(
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new JobRequestError("Provide valid job details");
  return parsed.data;
}

function requestBody(request: Request) {
  return readJsonBody(request, {
    limit: 16 * 1024,
    checkContentLength: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Job input exceeds 16 KiB")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}

interface SnapshotSite {
  readonly propertyId: string | null;
  readonly label: string;
  readonly address: string;
  readonly customerId: string | null;
  readonly customerName: string;
}

/** Reads the frozen snapshot defensively: old versions predate properties. */
function snapshotSite(snapshot: Record<string, unknown>): SnapshotSite {
  const customer = snapshot.customer;
  const customerRecord =
    customer && typeof customer === "object" && !Array.isArray(customer)
      ? (customer as { id?: unknown; name?: unknown })
      : undefined;
  const customerName =
    typeof customerRecord?.name === "string" ? customerRecord.name.trim() : "";
  const customerId =
    typeof customerRecord?.id === "string" && customerRecord.id.trim()
      ? customerRecord.id
      : null;
  const site = snapshot.site;
  if (!site || typeof site !== "object" || Array.isArray(site))
    return {
      propertyId: null,
      label: "",
      address: "",
      customerId,
      customerName,
    };
  const value = site as {
    propertyId?: unknown;
    label?: unknown;
    address?: unknown;
  };
  return {
    propertyId:
      typeof value.propertyId === "string" && value.propertyId.trim()
        ? value.propertyId
        : null,
    label: typeof value.label === "string" ? value.label.trim() : "",
    address: typeof value.address === "string" ? value.address.trim() : "",
    customerId,
    customerName,
  };
}
/** Stable, human-readable project name from the frozen customer / site label. */
function projectName(site: SnapshotSite, contractId: string): string {
  if (site.label && site.customerName)
    return `${site.label} — ${site.customerName}`;
  if (site.label) return site.label;
  if (site.customerName) return `${site.customerName} pool project`;
  return `Contract ${contractId}`;
}

const JOB_UNIQUE_CONSTRAINTS = new Set([
  "jobs_tenant_id_contract_id_unique",
  "jobs_tenant_id_idempotency_key_unique",
  "jobs_tenant_id_project_id_unique",
  "jobs_tenant_id_id_unique",
]);

/** True only for a unique violation raised by the jobs table itself. */
function isJobsUniqueViolation(error: unknown) {
  for (
    let e: unknown = error, depth = 0;
    e && typeof e === "object" && depth < 5;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    const { code, constraint } = e as {
      code?: unknown;
      constraint?: unknown;
    };
    if (
      code === "23505" &&
      typeof constraint === "string" &&
      JOB_UNIQUE_CONSTRAINTS.has(constraint)
    )
      return true;
  }
  return false;
}

export interface JobView {
  readonly id: string;
  readonly contractId: string;
  readonly proposalId: string;
  readonly versionId: string;
  readonly status: JobStatus;
  readonly customerId: string;
  readonly propertyId: string | null;
  readonly contractTotalMinor: number;
  readonly currency: Currency;
  readonly createdAt: string;
  readonly lockVersion: number;
  readonly contract: {
    readonly state: string;
    readonly totalMinor: number;
    readonly currency: Currency;
  };
  readonly project: { readonly id: string; readonly name: string };
}

type Reader = Pick<Database, "select">;

async function loadJobDetail(
  reader: Reader,
  tenantId: string,
  jobId: string,
): Promise<JobView | undefined> {
  const [row] = await reader
    .select({
      id: c.jobs.id,
      contractId: c.jobs.contractId,
      proposalId: c.jobs.proposalId,
      versionId: c.jobs.versionId,
      customerId: c.jobs.customerId,
      propertyId: c.jobs.propertyId,
      projectId: c.jobs.projectId,
      status: c.jobs.status,
      contractTotalMinor: c.jobs.contractTotalMinor,
      currency: c.jobs.currency,
      createdAt: c.jobs.createdAt,
      lockVersion: c.jobs.lockVersion,
      contractState: c.contracts.state,
      contractTotal: c.contracts.totalMinor,
      contractCurrency: c.contracts.currency,
      projectName: s.projects.name,
    })
    .from(c.jobs)
    .innerJoin(
      c.contracts,
      and(
        eq(c.contracts.tenantId, c.jobs.tenantId),
        eq(c.contracts.id, c.jobs.contractId),
      ),
    )
    .innerJoin(
      s.projects,
      and(
        eq(s.projects.tenantId, c.jobs.tenantId),
        eq(s.projects.id, c.jobs.projectId),
      ),
    )
    .where(and(eq(c.jobs.tenantId, tenantId), eq(c.jobs.id, jobId)));
  return row ? toView(row) : undefined;
}

function toView(row: {
  id: string;
  contractId: string;
  proposalId: string;
  versionId: string;
  customerId: string;
  propertyId: string | null;
  projectId: string;
  status: string;
  contractTotalMinor: number;
  currency: string;
  createdAt: Date;
  lockVersion: number;
  contractState: string;
  contractTotal: number;
  contractCurrency: string;
  projectName: string;
}): JobView {
  return {
    id: row.id,
    contractId: row.contractId,
    proposalId: row.proposalId,
    versionId: row.versionId,
    status: row.status as JobStatus,
    customerId: row.customerId,
    propertyId: row.propertyId,
    contractTotalMinor: row.contractTotalMinor,
    currency: row.currency as Currency,
    createdAt: row.createdAt.toISOString(),
    lockVersion: row.lockVersion,
    contract: {
      state: row.contractState,
      totalMinor: row.contractTotal,
      currency: row.contractCurrency as Currency,
    },
    project: { id: row.projectId, name: row.projectName },
  };
}

/**
 * Creates (or returns) the single job for an executed contract. Must be called
 * with the transaction that executes the contract: the job and its project
 * commit with the execution, or not at all.
 *
 * The contract row is locked FOR UPDATE, so concurrent calls for the same
 * contract serialize; the losing call observes the committed job and returns it.
 * The insert additionally runs in a savepoint so a unique violation on
 * (tenant, contract) can be rolled back and resolved to the existing job, never
 * to a second job or an orphan project.
 */
export async function ensureJobForContract(
  tx: JobTransaction,
  context: Context,
  contractId: string,
): Promise<{ jobId: string; projectId: string; created: boolean }> {
  if (!UUID.test(contractId))
    throw new OperationError(404, "Contract not found");

  const [contract] = await tx
    .select()
    .from(c.contracts)
    .where(
      and(
        eq(c.contracts.tenantId, context.tenantId),
        eq(c.contracts.id, contractId),
      ),
    )
    .for("update");
  if (!contract) throw new OperationError(404, "Contract not found");

  const [proposal] = await tx
    .select({
      customerId: p.proposals.customerId,
      snapshot: p.proposalVersions.snapshot,
    })
    .from(p.proposals)
    .innerJoin(
      p.proposalVersions,
      and(
        eq(p.proposalVersions.tenantId, p.proposals.tenantId),
        eq(p.proposalVersions.proposalId, p.proposals.id),
        eq(p.proposalVersions.id, contract.versionId),
      ),
    )
    .where(
      and(
        eq(p.proposals.tenantId, context.tenantId),
        eq(p.proposals.id, contract.proposalId),
      ),
    );
  if (!proposal) throw new OperationError(404, "Contract not found");

  const site = snapshotSite(proposal.snapshot);
  const customerId = proposal.customerId ?? site.customerId ?? null;

  const contractForJob: ContractForJob = {
    id: contract.id,
    tenantId: contract.tenantId,
    state: contract.state as ContractForJob["state"],
    proposalId: contract.proposalId,
    versionId: contract.versionId,
    contentHash: contract.contentHash,
    customerId,
    propertyId: site.propertyId,
    total: {
      currency: contract.currency as Currency,
      amountMinor: contract.totalMinor,
    },
  };

  const [existing] = await tx
    .select({
      id: c.jobs.id,
      contractId: c.jobs.contractId,
      projectId: c.jobs.projectId,
    })
    .from(c.jobs)
    .where(
      and(
        eq(c.jobs.tenantId, context.tenantId),
        eq(c.jobs.contractId, contractId),
      ),
    )
    .for("update");

  const createdAt = new Date();
  const jobId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const plan = planJobFromContract({
    tenantId: context.tenantId,
    jobId,
    projectId,
    createdBy: context.userId,
    createdAt: createdAt.toISOString(),
    contract: contractForJob,
    existing: existing
      ? { id: existing.id, contractId: existing.contractId }
      : null,
  });

  if (plan.action === "existing") {
    if (!existing) throw new OperationError(404, "Job not found");
    return { jobId: plan.jobId, projectId: existing.projectId, created: false };
  }

  try {
    await tx.transaction(async (sp) => {
      await sp.insert(s.projects).values({
        id: projectId,
        tenantId: context.tenantId,
        name: projectName(site, contractId),
        customerId: plan.job.customerId,
        address: site.address,
        status: "active",
      });
      await sp.insert(c.jobs).values({
        id: plan.job.id,
        tenantId: plan.job.tenantId,
        contractId: plan.job.contractId,
        proposalId: plan.job.proposalId,
        versionId: plan.job.versionId,
        contentHash: plan.job.contentHash,
        customerId: plan.job.customerId,
        propertyId: plan.job.propertyId,
        projectId: plan.job.projectId,
        status: plan.job.status,
        contractTotalMinor: plan.job.contractTotalMinor,
        currency: plan.job.currency,
        idempotencyKey: jobIdempotencyKey(
          plan.job.tenantId,
          plan.job.contractId,
        ),
        createdBy: plan.job.createdBy,
        createdAt,
      });
    });
  } catch (error) {
    if (!isJobsUniqueViolation(error)) throw error;
    // A concurrent execution won the race. The savepoint rolled back our
    // project insert, so resolve to the committed job instead of creating one.
    const [raced] = await tx
      .select({ id: c.jobs.id, projectId: c.jobs.projectId })
      .from(c.jobs)
      .where(
        and(
          eq(c.jobs.tenantId, context.tenantId),
          eq(c.jobs.contractId, contractId),
        ),
      );
    if (!raced) throw error;
    return { jobId: raced.id, projectId: raced.projectId, created: false };
  }

  return { jobId: plan.job.id, projectId: plan.job.projectId, created: true };
}

/** One job with its contract summary and project, tenant-scoped. */
export async function getJob(
  db: Database,
  context: Context,
  id: string,
): Promise<JobView> {
  if (!UUID.test(id)) throw new OperationError(404, "Job not found");
  const job = await loadJobDetail(db, context.tenantId, id);
  if (!job) throw new OperationError(404, "Job not found");
  return job;
}

/** Every job in the tenant, optionally narrowed to one contract. */
export async function listJobs(
  db: Database,
  context: Context,
  contractId?: string,
  projectId?: string,
): Promise<JobView[]> {
  if (contractId !== undefined && !UUID.test(contractId))
    throw new JobRequestError("contractId must be a lowercase UUID.");
  if (projectId !== undefined && !UUID.test(projectId))
    throw new JobRequestError("projectId must be a lowercase UUID.");
  const rows = await db
    .select({
      id: c.jobs.id,
      contractId: c.jobs.contractId,
      proposalId: c.jobs.proposalId,
      versionId: c.jobs.versionId,
      customerId: c.jobs.customerId,
      propertyId: c.jobs.propertyId,
      projectId: c.jobs.projectId,
      status: c.jobs.status,
      contractTotalMinor: c.jobs.contractTotalMinor,
      currency: c.jobs.currency,
      createdAt: c.jobs.createdAt,
      lockVersion: c.jobs.lockVersion,
      contractState: c.contracts.state,
      contractTotal: c.contracts.totalMinor,
      contractCurrency: c.contracts.currency,
      projectName: s.projects.name,
    })
    .from(c.jobs)
    .innerJoin(
      c.contracts,
      and(
        eq(c.contracts.tenantId, c.jobs.tenantId),
        eq(c.contracts.id, c.jobs.contractId),
      ),
    )
    .innerJoin(
      s.projects,
      and(
        eq(s.projects.tenantId, c.jobs.tenantId),
        eq(s.projects.id, c.jobs.projectId),
      ),
    )
    .where(
      and(
        eq(c.jobs.tenantId, context.tenantId),
        contractId === undefined
          ? undefined
          : eq(c.jobs.contractId, contractId),
        projectId === undefined ? undefined : eq(c.jobs.projectId, projectId),
      ),
    )
    .orderBy(desc(c.jobs.createdAt));
  return rows.map(toView);
}

/**
 * Moves a job through the domain transition table. Replaying the same target
 * state is idempotent: the request returns the current job unchanged. The
 * advisory lock serializes identical idempotency keys, and the update carries
 * the read lock_version so a stale write can never land.
 */
export async function transitionJob(
  db: Database,
  context: Context,
  id: string,
  raw: unknown,
): Promise<JobView> {
  manager(context);
  if (!UUID.test(id)) throw new OperationError(404, "Job not found");
  const input = parse(transitionRequest, raw);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${context.tenantId}:job-transition:${input.idempotencyKey}`},0))`,
    );
    const [row] = await tx
      .select()
      .from(c.jobs)
      .where(and(eq(c.jobs.tenantId, context.tenantId), eq(c.jobs.id, id)))
      .for("update");
    if (!row) throw new OperationError(404, "Job not found");
    // A job already in the requested state is an idempotent replay: return the
    // current job unchanged (no write, no lock-version bump). Only a move to a
    // genuinely different state is checked against the domain transition table.
    if (row.status !== input.to) {
      assertJobTransition(row.status as JobStatus, input.to);
      const updated = await tx
        .update(c.jobs)
        .set({ status: input.to, lockVersion: row.lockVersion + 1 })
        .where(
          and(
            eq(c.jobs.tenantId, context.tenantId),
            eq(c.jobs.id, id),
            eq(c.jobs.lockVersion, row.lockVersion),
          ),
        )
        .returning({ id: c.jobs.id });
      if (updated.length !== 1)
        throw new OperationError(
          409,
          "This job changed. Refresh before saving.",
        );
    }
    const job = await loadJobDetail(tx, context.tenantId, id);
    if (!job) throw new OperationError(404, "Job not found");
    return job;
  });
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

/** Only deliberate failures expose a message; everything else is generic. */
export function jobErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof JobError || error instanceof JobRequestError)
    return reply(error.message, 422);
  if (error instanceof ZodError) return reply("Provide valid job details", 422);
  if (isJobsUniqueViolation(error))
    return reply("Idempotency key reused for a different action", 409);
  reportServerError(error, { route: "jobs", status: 503 });
  return reply("Jobs are unavailable. Please retry.", 503);
}

export function handleJobs(request: Request, params: { id?: string } = {}) {
  return withDatabase(async () => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      if (!["GET", "POST"].includes(request.method))
        throw new OperationError(405, "Method not allowed");
      const { db, context } = await authorize(request);
      let data: unknown;
      if (request.method === "GET") {
        const url = new URL(request.url);
        const projectId = url.searchParams.get("projectId") ?? undefined;
        if (params.id) data = await getJob(db, context, params.id);
        else if (projectId !== undefined) {
          // A project has at most one job (unique tenant/project); the project
          // billing panel reads it as { job } and treats null as "no contract yet".
          const [job] = await listJobs(db, context, undefined, projectId);
          data = { job: job ?? null };
        } else
          data = await listJobs(
            db,
            context,
            url.searchParams.get("contractId") ?? undefined,
          );
      } else if (params.id) {
        data = await transitionJob(
          db,
          context,
          params.id,
          await requestBody(request),
        );
      } else {
        throw new OperationError(405, "Method not allowed");
      }
      return Response.json(data, { headers: privateHeaders });
    } catch (error) {
      return jobErrorResponse(error);
    }
  });
}
