import { and, eq, desc, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import { withDatabase, getDatabase, type Database } from "./db";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { verifyTurnstile } from "./turnstile";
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
function body(request: Request) {
  return readJsonBody(request, {
    limit: 16384,
    checkContentLength: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Request is too large")
          : new OperationError(400, "Invalid JSON"),
  });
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
    reportServerError(e, { route: "crm", status: 503 });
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
      if (request.method !== "GET") assertSameOrigin(request);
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
// Public intake rate limits, counted over a rolling hour from accepted
// inquiries (replays of an already-recorded submission are never counted).
// Turnstile is the first gate; these are the second.
//  - The per-caller limit is the PRIMARY control. A caller is the SHA-256 of its
//    cf-connecting-ip.
//  - Requests with no cf-connecting-ip share ONE isolated bucket. That bucket is
//    capped on its own, is excluded from the backstop below, and is not affected
//    by identified callers, so exhausting it cannot block anyone who has an
//    identified IP (and vice versa). The value "global" matches the column default
//    and rows written before this limiter was split.
//  - The backstop bounds total identified-caller volume only as a flood ceiling.
//    It sits far above realistic lead volume (it equals 60 callers each using
//    their full quota in the same hour), so ordinary traffic from other callers
//    can never block a caller who is under its own limit. Even once it is
//    reached it only turns away identified callers that already have at least
//    one accepted inquiry this hour; a brand-new caller's first submission is
//    always allowed, so a flood cannot lock out a legitimate first-time lead.
export const UNIDENTIFIED_CALLER = "global";
export const INQUIRY_CALLER_LIMIT_PER_HOUR = 10;
export const INQUIRY_UNIDENTIFIED_LIMIT_PER_HOUR = 30;
export const INQUIRY_BACKSTOP_PER_HOUR = 600;
export async function submitInquiry(
  db: Database,
  tenantId: string,
  input: unknown,
  fingerprint = UNIDENTIFIED_CALLER,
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
        sql`select count(*) filter (where fingerprint = ${fingerprint})::int as caller, count(*) filter (where fingerprint <> ${UNIDENTIFIED_CALLER})::int as identified from inquiries where tenant_id = ${tenantId} and created_at > now() - interval '1 hour'`,
      )
    ).rows[0] as { caller: number; identified: number };
    const identifiedCaller = fingerprint !== UNIDENTIFIED_CALLER;
    if (
      rate.caller >=
        (identifiedCaller
          ? INQUIRY_CALLER_LIMIT_PER_HOUR
          : INQUIRY_UNIDENTIFIED_LIMIT_PER_HOUR) ||
      (identifiedCaller &&
        rate.caller >= 1 &&
        rate.identified >= INQUIRY_BACKSTOP_PER_HOUR)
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
      const contact = (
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
      assertSameOrigin(request);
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
      const secret = process.env.TURNSTILE_SECRET_KEY;
      if (!secret)
        throw new OperationError(
          503,
          "Inquiry intake is not configured. Please call APEX.",
        );
      const raw = await body(request);
      if (typeof raw !== "object" || raw === null || Array.isArray(raw))
        throw new OperationError(400, "Provide valid inquiry or lead details");
      // The token only proves the visitor passed the challenge. It is removed
      // here so it never reaches the strict schema, payload hash, idempotency
      // comparison or stored payload.
      const { turnstileToken, ...fields } = raw as Record<string, unknown>;
      const data = parsed(inquiryInput.safeParse(fields));
      const clientIp = request.headers.get("cf-connecting-ip");
      // Verified before any database work. The submission id doubles as the
      // Turnstile idempotency key so a client retry of the same submission can
      // present the same token.
      const verification = await verifyTurnstile({
        token: turnstileToken,
        secret,
        remoteIp: clientIp,
        idempotencyKey: data.submissionId,
        // assertSameOrigin above has already established that this parses.
        expectedHostname: new URL(process.env.BETTER_AUTH_URL!).hostname,
      });
      if (!verification.ok) {
        if (verification.reason === "unavailable")
          throw new OperationError(
            503,
            "Verification is unavailable. Please call APEX or try again shortly.",
          );
        throw new OperationError(
          403,
          "Verification failed. Please refresh the check and try again.",
        );
      }
      const result = await submitInquiry(
        await getDatabase(),
        tenantId,
        data,
        clientIp ? await hash(clientIp) : UNIDENTIFIED_CALLER,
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
