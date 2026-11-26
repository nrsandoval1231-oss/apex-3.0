import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import * as de from "../../../../packages/database/src/schema-designer-estimates";
import * as est from "../../../../packages/database/src/schema-estimates";
import {
  EstimateBlockedError,
  EstimateInputError,
  approveEstimate,
  estimateQuantityFact,
  evaluateEstimate,
  newEstimateDraft,
  repinEstimateQuantities,
  reviseEstimate,
  verifyApprovedEstimate,
  type ApprovedEstimate,
  type EstimateContent,
  type EstimateEvaluation,
  type EstimateLine,
  type EstimateQuantityFact,
  type EstimateQuantitySourcePin,
} from "../../../../packages/domain/src/estimate";
import { canonicalProposalJson } from "../../../../packages/domain/src/proposal";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { withDatabase, type Database } from "./db";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";

type Row = typeof est.estimates.$inferSelect;
type Source = typeof de.designerEstimates.$inferSelect;

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(403, "A manager is required for estimates");
}
async function sha256(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
const withoutKey = <T extends { idempotencyKey: string }>(input: T) => {
  const { idempotencyKey: _key, ...rest } = input;
  return rest;
};
const requestDigest = (value: unknown) => sha256(canonicalProposalJson(value));
const now = () => new Date().toISOString();
const txt = (max: number) => z.string().trim().min(1).max(max);
const optionalDate = z.string().trim().min(1).max(40);

// --- request shapes -----------------------------------------------------------------

export const estimateCreateInput = z
  .object({
    idempotencyKey: z.string().uuid(),
    opportunityId: z.string().uuid(),
    designerEstimateId: z.string().uuid().optional(),
    quantityCodes: z.array(txt(200)).max(100).optional(),
  })
  .strict()
  .refine((value) => !value.quantityCodes?.length || value.designerEstimateId);

const basisInput = z
  .object({
    reference: txt(2000),
    recordedOn: optionalDate,
    validThrough: optionalDate.optional(),
  })
  .strict();
const priceInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("unit"),
      unitPriceCents: z.number().int(),
      unit: txt(40),
      basis: basisInput,
    })
    .strict(),
  z
    .object({
      kind: z.literal("lump-sum"),
      amountCents: z.number().int(),
      basis: basisInput,
    })
    .strict(),
  z
    .object({
      kind: z.literal("not-applicable"),
      reason: txt(2000),
      decidedOn: optionalDate,
    })
    .strict(),
]);
const lineInput = z
  .object({
    id: txt(200),
    scopeId: txt(200),
    description: txt(2000),
    kind: z.enum(["direct", "allowance", "tax"]),
    allowance: z
      .object({ customerLabel: txt(2000), qualification: txt(2000) })
      .strict()
      .optional(),
    quantity: z
      .discriminatedUnion("source", [
        z.object({ source: z.literal("design"), code: txt(200) }).strict(),
        z
          .object({
            source: z.literal("manual"),
            value: z.string().max(40),
            unit: z.string().max(40),
            provenance: z.string().max(2000),
          })
          .strict(),
      ])
      .nullable(),
    price: priceInput.nullable(),
  })
  .strict();
const feeInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("percentage"),
      rateBps: z.number().int(),
      basisKinds: z.array(z.enum(["direct", "allowance"])).max(2),
      reference: z.string().max(2000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("fixed"),
      amountCents: z.number().int(),
      reference: z.string().max(2000),
    })
    .strict(),
]);
export const estimateEditInput = z
  .object({
    version: z.number().int().positive(),
    idempotencyKey: z.string().uuid(),
    lines: z.array(lineInput).max(500).optional(),
    fee: feeInput.nullable().optional(),
    disclosure: z.enum(["total-only", "summary"]).optional(),
  })
  .strict();
export const estimateActionInput = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("approve"),
      version: z.number().int().positive(),
      idempotencyKey: z.string().uuid(),
      quantitiesReviewed: z.boolean(),
      ownerException: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("revise"),
      version: z.number().int().positive(),
      idempotencyKey: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("repin"),
      version: z.number().int().positive(),
      idempotencyKey: z.string().uuid(),
      designerEstimateId: z.string().uuid(),
    })
    .strict(),
]);

function parse<T>(
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new OperationError(400, "Provide valid estimate details");
  return parsed.data;
}

// --- sources and projection ----------------------------------------------------------

async function loadSource(
  db: Database,
  context: Context,
  id: string,
): Promise<Source | undefined> {
  const [row] = await db
    .select()
    .from(de.designerEstimates)
    .where(
      and(
        eq(de.designerEstimates.tenantId, context.tenantId),
        eq(de.designerEstimates.id, id),
      ),
    );
  return row;
}
async function currentRevision(
  db: Database,
  tenantId: string,
  designId: string,
) {
  const [row] = await db
    .select({ id: d.designRevisions.id, revision: d.designRevisions.revision })
    .from(d.designRevisions)
    .where(
      and(
        eq(d.designRevisions.tenantId, tenantId),
        eq(d.designRevisions.designId, designId),
      ),
    )
    .orderBy(desc(d.designRevisions.revision))
    .limit(1);
  return row;
}
type SourceQuantity = {
  code: string;
  value: number;
  unit: string;
  calcId: string;
  basis: "geometry-derived" | "construction-assumption";
};
const sourceQuantities = (source: Source) =>
  source.quantities as unknown as SourceQuantity[];
const ledgerEntry = (source: Source, calcId: string) =>
  (
    source.calcLedger as unknown as {
      id: string;
      label?: string;
      formula: string;
    }[]
  ).find((entry) => entry.id === calcId);
function pinOf(source: Source): EstimateQuantitySourcePin {
  return {
    designRevisionId: source.designRevisionId,
    designRevision: source.designRevision,
    sourceEstimateId: source.id,
    quantityModelVersion: source.quantityModelVersion,
    quantityPayloadSha256: source.quantityPayloadSha256,
  };
}
/** A fact is always rebuilt from the pinned immutable source row, never taken from a client. */
async function factFor(
  source: Source,
  code: string,
): Promise<{ fact: EstimateQuantityFact; label: string }> {
  const quantity = sourceQuantities(source).find((item) => item.code === code);
  const entry = quantity && ledgerEntry(source, quantity.calcId);
  if (!quantity || !entry)
    throw new OperationError(
      422,
      `The Designer source has no quantity ${code} with its calculation`,
    );
  return {
    label: entry.label ?? code,
    fact: await estimateQuantityFact({
      quantity,
      ledgerEntry: entry,
      sourceRevisionId: source.designRevisionId,
      basis: quantity.basis,
    }),
  };
}

function projection(
  row: { id: string; tenantId: string },
  content: EstimateContent,
  evaluation: EstimateEvaluation,
): (typeof est.estimateLines.$inferInsert)[] {
  return content.lines.map((line, position) => {
    const evaluated = evaluation.lines[position];
    const price = line.price;
    return {
      id: crypto.randomUUID(),
      tenantId: row.tenantId,
      estimateId: row.id,
      lineId: line.id,
      position,
      scopeId: line.scopeId,
      kind: line.kind,
      description: line.description,
      quantityCode:
        line.quantity?.source === "design" ? line.quantity.fact.code : null,
      quantity: evaluated?.quantity ?? null,
      unit: evaluated?.unit ?? null,
      priceKind: price?.kind ?? null,
      unitPriceCents: price?.kind === "unit" ? price.unitPriceCents : null,
      extendedCents: evaluated?.extendedCents ?? null,
      basisReference:
        price && price.kind !== "not-applicable" ? price.basis.reference : null,
    };
  });
}
async function writeLines(
  tx: Database,
  row: { id: string; tenantId: string },
  content: EstimateContent,
  evaluation: EstimateEvaluation,
) {
  await tx
    .delete(est.estimateLines)
    .where(
      and(
        eq(est.estimateLines.tenantId, row.tenantId),
        eq(est.estimateLines.estimateId, row.id),
      ),
    );
  const rows = projection(row, content, evaluation);
  if (rows.length) await tx.insert(est.estimateLines).values(rows);
}

// --- views ----------------------------------------------------------------------------

const contentOf = (row: Row) => row.content as unknown as EstimateContent;

function approvedFrom(row: Row): ApprovedEstimate {
  return {
    status: "approved",
    content: contentOf(row),
    digest: row.digest!,
    totals: row.totals as unknown as ApprovedEstimate["totals"],
    approval: {
      approvedBy: row.approvedBy!,
      role: row.approverRole as "admin" | "manager",
      approvedAt: row.approvedAt!.toISOString(),
      preparedBy: contentOf(row).preparedBy,
      selfApproved: row.selfApproved,
      quantitiesReviewed: row.quantitiesReviewed!,
      digest: row.digest!,
    },
  };
}
/** Loads an approved estimate and proves it is untampered; used by Proposal Studio. */
export async function loadApprovedEstimate(
  db: Database,
  context: Context,
  id: string,
  opportunityId: string,
): Promise<{ row: Row; approved: ApprovedEstimate }> {
  const [row] = await db
    .select()
    .from(est.estimates)
    .where(
      and(
        eq(est.estimates.tenantId, context.tenantId),
        eq(est.estimates.id, id),
        eq(est.estimates.opportunityId, opportunityId),
      ),
    );
  if (!row)
    throw new OperationError(404, "Estimate not found for this opportunity");
  if (row.status !== "approved")
    throw new OperationError(
      422,
      "Only an approved estimate can price a proposal",
    );
  const approved = approvedFrom(row);
  const integrity = await verifyApprovedEstimate(approved);
  if (!integrity.ok) throw new OperationError(422, integrity.reasons.join(" "));
  return { row, approved };
}
export async function currentDesignRevisionIdFor(
  db: Database,
  tenantId: string,
  row: Pick<Row, "designId">,
) {
  if (!row.designId) return null;
  return (await currentRevision(db, tenantId, row.designId))?.id ?? null;
}

async function view(db: Database, context: Context, row: Row) {
  const content = contentOf(row);
  const current = row.designId
    ? await currentRevision(db, context.tenantId, row.designId)
    : undefined;
  const evaluation = evaluateEstimate(content, {
    asOf: now(),
    ...(row.designId ? { currentDesignRevisionId: current?.id ?? null } : {}),
  });
  const source = row.designerEstimateId
    ? await loadSource(db, context, row.designerEstimateId)
    : undefined;
  const [candidate] =
    row.designId && current
      ? await db
          .select()
          .from(de.designerEstimates)
          .where(
            and(
              eq(de.designerEstimates.tenantId, context.tenantId),
              eq(de.designerEstimates.designId, row.designId),
              eq(de.designerEstimates.designRevisionId, current.id),
            ),
          )
          .orderBy(desc(de.designerEstimates.revision))
          .limit(1)
      : [];
  const events = await db
    .select()
    .from(est.estimateEvents)
    .where(
      and(
        eq(est.estimateEvents.tenantId, context.tenantId),
        eq(est.estimateEvents.estimateId, row.id),
      ),
    )
    .orderBy(asc(est.estimateEvents.createdAt));
  return {
    id: row.id,
    estimateKey: row.estimateKey,
    opportunityId: row.opportunityId,
    revision: row.revision,
    status: row.status as "draft" | "approved",
    version: row.lockVersion,
    content,
    evaluation,
    digest: row.digest,
    totals: row.totals,
    supersedesId: row.supersedesId,
    supersedesDigest: row.supersedesDigest,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    approval: row.approvedAt
      ? {
          approvedBy: row.approvedBy,
          role: row.approverRole,
          approvedAt: row.approvedAt.toISOString(),
          selfApproved: row.selfApproved,
          quantitiesReviewed: row.quantitiesReviewed,
        }
      : null,
    source: source
      ? {
          designerEstimateId: source.id,
          designRevisionId: source.designRevisionId,
          designRevision: source.designRevision,
          currentDesignRevisionId: current?.id ?? null,
          stale: current ? current.id !== source.designRevisionId : false,
          quantityModelVersion: source.quantityModelVersion,
          quantities: sourceQuantities(source).map((quantity) => ({
            ...quantity,
            label: ledgerEntry(source, quantity.calcId)?.label ?? quantity.code,
          })),
          repinCandidate:
            candidate && candidate.id !== source.id
              ? { id: candidate.id, designRevision: candidate.designRevision }
              : null,
        }
      : null,
    events: events.map((event) => ({
      id: event.id,
      type: event.eventType,
      actorId: event.actorId,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      payload: event.payload,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

export type EstimateView = Awaited<ReturnType<typeof view>>;

// --- reads ----------------------------------------------------------------------------

export async function listEstimates(
  db: Database,
  context: Context,
  opportunityId: string,
  status?: string,
) {
  manager(context);
  if (!z.string().uuid().safeParse(opportunityId).success)
    throw new OperationError(400, "Provide a valid opportunity id");
  if (status !== undefined && status !== "draft" && status !== "approved")
    throw new OperationError(400, "Use draft or approved");
  const rows = await db
    .select()
    .from(est.estimates)
    .where(
      and(
        eq(est.estimates.tenantId, context.tenantId),
        eq(est.estimates.opportunityId, opportunityId),
        ...(status ? [eq(est.estimates.status, status)] : []),
      ),
    )
    .orderBy(desc(est.estimates.createdAt), desc(est.estimates.revision))
    .limit(100);
  return Promise.all(
    rows.map(async (row) => {
      const current = row.designId
        ? await currentRevision(db, context.tenantId, row.designId)
        : undefined;
      const evaluation = evaluateEstimate(contentOf(row), {
        asOf: now(),
        ...(row.designId
          ? { currentDesignRevisionId: current?.id ?? null }
          : {}),
      });
      return {
        id: row.id,
        estimateKey: row.estimateKey,
        opportunityId: row.opportunityId,
        revision: row.revision,
        status: row.status as "draft" | "approved",
        version: row.lockVersion,
        digest: row.digest,
        totalCents:
          (row.totals as { totalCents?: number } | null)?.totalCents ??
          evaluation.totals?.totalCents ??
          null,
        blockerCount: evaluation.blockers.length,
        stale: evaluation.blockers.some(
          (blocker) => blocker.code === "design-revision-stale",
        ),
        approvedAt: row.approvedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      };
    }),
  );
}

export async function getEstimate(db: Database, context: Context, id: string) {
  manager(context);
  if (!z.string().uuid().safeParse(id).success)
    throw new OperationError(404, "Estimate not found");
  const [row] = await db
    .select()
    .from(est.estimates)
    .where(
      and(
        eq(est.estimates.tenantId, context.tenantId),
        eq(est.estimates.id, id),
      ),
    );
  if (!row) throw new OperationError(404, "Estimate not found");
  return view(db, context, row);
}

// --- writes ---------------------------------------------------------------------------

async function lockKey(tx: Database, tenantId: string, key: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tenantId + ":estimate:" + key},0))`,
  );
}
async function priorEvent(tx: Database, tenantId: string, key: string) {
  const [event] = await tx
    .select()
    .from(est.estimateEvents)
    .where(
      and(
        eq(est.estimateEvents.tenantId, tenantId),
        eq(est.estimateEvents.idempotencyKey, key),
      ),
    );
  return event;
}
async function loadForUpdate(tx: Database, tenantId: string, id: string) {
  const [row] = await tx
    .select()
    .from(est.estimates)
    .where(and(eq(est.estimates.tenantId, tenantId), eq(est.estimates.id, id)))
    .for("update");
  if (!row) throw new OperationError(404, "Estimate not found");
  return row;
}
async function recordEvent(
  tx: Database,
  context: Context,
  row: { id: string },
  type: (typeof est.estimateEvents.$inferInsert)["eventType"],
  from: string | null,
  to: string,
  payload: Record<string, unknown>,
  key: string,
  requestHash: string,
) {
  await tx.insert(est.estimateEvents).values({
    id: crypto.randomUUID(),
    tenantId: context.tenantId,
    estimateId: row.id,
    actorId: context.userId,
    eventType: type,
    fromStatus: from,
    toStatus: to,
    payload,
    idempotencyKey: key,
    requestHash,
  });
}

export async function createEstimate(
  db: Database,
  context: Context,
  raw: unknown,
) {
  manager(context);
  const input = parse(estimateCreateInput, raw);
  const requestHash = await requestDigest({
    opportunityId: input.opportunityId,
    designerEstimateId: input.designerEstimateId ?? null,
    quantityCodes: input.quantityCodes ?? [],
  });
  return db.transaction(async (rawTx) => {
    const tx = rawTx as unknown as Database;
    await lockKey(tx, context.tenantId, input.idempotencyKey);
    const [prior] = await tx
      .select()
      .from(est.estimates)
      .where(
        and(
          eq(est.estimates.tenantId, context.tenantId),
          eq(est.estimates.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (prior) {
      if (prior.requestHash !== requestHash)
        throw new OperationError(
          409,
          "This idempotency key belongs to a different estimate request",
        );
      return view(tx, context, prior);
    }
    const [lead] = await tx
      .select({ id: s.leads.id })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.tenantId, context.tenantId),
          eq(s.leads.id, input.opportunityId),
        ),
      );
    if (!lead) throw new OperationError(404, "Opportunity not found");
    let source: Source | undefined;
    const lines: EstimateLine[] = [];
    if (input.designerEstimateId) {
      source = await loadSource(tx, context, input.designerEstimateId);
      if (!source || source.opportunityId !== input.opportunityId)
        throw new OperationError(
          404,
          "Designer quantity source not found for this opportunity",
        );
      const codes = input.quantityCodes ?? [];
      if (new Set(codes).size !== codes.length)
        throw new OperationError(400, "Choose each quantity once");
      for (const code of codes) {
        const { fact, label } = await factFor(source, code);
        lines.push({
          id: `q:${code}`,
          scopeId: `design:${code}`,
          description: label,
          kind: "direct",
          quantity: { source: "design", fact },
          price: null,
        });
      }
    }
    const id = crypto.randomUUID();
    const key = crypto.randomUUID();
    const content = newEstimateDraft({
      schemaVersion: 1,
      estimateId: key,
      revision: 1,
      opportunityId: input.opportunityId,
      currency: "USD",
      preparedBy: context.userId,
      quantitySource: source ? pinOf(source) : null,
      lines,
      fee: null,
      disclosure: "summary",
      supersedes: null,
    }).content;
    const [row] = await tx
      .insert(est.estimates)
      .values({
        id,
        tenantId: context.tenantId,
        opportunityId: input.opportunityId,
        estimateKey: key,
        revision: 1,
        status: "draft",
        designId: source?.designId ?? null,
        designRevisionId: source?.designRevisionId ?? null,
        designRevision: source?.designRevision ?? null,
        designerEstimateId: source?.id ?? null,
        content: content as unknown as Record<string, unknown>,
        createdBy: context.userId,
        updatedBy: context.userId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
      })
      .returning();
    const evaluation = evaluateEstimate(content, {
      asOf: now(),
      currentDesignRevisionId: source
        ? ((await currentRevision(tx, context.tenantId, source.designId))?.id ??
          null)
        : undefined,
    });
    await writeLines(tx, row, content, evaluation);
    await recordEvent(
      tx,
      context,
      row,
      "created",
      null,
      "draft",
      {
        designerEstimateId: source?.id ?? null,
        quantityCodes: input.quantityCodes ?? [],
      },
      input.idempotencyKey,
      requestHash,
    );
    return view(tx, context, row);
  });
}

/** Sticky authorship: a price keeps who recorded it unless the price itself changed. */
function sameWithoutActor(a: unknown, b: unknown) {
  const strip = (value: unknown) => {
    if (!value || typeof value !== "object") return value;
    const {
      recordedBy: _r,
      decidedBy: _d,
      ...rest
    } = value as Record<string, unknown>;
    return rest;
  };
  return canonicalProposalJson(strip(a)) === canonicalProposalJson(strip(b));
}

export async function editEstimate(
  db: Database,
  context: Context,
  id: string,
  raw: unknown,
) {
  manager(context);
  const input = parse(estimateEditInput, raw);
  const requestHash = await requestDigest({ id, ...withoutKey(input) });
  return db.transaction(async (rawTx) => {
    const tx = rawTx as unknown as Database;
    await lockKey(tx, context.tenantId, input.idempotencyKey);
    const prior = await priorEvent(tx, context.tenantId, input.idempotencyKey);
    if (prior) {
      if (prior.requestHash !== requestHash || prior.estimateId !== id)
        throw new OperationError(
          409,
          "Idempotency key reused for a different edit",
        );
      return getEstimateIn(tx, context, id);
    }
    const row = await loadForUpdate(tx, context.tenantId, id);
    if (row.status !== "draft")
      throw new OperationError(
        409,
        "An approved estimate cannot be edited; create a new revision",
      );
    if (row.lockVersion !== input.version)
      throw new OperationError(
        409,
        "This estimate changed since you opened it. Reload and try again.",
      );
    const previous = contentOf(row);
    const source = row.designerEstimateId
      ? await loadSource(tx, context, row.designerEstimateId)
      : undefined;
    const lines: EstimateLine[] = [];
    for (const line of input.lines ?? previous.lines) {
      const incoming = line as z.infer<typeof lineInput> | EstimateLine;
      const old = previous.lines.find((item) => item.id === incoming.id);
      let quantity: EstimateLine["quantity"];
      if (incoming.quantity === null) quantity = null;
      else if (incoming.quantity.source === "design") {
        if (!source)
          throw new OperationError(
            422,
            "This estimate has no Designer quantity source",
          );
        const code =
          "code" in incoming.quantity
            ? incoming.quantity.code
            : incoming.quantity.fact.code;
        quantity = {
          source: "design",
          fact: (await factFor(source, code)).fact,
        };
      } else {
        quantity = {
          source: "manual",
          value: incoming.quantity.value,
          unit: incoming.quantity.unit,
          provenance: incoming.quantity.provenance,
        };
      }
      let price: EstimateLine["price"] = null;
      const p = incoming.price;
      if (p) {
        const actor =
          old?.price && sameWithoutActor(old.price, p)
            ? old.price.kind === "not-applicable"
              ? old.price.decidedBy
              : old.price.basis.recordedBy
            : context.userId;
        price =
          p.kind === "not-applicable"
            ? {
                kind: "not-applicable",
                reason: p.reason,
                decidedBy: actor,
                decidedOn: p.decidedOn,
              }
            : p.kind === "unit"
              ? {
                  kind: "unit",
                  unitPriceCents: p.unitPriceCents,
                  unit: p.unit,
                  basis: { ...p.basis, recordedBy: actor },
                }
              : {
                  kind: "lump-sum",
                  amountCents: p.amountCents,
                  basis: { ...p.basis, recordedBy: actor },
                };
      }
      lines.push({
        id: incoming.id,
        scopeId: incoming.scopeId,
        description: incoming.description,
        kind: incoming.kind,
        ...(incoming.allowance ? { allowance: incoming.allowance } : {}),
        quantity,
        price,
      });
    }
    let content: EstimateContent;
    try {
      content = newEstimateDraft({
        ...previous,
        lines,
        ...(input.fee !== undefined
          ? { fee: input.fee as EstimateContent["fee"] }
          : {}),
        ...(input.disclosure ? { disclosure: input.disclosure } : {}),
      }).content;
    } catch (error) {
      if (error instanceof EstimateInputError)
        throw new OperationError(422, error.message);
      throw error;
    }
    const [updated] = await tx
      .update(est.estimates)
      .set({
        content: content as unknown as Record<string, unknown>,
        lockVersion: row.lockVersion + 1,
        updatedBy: context.userId,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(est.estimates.tenantId, context.tenantId),
          eq(est.estimates.id, id),
          eq(est.estimates.lockVersion, input.version),
        ),
      )
      .returning();
    if (!updated)
      throw new OperationError(
        409,
        "This estimate changed since you opened it. Reload and try again.",
      );
    const current = row.designId
      ? await currentRevision(tx, context.tenantId, row.designId)
      : undefined;
    const evaluation = evaluateEstimate(content, {
      asOf: now(),
      ...(row.designId ? { currentDesignRevisionId: current?.id ?? null } : {}),
    });
    await writeLines(tx, updated, content, evaluation);
    await recordEvent(
      tx,
      context,
      updated,
      "edited",
      "draft",
      "draft",
      { lineCount: lines.length, blockers: evaluation.blockers.length },
      input.idempotencyKey,
      requestHash,
    );
    return view(tx, context, updated);
  });
}

async function getEstimateIn(tx: Database, context: Context, id: string) {
  const [row] = await tx
    .select()
    .from(est.estimates)
    .where(
      and(
        eq(est.estimates.tenantId, context.tenantId),
        eq(est.estimates.id, id),
      ),
    );
  if (!row) throw new OperationError(404, "Estimate not found");
  return view(tx, context, row);
}

export async function estimateAction(
  db: Database,
  context: Context,
  id: string,
  raw: unknown,
) {
  manager(context);
  const input = parse(estimateActionInput, raw);
  const requestHash = await requestDigest({ id, ...withoutKey(input) });
  return db.transaction(async (rawTx) => {
    const tx = rawTx as unknown as Database;
    await lockKey(tx, context.tenantId, input.idempotencyKey);
    const prior = await priorEvent(tx, context.tenantId, input.idempotencyKey);
    if (prior) {
      // A revise event belongs to the NEW row; look the result up from it.
      const [mine] = await tx
        .select({ id: est.estimates.id })
        .from(est.estimates)
        .where(
          and(
            eq(est.estimates.tenantId, context.tenantId),
            eq(est.estimates.id, prior.estimateId),
          ),
        );
      const sourceId = (prior.payload as { supersedesId?: string })
        .supersedesId;
      if (
        prior.requestHash !== requestHash ||
        !mine ||
        (prior.estimateId !== id && sourceId !== id)
      )
        throw new OperationError(
          409,
          "Idempotency key reused for a different action",
        );
      return getEstimateIn(tx, context, prior.estimateId);
    }
    const row = await loadForUpdate(tx, context.tenantId, id);
    if (row.lockVersion !== input.version)
      throw new OperationError(
        409,
        "This estimate changed since you opened it. Reload and try again.",
      );
    if (input.action === "approve") {
      if (row.status !== "draft")
        throw new OperationError(409, "This estimate is already approved");
      const own =
        context.userId === row.createdBy || context.userId === row.updatedBy;
      if (input.ownerException && context.role !== "admin")
        throw new OperationError(
          403,
          "Only a workspace administrator can use the owner exception",
        );
      if (input.ownerException && !own)
        throw new OperationError(
          403,
          "The owner exception applies only to approving your own estimate",
        );
      if (own && !input.ownerException)
        throw new OperationError(
          403,
          "An estimate cannot be approved by the person who prepared it. Ask another manager or administrator" +
            (context.role === "admin"
              ? ", or approve as owner exception."
              : "."),
        );
      const currentId = await currentDesignRevisionIdFor(
        tx,
        context.tenantId,
        row,
      );
      const approvedAt = now();
      let approved: ApprovedEstimate;
      try {
        approved = await approveEstimate(
          { status: "draft", content: contentOf(row) },
          {
            approvedBy: context.userId,
            role: context.role,
            approvedAt,
            quantitiesReviewed: input.quantitiesReviewed,
            lastEditedBy: row.updatedBy,
            ...(input.ownerException ? { ownerException: true } : {}),
          },
          { currentDesignRevisionId: row.designId ? currentId : undefined },
        );
      } catch (error) {
        if (error instanceof EstimateBlockedError)
          throw new OperationError(422, error.message);
        if (error instanceof EstimateInputError)
          throw new OperationError(422, error.message);
        throw error;
      }
      const evaluation = evaluateEstimate(approved.content, {
        asOf: approvedAt,
        currentDesignRevisionId: row.designId ? currentId : undefined,
      });
      await writeLines(tx, row, approved.content, evaluation);
      const [updated] = await tx
        .update(est.estimates)
        .set({
          status: "approved",
          content: approved.content as unknown as Record<string, unknown>,
          digest: approved.digest,
          totals: approved.totals as unknown as Record<string, unknown>,
          approvedBy: context.userId,
          approverRole: context.role,
          approvedAt: new Date(approvedAt),
          selfApproved: approved.approval.selfApproved,
          quantitiesReviewed: input.quantitiesReviewed,
          lockVersion: row.lockVersion + 1,
        })
        .where(
          and(
            eq(est.estimates.tenantId, context.tenantId),
            eq(est.estimates.id, id),
            eq(est.estimates.lockVersion, input.version),
          ),
        )
        .returning();
      if (!updated)
        throw new OperationError(
          409,
          "This estimate changed since you opened it. Reload and try again.",
        );
      await recordEvent(
        tx,
        context,
        updated,
        "approved",
        "draft",
        "approved",
        {
          digest: approved.digest,
          totalCents: approved.totals.totalCents,
          selfApproved: approved.approval.selfApproved,
          ownerException: approved.approval.selfApproved,
          quantitiesReviewed: input.quantitiesReviewed,
          approverRole: context.role,
        },
        input.idempotencyKey,
        requestHash,
      );
      return view(tx, context, updated);
    }
    if (input.action === "repin") {
      if (row.status !== "draft")
        throw new OperationError(409, "Only a draft estimate can be re-pinned");
      if (!row.designId || !row.designerEstimateId)
        throw new OperationError(
          422,
          "This estimate has no design quantity source",
        );
      const source = await loadSource(tx, context, input.designerEstimateId);
      const current = await currentRevision(tx, context.tenantId, row.designId);
      if (
        !source ||
        source.designId !== row.designId ||
        source.opportunityId !== row.opportunityId
      )
        throw new OperationError(
          404,
          "Designer quantity source not found for this design",
        );
      if (!current || source.designRevisionId !== current.id)
        throw new OperationError(
          422,
          "Re-pin to a Designer quantity source made from the design's current revision",
        );
      const previous = contentOf(row);
      const facts: EstimateQuantityFact[] = [];
      for (const quantity of sourceQuantities(source))
        facts.push((await factFor(source, quantity.code)).fact);
      const content = newEstimateDraft(
        repinEstimateQuantities(previous, pinOf(source), facts),
      ).content;
      const [updated] = await tx
        .update(est.estimates)
        .set({
          content: content as unknown as Record<string, unknown>,
          designRevisionId: source.designRevisionId,
          designRevision: source.designRevision,
          designerEstimateId: source.id,
          lockVersion: row.lockVersion + 1,
          updatedBy: context.userId,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(est.estimates.tenantId, context.tenantId),
            eq(est.estimates.id, id),
            eq(est.estimates.lockVersion, input.version),
          ),
        )
        .returning();
      if (!updated)
        throw new OperationError(
          409,
          "This estimate changed since you opened it. Reload and try again.",
        );
      const evaluation = evaluateEstimate(content, {
        asOf: now(),
        currentDesignRevisionId: current.id,
      });
      await writeLines(tx, updated, content, evaluation);
      await recordEvent(
        tx,
        context,
        updated,
        "repinned",
        "draft",
        "draft",
        {
          fromDesignerEstimateId: row.designerEstimateId,
          toDesignerEstimateId: source.id,
          blockers: evaluation.blockers.length,
        },
        input.idempotencyKey,
        requestHash,
      );
      return view(tx, context, updated);
    }
    // revise
    if (row.status !== "approved")
      throw new OperationError(409, "Revise an approved estimate");
    const [newer] = await tx
      .select({ id: est.estimates.id })
      .from(est.estimates)
      .where(
        and(
          eq(est.estimates.tenantId, context.tenantId),
          eq(est.estimates.estimateKey, row.estimateKey),
          eq(est.estimates.supersedesId, row.id),
        ),
      );
    if (newer)
      throw new OperationError(
        409,
        "A newer revision of this estimate already exists",
      );
    const approved = approvedFrom(row);
    let draft;
    try {
      draft = await reviseEstimate(approved, context.userId);
    } catch (error) {
      if (error instanceof EstimateInputError)
        throw new OperationError(422, error.message);
      throw error;
    }
    const newId = crypto.randomUUID();
    const [created] = await tx
      .insert(est.estimates)
      .values({
        id: newId,
        tenantId: context.tenantId,
        opportunityId: row.opportunityId,
        estimateKey: row.estimateKey,
        revision: draft.content.revision,
        status: "draft",
        designId: row.designId,
        designRevisionId: row.designRevisionId,
        designRevision: row.designRevision,
        designerEstimateId: row.designerEstimateId,
        content: draft.content as unknown as Record<string, unknown>,
        supersedesId: row.id,
        supersedesDigest: row.digest,
        createdBy: context.userId,
        updatedBy: context.userId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
      })
      .returning();
    const current = row.designId
      ? await currentRevision(tx, context.tenantId, row.designId)
      : undefined;
    const evaluation = evaluateEstimate(draft.content, {
      asOf: now(),
      ...(row.designId ? { currentDesignRevisionId: current?.id ?? null } : {}),
    });
    await writeLines(tx, created, draft.content, evaluation);
    await recordEvent(
      tx,
      context,
      created,
      "revised",
      null,
      "draft",
      { supersedesId: row.id, supersedesDigest: row.digest },
      input.idempotencyKey,
      requestHash,
    );
    return view(tx, context, created);
  });
}

// --- HTTP -----------------------------------------------------------------------------

const privateHeaders = { "Cache-Control": "private, no-store" };
function readBody(request: Request) {
  return readJsonBody(request, {
    limit: 262144,
    checkContentLength: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Request is too large")
          : new OperationError(400, "Invalid JSON"),
  });
}
const idempotencyConstraints = new Set([
  "estimates_idempotency",
  "estimate_events_idempotency",
  "estimates_one_open_draft",
  "estimates_key_revision",
]);
function isConflict(error: unknown) {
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
export function estimateErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof EstimateInputError) return reply(error.message, 422);
  if (error instanceof ZodError)
    return reply("Provide valid estimate details", 422);
  if (isConflict(error))
    return reply(
      "This estimate request conflicts with an existing record",
      409,
    );
  reportServerError(error, { route: "estimates", status: 503 });
  return reply("Estimates are unavailable. Please retry.", 503);
}

export function handleEstimates(
  request: Request,
  params: { id?: string; action?: boolean } = {},
) {
  return withDatabase(async () => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      const { db, context } = await authorize(request);
      const url = new URL(request.url);
      let data: unknown;
      if (request.method === "GET") {
        data = params.id
          ? await getEstimate(db, context, params.id)
          : await listEstimates(
              db,
              context,
              url.searchParams.get("opportunityId") ?? "",
              url.searchParams.get("status") ?? undefined,
            );
      } else if (request.method === "POST" && params.id && params.action)
        data = await estimateAction(
          db,
          context,
          params.id,
          await readBody(request),
        );
      else if (request.method === "POST" && !params.id)
        data = await createEstimate(db, context, await readBody(request));
      else if (request.method === "PATCH" && params.id && !params.action)
        data = await editEstimate(
          db,
          context,
          params.id,
          await readBody(request),
        );
      else throw new OperationError(405, "Method not allowed");
      return Response.json(data, {
        status: request.method === "POST" && !params.id ? 201 : 200,
        headers: privateHeaders,
      });
    } catch (error) {
      return estimateErrorResponse(error);
    }
  });
}
