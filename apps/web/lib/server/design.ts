import { and, desc, eq } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { withDatabase, type Database } from "./db";
import { reportServerError } from "./observability";
import { designInput, revisionInput, type DesignInput } from "../design";
import { parseJob } from "../../../../packages/designer-engine/src/jobFile";

function manager(context: Context) {
  if (context.role === "member")
    throw new OperationError(
      403,
      "A manager is required to access Design Studio",
    );
}
function parse<T>(
  schema: {
    safeParse(v: unknown): { success: true; data: T } | { success: false };
  },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new OperationError(400, "Provide valid design details");
  return result.data;
}
function validateGeometry(value: unknown) {
  if (value === undefined) return undefined;
  const envelope = value as { jobFile: string };
  try {
    const parsed = parseJob(envelope.jobFile);
    if (!parsed.ok || parsed.warnings.length > 0)
      throw new OperationError(
        400,
        "Designer geometry must be current and complete; resolve codec warnings before saving",
      );
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw new OperationError(400, "Provide a valid Designer geometry model");
  }
  return value as import("../design").GeometryEnvelope;
}
function publicRevision(
  row: typeof d.designRevisions.$inferSelect,
  opportunityId: string,
) {
  const { tenantId: _, ...rest } = row;
  return {
    ...rest,
    designId: row.designId,
    opportunityId,
    createdAt: row.createdAt.toISOString(),
    measurementsVerified: false as const,
  };
}
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function retryMatches(
  design: typeof d.designs.$inferSelect,
  revision: typeof d.designRevisions.$inferSelect,
  values: DesignInput,
) {
  return (
    design.opportunityId === values.opportunityId &&
    revision.revision === 1 &&
    revision.title === values.title &&
    revision.description === values.description &&
    revision.sourceReference === values.sourceReference &&
    stableJson(revision.measurements ?? null) ===
      stableJson(values.measurements ?? null) &&
    stableJson(revision.geometryEnvelope ?? null) ===
      stableJson(values.geometryEnvelope ?? null)
  );
}
export async function listDesigns(db: Database, context: Context) {
  manager(context);
  const rows = await db
    .select({
      revision: d.designRevisions,
      opportunityId: d.designs.opportunityId,
      version: d.designs.version,
    })
    .from(d.designs)
    .innerJoin(
      d.designRevisions,
      and(
        eq(d.designs.tenantId, d.designRevisions.tenantId),
        eq(d.designs.id, d.designRevisions.designId),
      ),
    )
    .where(eq(d.designs.tenantId, context.tenantId))
    .orderBy(desc(d.designs.createdAt), desc(d.designRevisions.revision));
  return rows.map(({ revision, opportunityId, version }) => ({
    ...publicRevision(revision, opportunityId),
    version,
  }));
}
export async function createDesign(
  db: Database,
  context: Context,
  input: unknown,
) {
  manager(context);
  const values = parse(designInput, input);
  const geometryEnvelope = validateGeometry(values.geometryEnvelope) ?? null;
  return db.transaction(async (tx) => {
    const opportunity = (
      await tx
        .select({ id: s.leads.id })
        .from(s.leads)
        .where(
          and(
            eq(s.leads.tenantId, context.tenantId),
            eq(s.leads.id, values.opportunityId),
          ),
        )
    )[0];
    if (!opportunity) throw new OperationError(404, "Opportunity not found");
    const id = values.requestId ?? crypto.randomUUID();
    const [inserted] = await tx
      .insert(d.designs)
      .values({
        id,
        tenantId: context.tenantId,
        opportunityId: values.opportunityId,
        createdBy: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: d.designs.id });
    if (!inserted) {
      const [existing] = await tx
        .select()
        .from(d.designs)
        .where(
          and(eq(d.designs.tenantId, context.tenantId), eq(d.designs.id, id)),
        )
        .for("update");
      if (!existing)
        throw new OperationError(
          409,
          "This design request conflicts with an existing save. Use a new request identifier.",
        );
      const [original] = await tx
        .select()
        .from(d.designRevisions)
        .where(
          and(
            eq(d.designRevisions.tenantId, existing.tenantId),
            eq(d.designRevisions.designId, existing.id),
            eq(d.designRevisions.revision, 1),
          ),
        );
      if (!original || !retryMatches(existing, original, values)) {
        throw new OperationError(
          409,
          "This design request conflicts with an existing save. Use a new request identifier.",
        );
      }
      return {
        ...publicRevision(original, existing.opportunityId),
        version: 1,
      };
    }
    const [revision] = await tx
      .insert(d.designRevisions)
      .values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        designId: id,
        revision: 1,
        title: values.title,
        description: values.description,
        sourceReference: values.sourceReference,
        measurements: values.measurements ?? null,
        measurementsVerified: false,
        createdBy: context.userId,
        geometryEnvelope,
      })
      .returning();
    return { ...publicRevision(revision, values.opportunityId), version: 1 };
  });
}
export async function appendDesignRevision(
  db: Database,
  context: Context,
  designId: string,
  input: unknown,
) {
  manager(context);
  const values = parse(revisionInput, input);
  return db.transaction(async (tx) => {
    const existing = (
      await tx
        .select()
        .from(d.designs)
        .where(
          and(
            eq(d.designs.tenantId, context.tenantId),
            eq(d.designs.id, designId),
          ),
        )
        .for("update")
    )[0];
    if (!existing) throw new OperationError(404, "Design not found");
    if (existing.version !== values.version)
      throw new OperationError(
        409,
        "This design changed. Refresh before saving.",
      );
    const nextVersion = existing.version + 1;
    await tx
      .update(d.designs)
      .set({ version: nextVersion })
      .where(
        and(
          eq(d.designs.tenantId, context.tenantId),
          eq(d.designs.id, designId),
        ),
      );
    const [revision] = await tx
      .insert(d.designRevisions)
      .values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        designId,
        revision: nextVersion,
        title: values.title,
        description: values.description,
        sourceReference: values.sourceReference,
        measurements: values.measurements ?? null,
        measurementsVerified: false,
        createdBy: context.userId,
        geometryEnvelope: validateGeometry(values.geometryEnvelope) ?? null,
      })
      .returning();
    return {
      ...publicRevision(revision, existing.opportunityId),
      version: nextVersion,
    };
  });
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
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new OperationError(400, "Invalid JSON");
  }
}
export function handleDesigns(request: Request) {
  return withDatabase(async () => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      const { db, context } = await authorize(request);
      let data;
      if (request.method === "GET") data = await listDesigns(db, context);
      else if (request.method === "POST")
        data = await createDesign(db, context, await readBody(request));
      else if (request.method === "PATCH") {
        const id = new URL(request.url).searchParams.get("id");
        if (!id || !/^[\da-f-]{36}$/i.test(id))
          throw new OperationError(404, "Design not found");
        data = await appendDesignRevision(
          db,
          context,
          id,
          await readBody(request),
        );
      } else throw new OperationError(405, "Method not allowed");
      return Response.json(data, {
        status: request.method === "POST" ? 201 : 200,
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      if (error instanceof OperationError)
        return Response.json(
          { error: error.message },
          { status: error.status, headers: { "Cache-Control": "no-store" } },
        );
      reportServerError(error, { route: "design", status: 503 });
      return Response.json(
        { error: "Design Studio is unavailable. Please retry." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  });
}
