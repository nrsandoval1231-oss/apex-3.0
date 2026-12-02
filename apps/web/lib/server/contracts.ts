import { and, desc, eq, sql } from "drizzle-orm";
import { ZodError } from "zod";
import * as c from "../../../../packages/database/src/schema-contracts";
import * as p from "../../../../packages/database/src/schema-proposals";
import {
  ContractError,
  createContractFromProposal,
  executeContract,
  voidContract,
  type Contract,
  type ContractState,
  type SignerEvidence,
} from "../../../../packages/domain/src/contract";
import { JobError } from "../../../../packages/domain/src/job";
import {
  calculateProposalFinancials,
  canonicalProposalJson,
  ProposalInputError,
  type Currency,
} from "../../../../packages/domain/src/proposal";
import type { UserRole } from "../../../../packages/domain/src/lifecycle";
import {
  createContractRequest,
  executeContractRequest,
  MoneyPathRequestError,
  toSignerEvidence,
  voidContractRequest,
} from "../money-path-requests";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { withDatabase, type Database } from "./db";
import { lockOpportunity, winOpportunityForExecutedContract } from "./crm";
import { ensureJobForContract } from "./jobs";
import { frozenPropertyId, frozenSource } from "./proposal-frozen";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The domain owns permissions; this maps API roles onto the domain's role names. */
function domainRole(role: Context["role"]): UserRole {
  return role === "admin" ? "owner" : role === "manager" ? "admin" : "office";
}

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(403, "A manager is required to change contracts");
}

/** Zod failures surface as ZodError and map to a generic 422 at the boundary. */
function parse<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  return schema.parse(value);
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}

/** Contract actions share proposal_events' tenant-wide idempotency space. */
function lockIdempotencyKey(tx: Tx, tenantId: string, idempotencyKey: string) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tenantId + ":contract:" + idempotencyKey},0))`,
  );
}

/** Serializes creation for one proposal version so the unique index is never raced. */
function lockVersion(tx: Tx, tenantId: string, versionId: string) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tenantId + ":contract-version:" + versionId},0))`,
  );
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function body(request: Request) {
  return readJsonBody(request, {
    limit: 131072,
    keepBom: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Contract input exceeds 128 KiB")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}

/**
 * The IP the acceptance was recorded from: the staff device that captured the
 * customer's signature, not the customer's own address. Only the edge's
 * cf-connecting-ip is trusted; client-set headers such as x-forwarded-for are
 * forgeable and are deliberately ignored. No header means no recorded address.
 */
export function acceptanceRecordedFromIp(request: Request): string | null {
  const edge = request.headers.get("cf-connecting-ip");
  return edge && edge.trim() ? edge.trim() : null;
}

type ContractRow = typeof c.contracts.$inferSelect;

function contractView(row: ContractRow) {
  return {
    id: row.id,
    proposalId: row.proposalId,
    versionId: row.versionId,
    contentHash: row.contentHash,
    total: {
      currency: row.currency as Currency,
      amountMinor: row.totalMinor,
    },
    termsRevision: row.termsRevision,
    state: row.state as ContractState,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    executedAt: row.executedAt ? row.executedAt.toISOString() : null,
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    voidReason: row.voidReason,
    lockVersion: row.lockVersion,
  };
}

/** Rebuilds the pure domain contract from its persisted row. */
function domainContract(row: ContractRow, customerId: string): Contract {
  return {
    id: row.id,
    tenantId: row.tenantId,
    customerId,
    propertyId: null,
    proposalId: row.proposalId,
    versionId: row.versionId,
    contentHash: row.contentHash,
    total: {
      currency: row.currency as Currency,
      amountMinor: row.totalMinor,
    },
    termsRevision: row.termsRevision,
    state: row.state as ContractState,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    signer: null,
    executedAt: row.executedAt ? row.executedAt.toISOString() : null,
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    voidReason: row.voidReason,
  };
}

/**
 * The frozen customer total from a version snapshot. The snapshot stores the
 * immutable source document, so the total is recomputed with the same pure
 * domain financial rules the proposal was rendered from.
 */
function contractedTotal(snapshot: unknown) {
  const source = frozenSource(snapshot);
  if (!source)
    throw new ContractError(
      "The proposal version has no frozen snapshot to contract.",
    );
  if (source.financial?.status !== "available")
    throw new ContractError(
      "The proposal version has no approved customer total to contract.",
    );
  try {
    return calculateProposalFinancials(source.financial.value)
      .estimatedCustomerTotal;
  } catch (error) {
    if (error instanceof ProposalInputError)
      throw new ContractError(
        `The proposal version total cannot be verified: ${error.message}`,
      );
    throw error;
  }
}

function contractedPropertyId(snapshot: unknown): string | null {
  return frozenPropertyId(snapshot);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Freezes an accepted, internally approved proposal version into a contract. */
export async function createContract(
  db: Database,
  context: Context,
  raw: unknown,
) {
  manager(context);
  const input = parse(createContractRequest, raw);
  const requestHash = await digest(
    canonicalProposalJson({
      proposalId: input.proposalId,
      versionId: input.versionId,
      termsRevision: input.termsRevision,
    }),
  );
  return db.transaction(async (tx) => {
    await lockIdempotencyKey(tx, context.tenantId, input.idempotencyKey);
    const [prior] = await tx
      .select()
      .from(p.proposalEvents)
      .where(
        and(
          eq(p.proposalEvents.tenantId, context.tenantId),
          eq(p.proposalEvents.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (prior) {
      if (
        prior.requestHash !== requestHash ||
        prior.eventType !== "contract-created"
      )
        throw new OperationError(
          409,
          "Idempotency key reused for a different action",
        );
      const [existing] = await tx
        .select()
        .from(c.contracts)
        .where(
          and(
            eq(c.contracts.tenantId, context.tenantId),
            eq(c.contracts.id, String(prior.payload.contractId)),
          ),
        );
      if (!existing)
        throw new OperationError(409, "The original contract no longer exists");
      return contractView(existing);
    }
    // A repeated create is idempotent for the same accepted version, even with a
    // fresh idempotency key: the contract for a version is written once.
    await lockVersion(tx, context.tenantId, input.versionId);
    const [already] = await tx
      .select()
      .from(c.contracts)
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.versionId, input.versionId),
        ),
      );
    if (already) {
      // One contract per proposal version. A retry under the same terms returns
      // it, but a different terms revision is a different agreement: refuse it
      // instead of silently handing back the contract written under other terms.
      if (already.termsRevision !== input.termsRevision)
        throw new OperationError(
          409,
          "This proposal version is already contracted under different terms",
        );
      return contractView(already);
    }
    const [proposal] = await tx
      .select()
      .from(p.proposals)
      .where(
        and(
          eq(p.proposals.tenantId, context.tenantId),
          eq(p.proposals.id, input.proposalId),
        ),
      );
    if (!proposal) throw new OperationError(404, "Proposal not found");
    if (proposal.status !== "accepted")
      throw new ContractError(
        "A contract can only be created from a proposal the customer accepted.",
      );
    if (!proposal.customerId)
      throw new ContractError(
        "Link a canonical customer before creating a contract.",
      );
    const [version] = await tx
      .select()
      .from(p.proposalVersions)
      .where(
        and(
          eq(p.proposalVersions.tenantId, context.tenantId),
          eq(p.proposalVersions.proposalId, input.proposalId),
          eq(p.proposalVersions.id, input.versionId),
        ),
      );
    if (!version)
      throw new ContractError(
        "The contract version is not an accepted proposal version.",
      );
    if (version.version !== proposal.currentVersion)
      throw new ContractError(
        "The contract must bind the accepted, current proposal version.",
      );
    const [approval] = await tx
      .select()
      .from(p.proposalEvents)
      .where(
        and(
          eq(p.proposalEvents.tenantId, context.tenantId),
          eq(p.proposalEvents.proposalId, input.proposalId),
          eq(p.proposalEvents.versionId, input.versionId),
          eq(p.proposalEvents.eventType, "approved"),
        ),
      )
      .orderBy(desc(p.proposalEvents.createdAt))
      .limit(1);
    if (!approval || !approval.actorId)
      throw new ContractError(
        "The proposal version has no internal approval to contract.",
      );
    const approvedHash =
      approval.payload && typeof approval.payload.contentHash === "string"
        ? approval.payload.contentHash
        : "";
    if (!approvedHash)
      throw new ContractError(
        "The proposal approval does not record a content hash.",
      );
    if (approvedHash !== version.contentHash)
      throw new ContractError(
        "The approved content hash does not match the proposal version.",
      );
    const total = contractedTotal(version.snapshot);
    const propertyId = contractedPropertyId(version.snapshot);
    const createdAt = new Date().toISOString();
    const contract = createContractFromProposal({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      customerId: proposal.customerId,
      propertyId,
      createdBy: context.userId,
      createdAt,
      termsRevision: input.termsRevision,
      proposalState: "accepted",
      version: {
        id: version.id,
        proposalId: version.proposalId,
        contentHash: version.contentHash,
        total,
      },
      approval: {
        versionId: version.id,
        contentHash: approvedHash,
        actorId: approval.actorId,
        approvedAt: approval.createdAt.toISOString(),
      },
    });
    const [inserted] = await tx
      .insert(c.contracts)
      .values({
        id: contract.id,
        tenantId: contract.tenantId,
        proposalId: contract.proposalId,
        versionId: contract.versionId,
        contentHash: contract.contentHash,
        totalMinor: contract.total.amountMinor,
        currency: contract.total.currency,
        termsRevision: contract.termsRevision,
        state: contract.state,
        createdBy: contract.createdBy,
        lockVersion: 1,
        createdAt: new Date(contract.createdAt),
      })
      .returning();
    await tx.insert(p.proposalEvents).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      proposalId: input.proposalId,
      versionId: input.versionId,
      actorId: context.userId,
      eventType: "contract-created",
      fromState: proposal.status,
      toState: proposal.status,
      payload: {
        contractId: contract.id,
        contentHash: contract.contentHash,
        totalMinor: contract.total.amountMinor,
        currency: contract.total.currency,
      },
      idempotencyKey: input.idempotencyKey,
      requestHash,
    });
    return contractView(inserted);
  });
}

/** GET ?proposalId= returns the live contract for that proposal, or null. */
export async function listContracts(
  db: Database,
  context: Context,
  proposalId?: string,
) {
  if (proposalId !== undefined) {
    if (!UUID.test(proposalId)) return null;
    const [row] = await db
      .select()
      .from(c.contracts)
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.proposalId, proposalId),
          sql`${c.contracts.state} <> 'voided'`,
        ),
      )
      .orderBy(desc(c.contracts.createdAt))
      .limit(1);
    return row ? contractView(row) : null;
  }
  const rows = await db
    .select()
    .from(c.contracts)
    .where(eq(c.contracts.tenantId, context.tenantId))
    .orderBy(desc(c.contracts.createdAt))
    .limit(100);
  return rows.map(contractView);
}

/** A single tenant-scoped contract together with its signed evidence. */
export async function getContract(db: Database, context: Context, id: string) {
  if (!UUID.test(id)) throw new OperationError(404, "Contract not found");
  const [row] = await db
    .select()
    .from(c.contracts)
    .where(
      and(eq(c.contracts.tenantId, context.tenantId), eq(c.contracts.id, id)),
    );
  if (!row) throw new OperationError(404, "Contract not found");
  const [acceptance] = await db
    .select()
    .from(c.contractAcceptances)
    .where(
      and(
        eq(c.contractAcceptances.tenantId, context.tenantId),
        eq(c.contractAcceptances.contractId, id),
      ),
    );
  return {
    ...contractView(row),
    acceptance: acceptance
      ? {
          signerName: acceptance.signerName,
          signerEmail: acceptance.signerEmail,
          method: acceptance.method,
          acceptedAt: acceptance.acceptedAt.toISOString(),
          contentHash: acceptance.contentHash,
          evidenceSha256: acceptance.evidenceSha256,
          ipAddress: acceptance.ipAddress,
          recordedBy: acceptance.recordedBy,
        }
      : null,
  };
}

/**
 * The HTTP shape every contracts endpoint returns: `{ contract }` with a flat
 * total and the signed acceptance evidence (null before execution). Staff-only
 * fields (recorded IP, recording actor) stay server-side.
 */
async function clientContract(
  db: Database,
  context: Context,
  id: string | null,
) {
  if (id === null) return { contract: null };
  const detail = await getContract(db, context, id);
  return {
    contract: {
      id: detail.id,
      state: detail.state,
      proposalId: detail.proposalId,
      versionId: detail.versionId,
      contentHash: detail.contentHash,
      totalMinor: detail.total.amountMinor,
      currency: detail.total.currency,
      termsRevision: detail.termsRevision,
      createdAt: detail.createdAt,
      executedAt: detail.executedAt,
      voidedAt: detail.voidedAt,
      voidReason: detail.voidReason,
      lockVersion: detail.lockVersion,
      acceptance: detail.acceptance
        ? {
            signerName: detail.acceptance.signerName,
            signerEmail: detail.acceptance.signerEmail,
            method: detail.acceptance.method,
            acceptedAt: detail.acceptance.acceptedAt,
            evidenceSha256: detail.acceptance.evidenceSha256,
          }
        : null,
    },
  };
}

function splitAction(raw: unknown): {
  action: "execute" | "void";
  rest: Record<string, unknown>;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new OperationError(400, "Provide valid contract details");
  const { action, ...rest } = raw as Record<string, unknown>;
  if (action !== "execute" && action !== "void")
    throw new OperationError(422, "Contract action must be execute or void");
  return { action, rest };
}

/**
 * Records customer acceptance or voids the contract; both are lock-versioned.
 * `recordedFromIp` is the IP the acceptance was recorded from (the staff device
 * that captured the signature), never the customer's own address.
 */
export async function contractAction(
  db: Database,
  context: Context,
  id: string,
  raw: unknown,
  recordedFromIp: string | null,
) {
  manager(context);
  if (!UUID.test(id)) throw new OperationError(404, "Contract not found");
  const { action, rest } = splitAction(raw);
  const request =
    action === "execute"
      ? ({
          action: "execute" as const,
          input: parse(executeContractRequest, rest),
        } as const)
      : ({
          action: "void" as const,
          input: parse(voidContractRequest, rest),
        } as const);
  const requestHash = await digest(
    canonicalProposalJson({ id, action, ...request.input }),
  );
  return db.transaction(async (tx) => {
    await lockIdempotencyKey(
      tx,
      context.tenantId,
      request.input.idempotencyKey,
    );
    const [prior] = await tx
      .select()
      .from(p.proposalEvents)
      .where(
        and(
          eq(p.proposalEvents.tenantId, context.tenantId),
          eq(p.proposalEvents.idempotencyKey, request.input.idempotencyKey),
        ),
      );
    const expectedEvent =
      action === "execute" ? "contract-executed" : "contract-voided";
    if (prior) {
      if (
        prior.requestHash !== requestHash ||
        prior.eventType !== expectedEvent
      )
        throw new OperationError(
          409,
          "Idempotency key reused for a different action",
        );
      const [replayed] = await tx
        .select()
        .from(c.contracts)
        .where(
          and(
            eq(c.contracts.tenantId, context.tenantId),
            eq(c.contracts.id, id),
          ),
        );
      if (!replayed)
        throw new OperationError(409, "The original contract no longer exists");
      return contractView(replayed);
    }
    const [row] = await tx
      .select()
      .from(c.contracts)
      .where(
        and(eq(c.contracts.tenantId, context.tenantId), eq(c.contracts.id, id)),
      )
      .for("update");
    if (!row) throw new OperationError(404, "Contract not found");
    const [proposal] = await tx
      .select()
      .from(p.proposals)
      .where(
        and(
          eq(p.proposals.tenantId, context.tenantId),
          eq(p.proposals.id, row.proposalId),
        ),
      );
    if (!proposal?.customerId)
      throw new ContractError(
        "The contracted proposal has no linked customer.",
      );
    const current = domainContract(row, proposal.customerId);
    // Lock order is contract, lead, customer (redaction takes lead then customers), so
    // the lead is locked before any acceptance, job or project insert touches the customer.
    const lockedLead =
      request.action === "execute"
        ? await lockOpportunity(tx, context, proposal.opportunityId)
        : undefined;
    const now = new Date().toISOString();
    if (request.action === "execute") {
      const evidence: SignerEvidence = toSignerEvidence(
        request.input,
        recordedFromIp,
      );
      const executed = executeContract(current, evidence, now);
      const [updated] = await tx
        .update(c.contracts)
        .set({
          state: executed.state,
          executedAt: new Date(now),
          lockVersion: row.lockVersion + 1,
        })
        .where(
          and(
            eq(c.contracts.tenantId, context.tenantId),
            eq(c.contracts.id, id),
            eq(c.contracts.lockVersion, row.lockVersion),
          ),
        )
        .returning();
      if (!updated)
        throw new OperationError(
          409,
          "The contract changed since it was read; retry.",
        );
      const signer = executed.signer!;
      await tx.insert(c.contractAcceptances).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        contractId: id,
        signerName: signer.signerName,
        signerEmail: signer.signerEmail,
        method: signer.method,
        acceptedAt: new Date(signer.acceptedAt),
        contentHash: signer.contentHash,
        evidenceSha256: signer.evidenceSha256,
        ipAddress: signer.ipAddress,
        recordedBy: context.userId,
      });
      await tx.insert(p.proposalEvents).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        proposalId: row.proposalId,
        versionId: row.versionId,
        actorId: context.userId,
        eventType: "contract-executed",
        fromState: current.state,
        toState: "executed",
        payload: {
          contractId: id,
          contentHash: executed.contentHash,
          method: signer.method,
          acceptedAt: signer.acceptedAt,
        },
        idempotencyKey: request.input.idempotencyKey,
        requestHash,
      });
      // Execution and job/project creation commit together: an executed
      // contract always has exactly one job (idempotent per contract).
      await ensureJobForContract(tx, context, id);
      // The same transaction wins the opportunity; voiding never moves the stage.
      await winOpportunityForExecutedContract(tx, context, lockedLead);
      return contractView(updated);
    }
    const voided = voidContract(current, {
      actorId: context.userId,
      actorRole: domainRole(context.role),
      reason: request.input.reason,
      now,
    });
    const [updated] = await tx
      .update(c.contracts)
      .set({
        state: voided.state,
        voidedAt: new Date(now),
        voidReason: voided.voidReason,
        voidedBy: context.userId,
        lockVersion: row.lockVersion + 1,
      })
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.id, id),
          eq(c.contracts.lockVersion, row.lockVersion),
        ),
      )
      .returning();
    if (!updated)
      throw new OperationError(
        409,
        "The contract changed since it was read; retry.",
      );
    await tx.insert(p.proposalEvents).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      proposalId: row.proposalId,
      versionId: row.versionId,
      actorId: context.userId,
      eventType: "contract-voided",
      fromState: current.state,
      toState: "voided",
      payload: { contractId: id, reason: voided.voidReason },
      idempotencyKey: request.input.idempotencyKey,
      requestHash,
    });
    return contractView(updated);
  });
}

export function handleContracts(
  request: Request,
  params: { id?: string; action?: boolean } = {},
) {
  return withDatabase(async () => {
    try {
      const url = new URL(request.url);
      if (request.method !== "GET") assertSameOrigin(request);
      if (!["GET", "POST"].includes(request.method))
        throw new OperationError(405, "Method not allowed");
      if (params.action && request.method !== "POST")
        throw new OperationError(405, "Method not allowed");
      if (params.id && !params.action && request.method !== "GET")
        throw new OperationError(405, "Method not allowed");
      if (!params.id && params.action)
        throw new OperationError(405, "Method not allowed");
      const { db, context } = await authorize(request);
      let data: unknown;
      if (request.method === "GET") {
        const proposalId = url.searchParams.get("proposalId");
        if (params.id) data = await clientContract(db, context, params.id);
        else if (proposalId !== null) {
          const current = await listContracts(db, context, proposalId);
          data = await clientContract(
            db,
            context,
            current && !Array.isArray(current) ? current.id : null,
          );
        } else data = await listContracts(db, context);
      } else if (params.action && params.id) {
        const updated = await contractAction(
          db,
          context,
          params.id,
          await body(request),
          acceptanceRecordedFromIp(request),
        );
        data = await clientContract(db, context, updated.id);
      } else if (!params.id) {
        const created = await createContract(db, context, await body(request));
        data = await clientContract(db, context, created.id);
      } else {
        throw new OperationError(405, "Method not allowed");
      }
      return Response.json(data, { headers: privateHeaders });
    } catch (error) {
      return contractsErrorResponse(error);
    }
  });
}

const idempotencyConstraints = new Set([
  "proposal_events_tenant_id_idempotency_key_unique",
  "contracts_tenant_id_version_id_unique",
  "contracts_live_per_proposal",
]);

function isIdempotencyConflict(error: unknown) {
  for (
    let e: unknown = error, depth = 0;
    e && typeof e === "object" && depth < 5;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    if (
      code === "23505" &&
      typeof constraint === "string" &&
      idempotencyConstraints.has(constraint)
    )
      return true;
  }
  return false;
}

/**
 * Only deliberate, client-safe failures expose a message. Anything unexpected is
 * reported and answered generically so internals never reach a client.
 */
export function contractsErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof ContractError) return reply(error.message, 422);
  // A job that cannot agree with its contract refuses the execution, as jobs do.
  if (error instanceof JobError) return reply(error.message, 422);
  if (error instanceof MoneyPathRequestError) return reply(error.message, 422);
  if (error instanceof ProposalInputError) return reply(error.message, 422);
  if (error instanceof ZodError)
    return reply("Provide valid contract details", 422);
  if (isIdempotencyConflict(error))
    return reply("Idempotency key reused for a different action", 409);
  reportServerError(error, { route: "contracts", status: 503 });
  return reply("Contract service is unavailable. Please retry.", 503);
}
