/**
 * Change-order server module. All pricing, sequencing and workflow rules live in
 * packages/domain/src; this module only authorises, locks, persists and maps errors.
 *
 * Evidence decisions:
 * - `change_order_lines` is guarded by the `change_order_lines_immutable` trigger in
 *   proposal-migrations/0003_contracts_billing.sql, so a line table row can never be
 *   UPDATEd or DELETEd. Draft line edits are therefore rejected with 422; only the
 *   reason may change while a change order is a draft.
 * - `change_orders` has no idempotency-key column. Creation is made idempotent by
 *   deriving the row id deterministically from (tenant, contract, idempotencyKey) and
 *   returning the existing row when the replay body matches. Actions are serialised by
 *   a transaction-scoped advisory lock and replayed safely when the caller supplies the
 *   `expectedLockVersion` from the previous response: an already-applied transition with
 *   the same evidence is answered with the current row instead of applying it twice.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as c from "../../../../packages/database/src/schema-contracts";
import {
  ChangeOrderError,
  calculateChangeOrderDelta,
  canOpenChangeOrder,
  changeOrderContentHash,
  editDraftChangeOrder,
  nextChangeOrderSequence,
  revisedContractTotal,
  transitionChangeOrder,
  type ChangeOrder,
  type ChangeOrderState,
} from "../../../../packages/domain/src/change-order";
import {
  BillingError,
  changeOrderMilestone,
} from "../../../../packages/domain/src/billing";
import type { ContractState } from "../../../../packages/domain/src/contract";
import type { UserRole } from "../../../../packages/domain/src/lifecycle";
import type { Currency, Money } from "../../../../packages/domain/src/proposal";
import {
  OperationError,
  assertSameOrigin,
  authorize,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { withDatabase, type Database } from "./db";

const CURRENCIES = ["USD", "CAD", "EUR", "GBP"] as const;
const STATES = [
  "draft",
  "internal-review",
  "approved",
  "customer-accepted",
  "rejected",
  "voided",
] as const;

const idempotencyKey = z.string().trim().min(1).max(160);
const isoUtc = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);

const moneyInput = z
  .object({
    currency: z.enum(CURRENCIES),
    amountMinor: z.number().int().refine(Number.isSafeInteger),
  })
  .strict();

const lineInput = z
  .object({
    // The database check is 1..160 for line_id, so server validation stops there.
    id: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(500),
    kind: z.enum(["add", "credit"]),
    amount: moneyInput,
  })
  .strict();

const createInput = z
  .object({
    idempotencyKey,
    reason: z.string().trim().min(1).max(2000),
    lines: z.array(lineInput).min(1).max(100),
  })
  .strict();

const actionInput = z
  .object({
    idempotencyKey,
    expectedLockVersion: z.number().int().positive(),
    action: z.enum(["edit", "transition"]),
    reason: z.string().trim().min(1).max(2000).optional(),
    lines: z.array(lineInput).min(1).max(100).optional(),
    to: z.enum(STATES).optional(),
    now: isoUtc.optional(),
    customerAcceptance: z
      .object({
        signerName: z.string().trim().min(1).max(200),
        acceptedAt: isoUtc,
        contentHash: hash,
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((value) => value.action !== "transition" || value.to !== undefined, {
    message: "A transition target state is required",
  })
  .refine((value) => value.action !== "transition" || value.now !== undefined, {
    message: "A transition timestamp is required",
  });

type ActionInput = z.infer<typeof actionInput>;
type CreateInput = z.infer<typeof createInput>;
type Row = typeof c.changeOrders.$inferSelect;
type LineRow = typeof c.changeOrderLines.$inferSelect;
type ContractRow = typeof c.contracts.$inferSelect;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The tenant member role is mapped onto the domain role vocabulary. */
function domainRole(role: Context["role"]): UserRole {
  if (role === "admin") return "owner";
  if (role === "manager") return "admin";
  return "office";
}

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(
      403,
      "A manager is required to change a change order",
    );
}

const uuid = z.string().uuid();
function requireUuid(value: string, label: string): string {
  if (!uuid.safeParse(value).success)
    throw new OperationError(404, `${label} not found`);
  return value;
}

function parse<T>(
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  // A malformed body is a deliberate client rejection, never a 5xx, and never
  // echoes zod internals back to the caller.
  if (!parsed.success)
    throw new OperationError(422, "Provide valid change-order details");
  return parsed.data;
}

async function digest(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Deterministic UUID-shaped id: the same key + contract always targets one row. */
async function idempotentChangeOrderId(
  tenantId: string,
  contractId: string,
  key: string,
) {
  const hex = await digest(`${tenantId}:change-order:${contractId}:${key}`);
  // Force the RFC 4122 version (4) and variant (8) nibbles so the derived id
  // passes the same uuid validation as every other database identity.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function lockEventKey(
  tx: { execute: Database["execute"] },
  tenantId: string,
  key: string,
) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tenantId + ":change-order:" + key},0))`,
  );
}

function linesToDomain(
  row: Row,
  lines: readonly LineRow[],
): ChangeOrder["lines"] {
  const currency = row.currency as Currency;
  return lines.map((line) => ({
    id: line.lineId,
    description: line.description,
    kind: line.kind as "add" | "credit",
    amount: { currency, amountMinor: line.amountMinor },
  }));
}

function customerAcceptance(row: Row): ChangeOrder["customerAcceptance"] {
  if (!row.customerSignerName || !row.customerAcceptedAt || !row.contentHash)
    return null;
  return {
    signerName: row.customerSignerName,
    acceptedAt: row.customerAcceptedAt.toISOString(),
    contentHash: row.contentHash,
  };
}

function domainChangeOrder(
  row: Row,
  lines: readonly LineRow[],
  contract: ContractRow,
): ChangeOrder {
  return {
    id: row.id,
    contractId: row.contractId,
    contractContentHash: contract.contentHash,
    sequence: row.sequence,
    state: row.state as ChangeOrderState,
    reason: row.reason,
    lines: linesToDomain(row, lines),
    createdBy: row.createdBy,
    approvedBy: row.approvedBy ?? null,
    customerAcceptance: customerAcceptance(row),
  };
}

function serialized(row: Row, lines: readonly LineRow[]) {
  return {
    id: row.id,
    contractId: row.contractId,
    sequence: row.sequence,
    state: row.state,
    reason: row.reason,
    delta: { currency: row.currency, amountMinor: row.deltaMinor } as Money,
    contentHash: row.contentHash,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    customerAcceptance: customerAcceptance(row),
    lockVersion: row.lockVersion,
    lines: linesToDomain(row, lines),
  };
}

async function contractFor(
  tx: Pick<Database, "select">,
  tenantId: string,
  id: string,
): Promise<ContractRow> {
  const [contract] = await tx
    .select()
    .from(c.contracts)
    .where(and(eq(c.contracts.tenantId, tenantId), eq(c.contracts.id, id)))
    .limit(1);
  if (!contract) throw new OperationError(404, "Contract not found");
  return contract;
}

async function linesFor(
  tx: Pick<Database, "select">,
  tenantId: string,
  ids: readonly string[],
): Promise<LineRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(c.changeOrderLines)
    .where(
      and(
        eq(c.changeOrderLines.tenantId, tenantId),
        inArray(c.changeOrderLines.changeOrderId, ids as string[]),
      ),
    )
    .orderBy(asc(c.changeOrderLines.createdAt), asc(c.changeOrderLines.lineId));
}

function groupLines(lines: readonly LineRow[]) {
  const grouped = new Map<string, LineRow[]>();
  for (const line of lines) {
    const bucket = grouped.get(line.changeOrderId);
    if (bucket) bucket.push(line);
    else grouped.set(line.changeOrderId, [line]);
  }
  return grouped;
}

/** Lines are immutable once inserted, so a replay can compare them exactly. */
function sameLines(row: Row, lines: readonly LineRow[], input: CreateInput) {
  if (lines.length !== input.lines.length) return false;
  const wanted = [...input.lines].sort((a, b) => a.id.localeCompare(b.id));
  const stored = [...lines].sort((a, b) => a.lineId.localeCompare(b.lineId));
  return wanted.every((line, index) => {
    const existing = stored[index];
    return (
      existing !== undefined &&
      existing.lineId === line.id &&
      existing.description === line.description &&
      existing.kind === line.kind &&
      existing.amountMinor === line.amount.amountMinor &&
      row.currency === line.amount.currency
    );
  });
}

export async function listChangeOrders(
  db: Database,
  context: Context,
  contractId: string,
) {
  requireUuid(contractId, "Contract");
  const contract = await contractFor(db, context.tenantId, contractId);
  const rows = await db
    .select()
    .from(c.changeOrders)
    .where(
      and(
        eq(c.changeOrders.tenantId, context.tenantId),
        eq(c.changeOrders.contractId, contractId),
      ),
    )
    .orderBy(asc(c.changeOrders.sequence));
  const grouped = groupLines(
    await linesFor(
      db,
      context.tenantId,
      rows.map((row) => row.id),
    ),
  );
  const changeOrders = rows.map((row) =>
    serialized(row, grouped.get(row.id) ?? []),
  );
  const revised = revisedContractTotal(
    {
      currency: contract.currency as Currency,
      amountMinor: contract.totalMinor,
    },
    rows.map((row) =>
      domainChangeOrder(row, grouped.get(row.id) ?? [], contract),
    ),
  );
  return {
    contractId,
    originalTotal: {
      currency: contract.currency,
      amountMinor: contract.totalMinor,
    } as Money,
    revisedTotal: revised,
    changeOrders,
  };
}

export async function createChangeOrder(
  db: Database,
  context: Context,
  contractId: string,
  raw: unknown,
) {
  requireUuid(contractId, "Contract");
  const input = parse(createInput, raw);
  const rowId = await idempotentChangeOrderId(
    context.tenantId,
    contractId,
    input.idempotencyKey,
  );
  return db.transaction(async (tx) => {
    await lockEventKey(tx, context.tenantId, input.idempotencyKey);
    const [contract] = await tx
      .select()
      .from(c.contracts)
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.id, contractId),
        ),
      )
      .limit(1)
      .for("update");
    if (!contract) throw new OperationError(404, "Contract not found");
    const existingLines = await linesFor(tx, context.tenantId, [rowId]);
    const [existing] = await tx
      .select()
      .from(c.changeOrders)
      .where(
        and(
          eq(c.changeOrders.tenantId, context.tenantId),
          eq(c.changeOrders.id, rowId),
        ),
      )
      .limit(1);
    if (existing) {
      if (
        existing.contractId !== contractId ||
        existing.reason !== input.reason ||
        !sameLines(existing, existingLines, input)
      )
        throw new OperationError(
          409,
          "Idempotency key reused for a different change order",
        );
      return serialized(existing, existingLines);
    }
    const state = contract.state as ContractState;
    if (!canOpenChangeOrder(state))
      throw new ChangeOrderError(
        "A change order can only be opened on an executed contract.",
      );
    const delta = calculateChangeOrderDelta(
      input.lines.map((line) => ({
        id: line.id,
        description: line.description,
        kind: line.kind,
        amount: line.amount as Money,
      })),
      contract.currency as Currency,
    );
    const sequences = (
      await tx
        .select({ sequence: c.changeOrders.sequence })
        .from(c.changeOrders)
        .where(
          and(
            eq(c.changeOrders.tenantId, context.tenantId),
            eq(c.changeOrders.contractId, contractId),
          ),
        )
    ).map((entry) => entry.sequence);
    const sequence = nextChangeOrderSequence(sequences);
    const [created] = await tx
      .insert(c.changeOrders)
      .values({
        id: rowId,
        tenantId: context.tenantId,
        contractId,
        sequence,
        state: "draft",
        reason: input.reason,
        deltaMinor: delta.amountMinor,
        currency: delta.currency,
        createdBy: context.userId,
      })
      .returning();
    if (!created)
      throw new OperationError(503, "Change order could not be created");
    const lineRows = await tx
      .insert(c.changeOrderLines)
      .values(
        input.lines.map((line) => ({
          id: crypto.randomUUID(),
          tenantId: context.tenantId,
          changeOrderId: rowId,
          lineId: line.id,
          description: line.description,
          kind: line.kind,
          amountMinor: line.amount.amountMinor,
        })),
      )
      .returning();
    return serialized(created, lineRows);
  });
}

export async function getChangeOrder(
  db: Database,
  context: Context,
  id: string,
) {
  requireUuid(id, "Change order");
  const [row] = await db
    .select()
    .from(c.changeOrders)
    .where(
      and(
        eq(c.changeOrders.tenantId, context.tenantId),
        eq(c.changeOrders.id, id),
      ),
    )
    .limit(1);
  if (!row) throw new OperationError(404, "Change order not found");
  const lines = await linesFor(db, context.tenantId, [id]);
  return serialized(row, lines);
}

async function nextBillingSequence(
  tx: Pick<Database, "select">,
  tenantId: string,
  contractId: string,
) {
  const rows = await tx
    .select({ sequence: c.billingMilestones.sequence })
    .from(c.billingMilestones)
    .where(
      and(
        eq(c.billingMilestones.tenantId, tenantId),
        eq(c.billingMilestones.contractId, contractId),
      ),
    );
  let max = 0;
  for (const { sequence } of rows) {
    if (!Number.isSafeInteger(sequence) || sequence <= 0)
      throw new BillingError(
        "Existing billing-milestone sequences must be positive safe integers.",
      );
    if (sequence > max) max = sequence;
  }
  const next = max + 1;
  if (!Number.isSafeInteger(next))
    throw new BillingError(
      "The next billing-milestone sequence is outside the safe integer range.",
    );
  return next;
}

async function edit(
  tx: Transaction,
  tenantId: string,
  row: Row,
  input: ActionInput,
) {
  const lines = await linesFor(tx, tenantId, [row.id]);
  if (input.lines !== undefined)
    throw new OperationError(
      422,
      "Lines are fixed once created; void and recreate",
    );
  if (input.reason === undefined)
    throw new OperationError(400, "Provide a reason to edit");
  // Replay of an edit already applied by this request.
  if (
    row.lockVersion === input.expectedLockVersion + 1 &&
    row.state === "draft" &&
    row.reason === input.reason
  )
    return serialized(row, lines);
  if (row.lockVersion !== input.expectedLockVersion)
    throw new OperationError(409, "Change order changed; reload and retry");
  const [contract] = await tx
    .select()
    .from(c.contracts)
    .where(
      and(
        eq(c.contracts.tenantId, tenantId),
        eq(c.contracts.id, row.contractId),
      ),
    )
    .limit(1);
  if (!contract) throw new OperationError(404, "Contract not found");
  const edited = editDraftChangeOrder(domainChangeOrder(row, lines, contract), {
    reason: input.reason,
  });
  const [updated] = await tx
    .update(c.changeOrders)
    .set({ reason: edited.reason, lockVersion: row.lockVersion + 1 })
    .where(
      and(eq(c.changeOrders.tenantId, tenantId), eq(c.changeOrders.id, row.id)),
    )
    .returning();
  if (!updated)
    throw new OperationError(503, "Change order could not be updated");
  return serialized(updated, lines);
}

async function transition(
  tx: Transaction,
  context: Context,
  row: Row,
  input: ActionInput & { to: ChangeOrderState; now: string },
) {
  const lines = await linesFor(tx, context.tenantId, [row.id]);
  const [contract] = await tx
    .select()
    .from(c.contracts)
    .where(
      and(
        eq(c.contracts.tenantId, context.tenantId),
        eq(c.contracts.id, row.contractId),
      ),
    )
    .limit(1)
    .for("update");
  if (!contract) throw new OperationError(404, "Contract not found");
  const co = domainChangeOrder(row, lines, contract);
  const computed = await changeOrderContentHash(co);
  const acceptance = input.customerAcceptance;
  // A replay of the transition this request already applied is answered with the
  // persisted row; no second billing milestone is written.
  if (
    row.lockVersion === input.expectedLockVersion + 1 &&
    row.state === input.to
  ) {
    if (input.to === "approved" && row.approvedBy === context.userId)
      return serialized(row, lines);
    if (
      input.to === "customer-accepted" &&
      acceptance !== undefined &&
      row.customerSignerName === acceptance.signerName &&
      row.customerAcceptedAt?.getTime() === Date.parse(acceptance.acceptedAt) &&
      row.contentHash === acceptance.contentHash
    )
      return serialized(row, lines);
    if (input.to !== "approved" && input.to !== "customer-accepted")
      return serialized(row, lines);
  }
  if (row.lockVersion !== input.expectedLockVersion)
    throw new OperationError(409, "Change order changed; reload and retry");
  const next = transitionChangeOrder(co, input.to, {
    actorId: context.userId,
    actorRole: domainRole(context.role),
    now: input.now,
    customerAcceptance: acceptance,
    computedContentHash: computed,
  });
  const patch: Partial<Row> = {
    state: next.state,
    lockVersion: row.lockVersion + 1,
  };
  if (input.to === "approved") {
    patch.approvedBy = next.approvedBy;
    patch.contentHash = computed;
  }
  if (input.to === "customer-accepted") {
    const evidence = next.customerAcceptance;
    if (!evidence)
      throw new ChangeOrderError(
        "Customer acceptance evidence is required to accept a change order.",
      );
    patch.customerSignerName = evidence.signerName;
    patch.customerAcceptedAt = new Date(evidence.acceptedAt);
    patch.contentHash = evidence.contentHash;
  }
  const [updated] = await tx
    .update(c.changeOrders)
    .set(patch)
    .where(
      and(
        eq(c.changeOrders.tenantId, context.tenantId),
        eq(c.changeOrders.id, row.id),
      ),
    )
    .returning();
  if (!updated)
    throw new OperationError(503, "Change order could not be updated");
  if (input.to === "customer-accepted") {
    const [priorMilestone] = await tx
      .select({ id: c.billingMilestones.id })
      .from(c.billingMilestones)
      .where(
        and(
          eq(c.billingMilestones.tenantId, context.tenantId),
          eq(c.billingMilestones.changeOrderId, row.id),
        ),
      )
      .limit(1);
    if (!priorMilestone) {
      const sequence = await nextBillingSequence(
        tx,
        context.tenantId,
        row.contractId,
      );
      const milestone = changeOrderMilestone({
        id: crypto.randomUUID(),
        sequence,
        changeOrderId: row.id,
        label: `Change order #${row.sequence}`,
        delta: {
          currency: updated.currency as Currency,
          amountMinor: updated.deltaMinor,
        },
      });
      await tx.insert(c.billingMilestones).values({
        id: milestone.id,
        tenantId: context.tenantId,
        contractId: row.contractId,
        sequence: milestone.sequence,
        kind: milestone.kind,
        label: milestone.label,
        amountMinor: milestone.amount.amountMinor,
        currency: milestone.amount.currency,
        trigger: milestone.trigger as unknown as Record<string, unknown>,
        changeOrderId: row.id,
      });
    }
  }
  return serialized(updated, lines);
}

export async function changeOrderAction(
  db: Database,
  context: Context,
  id: string,
  raw: unknown,
) {
  requireUuid(id, "Change order");
  const input = parse(actionInput, raw);
  if (input.action === "edit") manager(context);
  return db.transaction(async (tx) => {
    await lockEventKey(tx, context.tenantId, input.idempotencyKey);
    const [row] = await tx
      .select()
      .from(c.changeOrders)
      .where(
        and(
          eq(c.changeOrders.tenantId, context.tenantId),
          eq(c.changeOrders.id, id),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) throw new OperationError(404, "Change order not found");
    if (input.action === "edit") return edit(tx, context.tenantId, row, input);
    if (input.to === undefined || input.now === undefined)
      throw new OperationError(
        400,
        "A target state and timestamp are required",
      );
    return transition(tx, context, row, {
      ...input,
      to: input.to,
      now: input.now,
    });
  });
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function body(request: Request) {
  return readJsonBody(request, {
    limit: 262144,
    keepBom: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Change-order input exceeds 256 KiB")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}

function method(request: Request, allowed: readonly string[]) {
  if (request.method !== "GET") assertSameOrigin(request);
  if (!allowed.includes(request.method))
    throw new OperationError(405, "Method not allowed");
}

export function handleContractChangeOrders(
  request: Request,
  params: { id: string },
) {
  return withDatabase(async () => {
    try {
      method(request, ["GET", "POST"]);
      const { db, context } = await authorize(request);
      const data =
        request.method === "GET"
          ? await listChangeOrders(db, context, params.id)
          : await createChangeOrder(
              db,
              context,
              params.id,
              await body(request),
            );
      return Response.json(data, { headers: privateHeaders });
    } catch (error) {
      return changeOrderErrorResponse(error);
    }
  });
}

export function handleChangeOrder(request: Request, params: { id: string }) {
  return withDatabase(async () => {
    try {
      method(request, ["GET"]);
      const { db, context } = await authorize(request);
      return Response.json(await getChangeOrder(db, context, params.id), {
        headers: privateHeaders,
      });
    } catch (error) {
      return changeOrderErrorResponse(error);
    }
  });
}

export function handleChangeOrderAction(
  request: Request,
  params: { id: string },
) {
  return withDatabase(async () => {
    try {
      method(request, ["POST"]);
      const { db, context } = await authorize(request);
      return Response.json(
        await changeOrderAction(db, context, params.id, await body(request)),
        { headers: privateHeaders },
      );
    } catch (error) {
      return changeOrderErrorResponse(error);
    }
  });
}

const idempotencyConstraints = new Set([
  "change_orders_pkey",
  "change_orders_tenant_id_id_unique",
  "change_orders_tenant_id_contract_id_sequence_unique",
  "billing_milestones_tenant_id_contract_id_sequence_unique",
]);

function isIdempotencyConflict(error: unknown) {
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
      idempotencyConstraints.has(constraint)
    )
      return true;
  }
  return false;
}

/**
 * Deliberate domain rejections surface their message as 422. Anything unexpected is
 * reported and answered generically so internals never reach a client.
 */
export function changeOrderErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof ChangeOrderError || error instanceof BillingError)
    return reply(error.message, 422);
  if (error instanceof ZodError)
    return reply("Provide valid change-order details", 422);
  if (isIdempotencyConflict(error))
    return reply("Idempotency key reused for a different action", 409);
  reportServerError(error, { route: "change-orders", status: 503 });
  return reply("Change orders are unavailable. Please retry.", 503);
}
