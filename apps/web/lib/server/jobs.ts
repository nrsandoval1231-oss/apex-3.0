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
import { frozenPropertyId, frozenSource } from "./proposal-frozen";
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

/** Longest project name and address a job writes (the operations project schema's limits). */
const PROJECT_NAME_MAX = 200;
const PROJECT_ADDRESS_MAX = 500;

function plain(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Clips to at most `max` UTF-16 code units (the schema's unit) without splitting a surrogate pair. */
function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  let end = max - 1;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${value.slice(0, end).trimEnd()}…`;
}

export interface FrozenJobSite {
  readonly propertyId: string | null;
  readonly label: string;
  readonly address: string;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly designTitle: string;
  readonly opportunityTitle: string;
}

/**
 * Reads the frozen proposal version a contract was made from. The stored shape
 * is `{ source, validationReceipt }`; a version with no source document cannot
 * have been contracted, so it is refused rather than guessed at.
 */
export function readFrozenSite(snapshot: unknown): FrozenJobSite {
  const source = frozenSource(snapshot);
  if (!source)
    throw new JobError(
      "The contract's proposal version has no frozen source document to create a job from.",
    );
  const customerId = plain(source.customer?.id);
  const design = source.design;
  return {
    propertyId: frozenPropertyId(snapshot),
    label: plain(source.site?.label),
    address: clip(plain(source.site?.address), PROJECT_ADDRESS_MAX),
    customerId: customerId || null,
    customerName: plain(source.customer?.name),
    designTitle:
      design && design.status === "available" ? plain(design.value?.title) : "",
    opportunityTitle: plain(source.opportunity?.title),
  };
}

/**
 * Readable project name for a homeowner's job: the frozen design title (or the
 * site label, or the opportunity title) with the customer's name, never a bare
 * id while any name exists.
 */
export function jobProjectName(
  site: FrozenJobSite,
  contractId: string,
): string {
  const base = site.designTitle || site.label || site.opportunityTitle;
  if (base && site.customerName) {
    // The customer's name is kept whole; the (long) base is what gets clipped.
    const suffix = ` — ${site.customerName}`;
    const room = PROJECT_NAME_MAX - suffix.length;
    return room >= 10
      ? `${clip(base, room)}${suffix}`
      : clip(`${base}${suffix}`, PROJECT_NAME_MAX);
  }
  return clip(
    base ||
      (site.customerName
        ? `${site.customerName} pool project`
        : `Contract ${contractId.slice(0, 8)}`),
    PROJECT_NAME_MAX,
  );
}

/**
 * The job's customer and property must be the ones the contract froze. A
 * disagreement is an integrity error and is refused, never silently resolved.
 */
async function assertFrozenSiteAgrees(
  tx: JobTransaction,
  tenantId: string,
  proposalCustomerId: string | null,
  site: FrozenJobSite,
): Promise<string> {
  if (
    proposalCustomerId &&
    site.customerId &&
    proposalCustomerId !== site.customerId
  )
    throw new JobError(
      "The proposal's customer does not match the customer frozen into the contracted version.",
    );
  const customerId = proposalCustomerId ?? site.customerId;
  if (!customerId)
    throw new JobError("The contracted version has no customer for the job.");
  if (site.propertyId) {
    const [property] = await tx
      .select({ customerId: s.properties.customerId })
      .from(s.properties)
      .where(
        and(
          eq(s.properties.tenantId, tenantId),
          eq(s.properties.id, site.propertyId),
        ),
      );
    if (!property)
      throw new JobError(
        "The property frozen into the contract is not on file for this tenant.",
      );
    if (property.customerId !== customerId)
      throw new JobError(
        "The property frozen into the contract belongs to a different customer than the job.",
      );
  }
  return customerId;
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
      opportunityId: p.proposals.opportunityId,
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

  const site = readFrozenSite(proposal.snapshot);
  // The project carries the opportunity's division so it is filed like the rest of the work.
  const [opportunity] = await tx
    .select({ division: s.leads.division })
    .from(s.leads)
    .where(
      and(
        eq(s.leads.tenantId, context.tenantId),
        eq(s.leads.id, proposal.opportunityId),
      ),
    );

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

  // A retry resolves to the committed job; only a new job needs the frozen
  // customer and property to agree with the contract.
  const customerId = existing
    ? (proposal.customerId ?? site.customerId)
    : await assertFrozenSiteAgrees(
        tx,
        context.tenantId,
        proposal.customerId,
        site,
      );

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
        name: jobProjectName(site, contractId),
        customerId: plan.job.customerId,
        address: site.address,
        division: opportunity?.division ?? "",
        status: "active",
      });
      await sp.insert(s.activity).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        projectId,
        actorId: context.userId,
        eventType: "projects.created",
        summary: `Project created from contract ${contractId.slice(0, 8)}${site.customerName ? ` for ${site.customerName}` : ""}`,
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
