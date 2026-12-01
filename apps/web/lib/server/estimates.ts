// The working estimate behind a proposal: one editable, versioned draft per opportunity.
// Staff (manager/admin) save it as they build it; amounts are always derived here from
// quantity x unit price and never accepted from a client. Generating a proposal freezes
// the derived inputs into an immutable version (see proposal-sources.ts).
import { and, eq, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import {
  assessEstimateCompleteness,
  estimateConfirmationCoverage,
  estimateDraftTotals,
  EstimateDraftError,
  ESTIMATE_CONFIRMATIONS,
  parseEstimateDraft,
  type EstimateConfirmationEvidence,
  type EstimateDraft,
} from "../../../../packages/domain/src/estimate-draft";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { withDatabase, type Database } from "./db";

/** Larger than the biggest draft the domain allows, even in 3-byte characters. */
export const ESTIMATE_BODY_LIMIT = 1048576;
export type EstimateRow = typeof p.estimates.$inferSelect;

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const uuid = z.string().uuid();
const saveInput = z
  .object({
    opportunityId: uuid,
    version: z.number().int().min(1).max(2147483647).optional(),
    content: z.unknown(),
    // The confirmations the person ticked since their last save. Only these are stamped.
    confirm: z.array(z.enum(ESTIMATE_CONFIRMATIONS)).max(5).optional(),
  })
  .strict();

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(403, "A manager is required for estimates");
}

async function opportunity(
  db: Database,
  context: Context,
  opportunityId: string,
) {
  const [lead] = await db
    .select()
    .from(s.leads)
    .where(
      and(
        eq(s.leads.tenantId, context.tenantId),
        eq(s.leads.id, opportunityId),
      ),
    );
  if (!lead) throw new OperationError(404, "Opportunity not found");
  const [customer] = lead.customerId
    ? await db
        .select({ id: s.customers.id })
        .from(s.customers)
        .where(
          and(
            eq(s.customers.tenantId, context.tenantId),
            eq(s.customers.id, lead.customerId),
          ),
        )
    : [];
  const [property] =
    customer && lead.propertyId
      ? await db
          .select({ id: s.properties.id })
          .from(s.properties)
          .where(
            and(
              eq(s.properties.tenantId, context.tenantId),
              eq(s.properties.customerId, customer.id),
              eq(s.properties.id, lead.propertyId),
            ),
          )
      : [];
  return {
    customerLinked: !!customer,
    propertyLinked: !!property,
    redacted: lead.redactedAt !== null,
  };
}

async function sha256(text: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

type StoredEvidence = EstimateRow["confirmationEvidence"];

/**
 * Settles the confirmations of a save. A confirmation whose covered content is exactly
 * what was confirmed keeps its author and time. A confirmation the person ticked in
 * this save (named in `confirm`) is stamped with the saving user and the database
 * clock. Any other ticked confirmation no longer matches what was confirmed, so the
 * server clears it: it is never restamped silently.
 */
async function settleConfirmations(
  content: EstimateDraft,
  previous: StoredEvidence,
  userId: string,
  at: string,
  confirm: ReadonlySet<string>,
): Promise<{ content: EstimateDraft; evidence: StoredEvidence }> {
  const coverage = estimateConfirmationCoverage(content);
  const evidence: StoredEvidence = {};
  const confirmations = { ...content.confirmations };
  for (const key of ESTIMATE_CONFIRMATIONS) {
    if (!content.confirmations[key]) continue;
    const hash = await sha256(coverage[key]);
    const earlier = previous[key];
    if (earlier && earlier.hash === hash) evidence[key] = earlier;
    else if (confirm.has(key)) evidence[key] = { by: userId, at, hash };
    else confirmations[key] = false;
  }
  return { content: { ...content, confirmations }, evidence };
}

/** Stored evidence that still matches the content it confirmed (without the hash). */
export async function validEvidence(
  content: EstimateDraft,
  stored: StoredEvidence,
): Promise<EstimateConfirmationEvidence> {
  const coverage = estimateConfirmationCoverage(content);
  const valid: EstimateConfirmationEvidence = {};
  for (const key of ESTIMATE_CONFIRMATIONS) {
    const entry = stored[key];
    if (
      content.confirmations[key] &&
      entry &&
      entry.hash === (await sha256(coverage[key]))
    )
      valid[key] = { by: entry.by, at: entry.at };
  }
  return valid;
}

export function estimateContent(row: EstimateRow): EstimateDraft {
  return parseEstimateDraft(row.content);
}

/** The estimate plus everything derived from it, for the form. Nothing here is client-supplied. */
async function present(
  tenantId: string,
  row: EstimateRow | null,
  project: {
    customerLinked: boolean;
    propertyLinked: boolean;
    redacted: boolean;
  },
) {
  if (!row)
    return { tenantId, estimate: null, totals: null, issues: [], project };
  const content = estimateContent(row);
  const evidence = await validEvidence(content, row.confirmationEvidence);
  return {
    tenantId,
    estimate: {
      id: row.id,
      opportunityId: row.opportunityId,
      version: row.version,
      updatedAt: row.updatedAt.toISOString(),
      confirmationEvidence: evidence,
      content,
    },
    totals: estimateDraftTotals(content),
    issues: assessEstimateCompleteness(content, {
      asOf: new Date().toISOString(),
      evidence,
    }),
    project,
  };
}

export async function getEstimate(
  db: Database,
  context: Context,
  opportunityId: string | null,
) {
  manager(context);
  if (!opportunityId || !uuid.safeParse(opportunityId).success)
    throw new OperationError(400, "Provide a valid opportunity");
  const project = await opportunity(db, context, opportunityId);
  const [row] = await db
    .select()
    .from(p.estimates)
    .where(
      and(
        eq(p.estimates.tenantId, context.tenantId),
        eq(p.estimates.opportunityId, opportunityId),
      ),
    );
  return await present(context.tenantId, row ?? null, project);
}

const staleMessage =
  "Someone else changed this estimate. Reload it to see their changes; your edits stay on screen until you do.";

/**
 * Create (no version) or update (with the version last seen). A stale version, or a
 * second create for the same opportunity, is a 409 and nothing is overwritten, unless
 * the content sent is exactly what is already stored (a save whose response was lost),
 * which succeeds and returns what is stored.
 */
export async function saveEstimate(
  db: Database,
  context: Context,
  raw: unknown,
) {
  manager(context);
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success)
    throw new OperationError(400, "Provide valid estimate details");
  const content = parseEstimateDraft(parsed.data.content);
  const { opportunityId, version } = parsed.data;
  const confirm = new Set<string>(parsed.data.confirm ?? []);
  const project = await opportunity(db, context, opportunityId);
  if (project.redacted)
    throw new OperationError(
      409,
      "This opportunity's personal data was redacted. Its estimate can no longer be edited.",
    );
  const json = JSON.stringify(content);
  const same = (row: EstimateRow) =>
    JSON.stringify(parseEstimateDraft(row.content)) === json;
  const row = await db.transaction(async (tx) => {
    const [{ at }] = (await tx.execute(sql`select now() as at`)).rows as {
      at: Date;
    }[];
    const now = new Date(at).toISOString();
    // Redaction locks the lead row; sharing it here means a save either finishes before
    // a redaction starts (which then blanks it) or sees the redaction and is refused.
    const [lead] = await tx
      .select({ redactedAt: s.leads.redactedAt })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.tenantId, context.tenantId),
          eq(s.leads.id, opportunityId),
        ),
      )
      .for("share");
    if (!lead) throw new OperationError(404, "Opportunity not found");
    if (lead.redactedAt)
      throw new OperationError(
        409,
        "This opportunity's personal data was redacted. Its estimate can no longer be edited.",
      );
    const where = and(
      eq(p.estimates.tenantId, context.tenantId),
      eq(p.estimates.opportunityId, opportunityId),
    );
    if (version === undefined) {
      const settled = await settleConfirmations(
        content,
        {},
        context.userId,
        now,
        confirm,
      );
      const [created] = await tx
        .insert(p.estimates)
        .values({
          id: crypto.randomUUID(),
          tenantId: context.tenantId,
          opportunityId,
          content: settled.content as unknown as Record<string, unknown>,
          confirmationEvidence: settled.evidence,
          createdBy: context.userId,
          updatedBy: context.userId,
        })
        .onConflictDoNothing({
          target: [p.estimates.tenantId, p.estimates.opportunityId],
        })
        .returning();
      if (created) return created;
      // Lost the create race (the other transaction has committed by now).
      const [existing] = await tx.select().from(p.estimates).where(where);
      if (existing && same(existing)) return existing;
      throw new OperationError(409, staleMessage);
    }
    const [existing] = await tx
      .select()
      .from(p.estimates)
      .where(where)
      .for("update");
    if (!existing) throw new OperationError(404, "Estimate not found");
    if (existing.version !== version) {
      if (same(existing)) return existing;
      throw new OperationError(409, staleMessage);
    }
    const settled = await settleConfirmations(
      content,
      existing.confirmationEvidence,
      context.userId,
      now,
      confirm,
    );
    const [updated] = await tx
      .update(p.estimates)
      .set({
        content: settled.content as unknown as Record<string, unknown>,
        confirmationEvidence: settled.evidence,
        version: existing.version + 1,
        updatedBy: context.userId,
        updatedAt: sql`now()`,
      })
      .where(and(where, eq(p.estimates.version, version)))
      .returning();
    if (!updated) throw new OperationError(409, staleMessage);
    return updated;
  });
  return await present(context.tenantId, row, project);
}

/**
 * Loads the estimate a proposal is being generated from, inside the generation
 * transaction: it must belong to this tenant and opportunity and be at the version the
 * caller saw.
 */
export async function loadEstimateForGeneration(
  db: Database,
  context: Context,
  opportunityId: string,
  reference: { id: string; version: number },
): Promise<{
  row: EstimateRow;
  content: EstimateDraft;
  evidence: EstimateConfirmationEvidence;
}> {
  const [row] = await db
    .select()
    .from(p.estimates)
    .where(
      and(
        eq(p.estimates.tenantId, context.tenantId),
        eq(p.estimates.id, reference.id),
        eq(p.estimates.opportunityId, opportunityId),
      ),
    );
  if (!row)
    throw new OperationError(404, "Estimate not found for this opportunity");
  if (row.version !== reference.version)
    throw new OperationError(
      409,
      "The estimate changed after you last saved it. Reload it, then generate again.",
    );
  const content = estimateContent(row);
  return {
    row,
    content,
    evidence: await validEvidence(content, row.confirmationEvidence),
  };
}

export function estimateErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof EstimateDraftError) return reply(error.message, 400);
  if (error instanceof ZodError)
    return reply("Provide valid estimate details", 400);
  reportServerError(error, { route: "estimates", status: 503 });
  return reply("Estimates are unavailable. Please retry.", 503);
}

export function estimateBody(request: Request) {
  return readJsonBody(request, {
    limit: ESTIMATE_BODY_LIMIT,
    keepBom: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "The estimate is too large to save")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}

export function handleEstimates(request: Request) {
  return withDatabase(async () => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      if (!["GET", "PUT"].includes(request.method))
        throw new OperationError(405, "Method not allowed");
      const { db, context } = await authorize(request);
      const data =
        request.method === "GET"
          ? await getEstimate(
              db,
              context,
              new URL(request.url).searchParams.get("opportunityId"),
            )
          : await saveEstimate(db, context, await estimateBody(request));
      return Response.json(data, { headers });
    } catch (error) {
      return estimateErrorResponse(error);
    }
  });
}

/** True when this opportunity already has a saved estimate (generation must not ignore it). */
export async function hasSavedEstimate(
  db: Database,
  context: Context,
  opportunityId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: p.estimates.id })
    .from(p.estimates)
    .where(
      and(
        eq(p.estimates.tenantId, context.tenantId),
        eq(p.estimates.opportunityId, opportunityId),
      ),
    );
  return !!row;
}
