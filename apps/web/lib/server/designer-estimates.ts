import { and, desc, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import * as e from "../../../../packages/database/src/schema-designer-estimates";
import * as d from "../../../../packages/database/src/schema-design";
import { deriveDesignerEstimateDraft } from "../designer-estimate";
import { ApprovedTakeoffExportError } from "../../../../packages/designer-engine/src/approvedTakeoff";
import { DeckOutlineError } from "../../../../packages/designer-engine/src/deck";
import { GeometryInputError } from "../../../../packages/designer-engine/src/geometry";
import { ExcavationInputError } from "../../../../packages/designer-engine/src/excavation";
import {
  currentGeometryEnvelopeSchema,
  savedGeometryEnvelopeSchema,
} from "../design";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import { authorize, OperationError, type Context } from "./operations";
import { withDatabase, type Database } from "./db";

export const designerEstimateCreateInput = z
  .object({
    designRevisionId: z.string().uuid(),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

function manager(context: Context) {
  if (context.role === "member")
    throw new OperationError(
      403,
      "A manager is required to create or review estimate drafts",
    );
}
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

function result(
  row: typeof e.designerEstimates.$inferSelect,
  currentRevision: number,
) {
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    designId: row.designId,
    estimateRevision: row.revision,
    designRevisionId: row.designRevisionId,
    designRevision: row.designRevision,
    status: "unapproved" as const,
    stale: row.designRevision !== currentRevision,
    engineVersion: row.engineVersion,
    quantityModelVersion: row.quantityModelVersion,
    jobInputSha256: row.jobInputSha256,
    quantityPayloadSha256: row.quantityPayloadSha256,
    calcLedgerSha256: row.calcLedgerSha256,
    sourceEnvelope: row.sourceEnvelope,
    quantities: row.quantities,
    calcLedger: row.calcLedger,
    assumptions: row.assumptions,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createDesignerEstimate(
  db: Database,
  context: Context,
  raw: unknown,
) {
  manager(context);
  const parsed = designerEstimateCreateInput.safeParse(raw);
  if (!parsed.success)
    throw new OperationError(
      400,
      "Provide a saved design revision and idempotency key",
    );
  const input = parsed.data;
  const requestHash = hash({ designRevisionId: input.designRevisionId });
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${context.tenantId + ":designer-estimate-request:" + input.idempotencyKey},0))`,
    );
    const [prior] = await tx
      .select()
      .from(e.designerEstimates)
      .where(
        and(
          eq(e.designerEstimates.tenantId, context.tenantId),
          eq(e.designerEstimates.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (prior) {
      if (prior.requestHash !== requestHash)
        throw new OperationError(
          409,
          "This idempotency key belongs to another estimate request",
        );
      const [current] = await tx
        .select()
        .from(d.designs)
        .where(
          and(
            eq(d.designs.tenantId, context.tenantId),
            eq(d.designs.id, prior.designId),
          ),
        )
        .for("share");
      return result(prior, current?.version ?? prior.designRevision);
    }
    const [source] = await tx
      .select({ revision: d.designRevisions, design: d.designs })
      .from(d.designRevisions)
      .innerJoin(
        d.designs,
        and(
          eq(d.designs.tenantId, d.designRevisions.tenantId),
          eq(d.designs.id, d.designRevisions.designId),
        ),
      )
      .where(
        and(
          eq(d.designRevisions.tenantId, context.tenantId),
          eq(d.designRevisions.id, input.designRevisionId),
        ),
      );
    if (!source)
      throw new OperationError(404, "Saved design revision not found");
    if (!source.revision.geometryEnvelope)
      throw new OperationError(
        422,
        "This saved design revision has no Designer geometry to estimate",
      );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${context.tenantId + ":designer-estimate-design:" + source.design.id},0))`,
    );
    const [currentDesign] = await tx
      .select()
      .from(d.designs)
      .where(
        and(
          eq(d.designs.tenantId, context.tenantId),
          eq(d.designs.id, source.design.id),
        ),
      )
      .for("share");
    if (!currentDesign) throw new OperationError(404, "Design not found");
    const savedEnvelope = savedGeometryEnvelopeSchema.safeParse(
      source.revision.geometryEnvelope,
    );
    if (!savedEnvelope.success)
      throw new OperationError(
        422,
        "Saved Designer geometry is unavailable or malformed; save a new revision before estimating",
      );
    if (savedEnvelope.data.quantityModelVersion !== QUANTITY_MODEL_VERSION)
      throw new OperationError(
        422,
        "Save a new design revision using current quantity model before creating estimate",
      );
    const envelope = currentGeometryEnvelopeSchema.parse(savedEnvelope.data);
    let derived: ReturnType<typeof deriveDesignerEstimateDraft>;
    try {
      derived = deriveDesignerEstimateDraft(envelope, {
        id: source.revision.id,
        revision: source.revision.revision,
      });
    } catch (error) {
      if (error instanceof ApprovedTakeoffExportError)
        throw new OperationError(422, error.message);
      if (
        error instanceof DeckOutlineError ||
        error instanceof GeometryInputError ||
        error instanceof ExcavationInputError
      )
        throw new OperationError(422, error.message);
      throw error;
    }
    const [latest] = await tx
      .select({ revision: e.designerEstimates.revision })
      .from(e.designerEstimates)
      .where(
        and(
          eq(e.designerEstimates.tenantId, context.tenantId),
          eq(e.designerEstimates.designId, source.design.id),
        ),
      )
      .orderBy(desc(e.designerEstimates.revision))
      .limit(1);
    const [created] = await tx
      .insert(e.designerEstimates)
      .values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        opportunityId: source.design.opportunityId,
        designId: source.design.id,
        revision: (latest?.revision ?? 0) + 1,
        designRevisionId: source.revision.id,
        designRevision: source.revision.revision,
        status: "unapproved",
        sourceEnvelope: envelope,
        engineVersion: derived.engineVersion,
        quantityModelVersion: derived.quantityModelVersion,
        jobInputSha256: derived.jobInputSha256,
        quantityPayloadSha256: derived.quantityPayloadSha256,
        calcLedgerSha256: derived.calcLedgerSha256,
        quantities: derived.quantities,
        calcLedger: derived.calcLedger as unknown as Record<string, unknown>[],
        assumptions: derived.assumptions,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        createdBy: context.userId,
      })
      .returning();
    return result(created, currentDesign.version);
  });
}

export async function listDesignerEstimates(
  db: Database,
  context: Context,
  opportunityId: string,
) {
  manager(context);
  if (!z.string().uuid().safeParse(opportunityId).success)
    throw new OperationError(400, "Provide a valid opportunity id");
  const rows = await db
    .select({
      estimate: e.designerEstimates,
      currentRevision: d.designs.version,
    })
    .from(e.designerEstimates)
    .innerJoin(
      d.designs,
      and(
        eq(d.designs.tenantId, e.designerEstimates.tenantId),
        eq(d.designs.id, e.designerEstimates.designId),
      ),
    )
    .where(
      and(
        eq(e.designerEstimates.tenantId, context.tenantId),
        eq(e.designerEstimates.opportunityId, opportunityId),
      ),
    )
    .orderBy(
      desc(e.designerEstimates.createdAt),
      desc(e.designerEstimates.revision),
    );
  return rows.map(({ estimate, currentRevision }) =>
    result(estimate, currentRevision),
  );
}

async function readBody(request: Request) {
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw new OperationError(415, "Use application/json");
  if (Number(request.headers.get("content-length") ?? 0) > 32768)
    throw new OperationError(413, "Request is too large");
  const reader = request.body?.getReader();
  if (!reader) throw new OperationError(400, "Invalid JSON");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) {
      await reader.cancel();
      throw new OperationError(413, "Request is too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new OperationError(400, "Invalid JSON");
  }
}

export function handleDesignerEstimates(request: Request) {
  return withDatabase(async () => {
    try {
      if (
        request.method !== "GET" &&
        request.headers.get("origin") !==
          new URL(process.env.BETTER_AUTH_URL ?? request.url).origin
      )
        throw new OperationError(403, "Request origin is not allowed");
      const { db, context } = await authorize(request);
      if (request.method === "GET") {
        const opportunityId =
          new URL(request.url).searchParams.get("opportunityId") ?? "";
        return Response.json(
          await listDesignerEstimates(db, context, opportunityId),
          { headers: { "Cache-Control": "private, no-store" } },
        );
      }
      if (request.method !== "POST")
        throw new OperationError(405, "Method not allowed");
      return Response.json(
        await createDesignerEstimate(db, context, await readBody(request)),
        { status: 201, headers: { "Cache-Control": "private, no-store" } },
      );
    } catch (error) {
      if (error instanceof OperationError)
        return Response.json(
          { error: error.message },
          { status: error.status, headers: { "Cache-Control": "no-store" } },
        );
      if (error instanceof RangeError || error instanceof TypeError)
        return Response.json(
          { error: error.message },
          { status: 422, headers: { "Cache-Control": "no-store" } },
        );
      console.error(
        "Designer estimate unavailable",
        error instanceof Error ? error.message : "unknown",
      );
      return Response.json(
        { error: "Designer estimate is unavailable. Please retry." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  });
}
