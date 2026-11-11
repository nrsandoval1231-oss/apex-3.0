import { and, eq, desc, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import { withDatabase, getDatabase, type Database } from "./db";
import { authorize, OperationError, type Context } from "./operations";
import {
  inquiryInput,
  leadInput,
  leadUpdateInput,
  type CrmSnapshot,
  type Lead,
} from "../crm";
function allowed(context: Context) {
  if (context.role === "member")
    throw new OperationError(403, "A manager is required to access CRM");
}
function publicLead(row: typeof s.leads.$inferSelect): Lead {
  const { tenantId: _, duplicateKey: __, ...rest } = row;
  return {
    ...rest,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  } as Lead;
}
export async function getCrmSnapshot(
  db: Database,
  context: Context,
): Promise<CrmSnapshot | null> {
  if (context.role === "member") return null;
  const [leads, activities, inquiries] = await Promise.all([
    db
      .select()
      .from(s.leads)
      .where(eq(s.leads.tenantId, context.tenantId))
      .orderBy(desc(s.leads.createdAt)),
    db
      .select()
      .from(s.leadActivities)
      .where(eq(s.leadActivities.tenantId, context.tenantId))
      .orderBy(desc(s.leadActivities.createdAt)),
    db
      .select()
      .from(s.inquiries)
      .where(eq(s.inquiries.tenantId, context.tenantId))
      .orderBy(desc(s.inquiries.createdAt)),
  ]);
  return {
    leads: leads.map(publicLead),
    activities: activities.map(({ tenantId: _, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    inquiries: inquiries.map(
      ({ tenantId: _, payloadHash: __, fingerprint: ___, ...r }) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      }),
    ),
  };
}
async function body(request: Request) {
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw new OperationError(415, "Use application/json");
  if (Number(request.headers.get("content-length") ?? 0) > 16384)
    throw new OperationError(413, "Request is too large");
  const reader = request.body?.getReader();
  if (!reader) throw new OperationError(400, "Invalid JSON");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) {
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
function origin(request: Request) {
  const expected = new URL(process.env.BETTER_AUTH_URL ?? request.url).origin;
  if (request.headers.get("origin") !== expected)
    throw new OperationError(403, "Request origin is not allowed");
}
function parsed<T>(result: { success: true; data: T } | { success: false }) {
  if (!result.success)
    throw new OperationError(400, "Provide valid inquiry or lead details");
  return result.data;
}
async function response(work: () => Promise<Response>) {
  try {
    return await work();
  } catch (e) {
    if (e instanceof OperationError)
      return Response.json(
        { error: e.message },
        { status: e.status, headers: { "Cache-Control": "no-store" } },
      );
    console.error(
      "CRM unavailable",
      e instanceof Error ? e.message : "unknown",
    );
    return Response.json(
      { error: "CRM is unavailable. Please retry or call APEX." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
export async function mutateLead(
  db: Database,
  context: Context,
  input: unknown,
  id?: string,
) {
  allowed(context);
  if (
    id &&
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)
  )
    throw new OperationError(404, "Opportunity not found");
  return db.transaction(async (tx) => {
    const existing = id
      ? (
          await tx
            .select()
            .from(s.leads)
            .where(
              and(eq(s.leads.tenantId, context.tenantId), eq(s.leads.id, id)),
            )
            .for("update")
        )[0]
      : undefined;
    if (id && !existing) throw new OperationError(404, "Opportunity not found");
    let values: ReturnType<typeof leadInput.parse>;
    let note: string | undefined;
    if (existing) {
      const patch = parsed(leadUpdateInput.safeParse(input));
      if (patch.version !== existing.version)
        throw new OperationError(
          409,
          "This opportunity changed. Refresh before saving.",
        );
      const { version: _, note: submittedNote, ...changes } = patch;
      note = submittedNote;
      const {
        id: __,
        createdAt: ___,
        updatedAt: ____,
        version: _____,
        ...editable
      } = publicLead(existing);
      values = parsed(leadInput.safeParse({ ...editable, ...changes }));
    } else values = parsed(leadInput.safeParse(input));
    if (values.ownerId) {
      const owner = (
        await tx
          .select()
          .from(s.memberships)
          .where(
            and(
              eq(s.memberships.tenantId, context.tenantId),
              eq(s.memberships.userId, values.ownerId),
            ),
          )
      )[0];
      if (!owner || !["admin", "manager"].includes(owner.role))
        throw new OperationError(
          400,
          "Owner must be a workspace administrator or manager",
        );
    }
    if (
      values.customerId &&
      !(
        await tx
          .select()
          .from(s.customers)
          .where(
            and(
              eq(s.customers.tenantId, context.tenantId),
              eq(s.customers.id, values.customerId),
            ),
          )
      )[0]
    )
      throw new OperationError(400, "Customer must belong to this workspace");
    const recordId = id ?? crypto.randomUUID(),
      version = (existing?.version ?? 0) + 1;
    const [updated] = existing
      ? await tx
          .update(s.leads)
          .set({ ...values, updatedAt: new Date(), version })
          .where(
            and(
              eq(s.leads.tenantId, context.tenantId),
              eq(s.leads.id, recordId),
            ),
          )
          .returning()
      : await tx
          .insert(s.leads)
          .values({ ...values, id: recordId, tenantId: context.tenantId })
          .returning();
    await tx.insert(s.leadActivities).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      leadId: recordId,
      actorId: context.userId,
      eventType: note
        ? "lead.note_added"
        : existing
          ? "lead.updated"
          : "lead.created",
      summary:
        note ?? (existing ? "Opportunity updated" : "Opportunity created"),
      before: existing ? publicLead(existing) : null,
      after: publicLead(updated),
    });
    return { id: recordId, version };
  });
}
export function handleCrm(request: Request, id?: string) {
  return withDatabase(() =>
    response(async () => {
      if (request.method !== "GET") origin(request);
      const { db, context } = await authorize(request);
      allowed(context);
      if (
        id &&
        !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)
      )
        throw new OperationError(404, "Opportunity not found");
      if (request.method === "GET") {
        const data = (await getCrmSnapshot(db, context))!;
        if (!id)
          return Response.json(data, {
            headers: { "Cache-Control": "private, no-store" },
          });
        const lead = data.leads.find((l) => l.id === id);
        if (!lead) throw new OperationError(404, "Opportunity not found");
        return Response.json(
          {
            lead,
            activities: data.activities.filter((a) => a.leadId === id),
            inquiries: data.inquiries.filter((i) => i.leadId === id),
          },
          { headers: { "Cache-Control": "private, no-store" } },
        );
      }
      return Response.json(
        await mutateLead(db, context, await body(request), id),
        {
          status: id ? 200 : 201,
          headers: { "Cache-Control": "private, no-store" },
        },
      );
    }),
  );
}
async function hash(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function submitInquiry(
  db: Database,
  tenantId: string,
  input: unknown,
  fingerprint = "global",
) {
  const data = parsed(inquiryInput.safeParse(input));
  const payload = {
    ...data,
    attribution: Object.fromEntries(
      Object.entries(data.attribution).sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
  const payloadHash = await hash(JSON.stringify(payload));
  const duplicateKey = await hash(
    JSON.stringify([
      data.email,
      data.division,
      data.details,
      data.name.toLowerCase(),
      data.phone,
      data.serviceInterest,
    ]),
  );
  return db.transaction(async (tx) => {
    // Serialize identity and idempotency across Workers without an in-memory limiter.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${tenantId},0))`,
    );
    if (
      !(await tx.select().from(s.tenants).where(eq(s.tenants.id, tenantId)))[0]
    )
      throw new OperationError(503, "Inquiry intake is not configured");
    const prior = (
      await tx
        .select()
        .from(s.inquiries)
        .where(
          and(
            eq(s.inquiries.tenantId, tenantId),
            eq(s.inquiries.id, data.submissionId),
          ),
        )
    )[0];
    if (prior) {
      if (prior.payloadHash !== payloadHash)
        throw new OperationError(
          409,
          "This submission was already used for different details",
        );
      return { replayed: true };
    }
    const rate = (
      await tx.execute(
        sql`select count(*)::int as total, count(*) filter (where fingerprint = ${fingerprint})::int as caller from inquiries where tenant_id = ${tenantId} and created_at > now() - interval '1 hour'`,
      )
    ).rows[0] as { total: number; caller: number };
    if (
      rate.total >= 120 ||
      rate.caller >= (fingerprint === "global" ? 30 : 10)
    )
      throw new OperationError(
        429,
        "Too many inquiries. Please call APEX or try again later.",
      );
    let lead = (
      await tx
        .select()
        .from(s.leads)
        .where(
          and(
            eq(s.leads.tenantId, tenantId),
            eq(s.leads.duplicateKey, duplicateKey),
          ),
        )
        // Staff may be closing this opportunity concurrently. Read its stage
        // only after their row lock commits before attaching fresh demand.
        .for("update")
    )[0];
    if (lead && ["won", "lost"].includes(lead.stage)) {
      await tx
        .update(s.leads)
        .set({ duplicateKey: null })
        .where(and(eq(s.leads.tenantId, tenantId), eq(s.leads.id, lead.id)));
      lead = undefined as unknown as typeof lead;
    }
    if (!lead) {
      let contact = (
        await tx
          .select()
          .from(s.customerContacts)
          .where(
            and(
              eq(s.customerContacts.tenantId, tenantId),
              eq(s.customerContacts.normalizedEmail, data.email),
            ),
          )
      )[0];
      // An email match is only reused when the normalized name also matches. A conflicting name remains unlinked for staff review.
      let customerId: string | null = null;
      if (contact) {
        const customer = (
          await tx
            .select()
            .from(s.customers)
            .where(
              and(
                eq(s.customers.tenantId, tenantId),
                eq(s.customers.id, contact.customerId),
              ),
            )
        )[0];
        if (customer?.name.trim().toLowerCase() === data.name.toLowerCase())
          customerId = customer.id;
      } else {
        customerId = crypto.randomUUID();
        await tx
          .insert(s.customers)
          .values({ id: customerId, tenantId, name: data.name });
        await tx.insert(s.customerContacts).values({
          id: crypto.randomUUID(),
          tenantId,
          customerId,
          normalizedEmail: data.email,
        });
      }
      const source =
        data.attribution.utm_source ||
        (data.attribution.gclid ||
        data.attribution.gbraid ||
        data.attribution.wbraid
          ? "google"
          : data.attribution.fbclid
            ? "facebook"
            : data.attribution.igshid
              ? "instagram"
              : "website");
      lead = (
        await tx
          .insert(s.leads)
          .values({
            id: crypto.randomUUID(),
            tenantId,
            customerId,
            name: data.name,
            email: data.email,
            phone: data.phone,
            division: data.division,
            serviceInterest: data.serviceInterest,
            details: data.details,
            source: source.slice(0, 300),
            duplicateKey,
          })
          .returning()
      )[0];
      await tx.insert(s.leadActivities).values({
        id: crypto.randomUUID(),
        tenantId,
        leadId: lead.id,
        eventType: "lead.created",
        summary: "Website inquiry received",
        after: publicLead(lead),
      });
    }
    await tx.insert(s.inquiries).values({
      id: data.submissionId,
      tenantId,
      leadId: lead.id,
      payload,
      payloadHash,
      fingerprint,
    });
    await tx
      .update(s.leads)
      .set({ updatedAt: new Date() })
      .where(and(eq(s.leads.tenantId, tenantId), eq(s.leads.id, lead.id)));
    await tx.insert(s.leadActivities).values({
      id: crypto.randomUUID(),
      tenantId,
      leadId: lead.id,
      eventType: "inquiry.received",
      summary: "Inquiry submission recorded",
      after: { submissionId: data.submissionId },
    });
    return { replayed: false };
  });
}
export function handleInquiry(request: Request) {
  return withDatabase(() =>
    response(async () => {
      origin(request);
      const tenantId = process.env.APEX_INQUIRY_TENANT_ID;
      if (
        !tenantId ||
        !/^([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(
          tenantId,
        )
      )
        throw new OperationError(
          503,
          "Inquiry intake is not configured. Please call APEX.",
        );
      const result = await submitInquiry(
        await getDatabase(),
        tenantId,
        await body(request),
        request.headers.get("cf-connecting-ip")
          ? await hash(request.headers.get("cf-connecting-ip")!)
          : "global",
      );
      return Response.json(
        { received: true },
        {
          status: result.replayed ? 200 : 201,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }),
  );
}
