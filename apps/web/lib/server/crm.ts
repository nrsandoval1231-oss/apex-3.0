import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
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
  CLOSED_STAGES,
  CRM_ACTIVITIES_PER_LEAD,
  CRM_DETAIL_HISTORY_LIMIT,
  CRM_INQUIRIES_PER_LEAD,
  CRM_SNAPSHOT_LEAD_LIMIT,
  CRM_SOURCE_LIMIT,
  SEARCH_QUERY_MAX,
  OPPORTUNITY_PAGE_SIZE,
  divisions,
  opportunityViews,
  qualifications,
  stages,
  type OpportunityPage,
  inquiryInput,
  leadInput,
  leadUpdateInput,
  propertyMatchKey,
  type Property,
  type PropertyInput,
  type CrmSnapshot,
  type Inquiry,
  type Lead,
  type LeadActivity,
} from "../crm";
const UUID_TEXT = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
function allowed(context: Context) {
  if (context.role === "member")
    throw new OperationError(403, "A manager is required to access CRM");
}
function publicLead(row: typeof s.leads.$inferSelect): Lead {
  const { tenantId: _, duplicateKey: __, redactedAt, ...rest } = row;
  return {
    ...rest,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    // Only present once an operator has redacted the lead's personal data.
    ...(redactedAt ? { redactedAt: redactedAt.toISOString() } : {}),
  } as Lead;
}
function publicActivity(
  row: typeof s.leadActivities.$inferSelect,
): LeadActivity {
  const { tenantId: _, redactedAt: __, ...rest } = row;
  return { ...rest, createdAt: row.createdAt.toISOString() };
}
function publicInquiry(row: typeof s.inquiries.$inferSelect): Inquiry {
  const {
    tenantId: _,
    payloadHash: __,
    fingerprint: ___,
    redactedAt: ____,
    ...rest
  } = row;
  return { ...rest, createdAt: row.createdAt.toISOString() };
}
// The latest `limit` rows of `table` for every lead in the tenant, newest first. Each
// lateral lookup is bounded and served by the (tenant_id, lead_id, created_at) index,
// so the snapshot no longer reads a tenant's entire CRM history on every load.
async function latestPerLead<
  T extends typeof s.leadActivities | typeof s.inquiries,
>(db: Database, table: T, tenantId: string, leadIds: string[], limit: number) {
  if (!leadIds.length) return [] as T["$inferSelect"][];
  const recent = db
    .select()
    .from(table as typeof s.leadActivities)
    .where(
      and(eq(table.tenantId, s.leads.tenantId), eq(table.leadId, s.leads.id)),
    )
    .orderBy(desc(table.createdAt))
    .limit(limit)
    .as("recent");
  const fields = Object.fromEntries(
    Object.keys(getTableColumns(table)).map((key) => [
      key,
      recent[key as keyof typeof recent],
    ]),
  ) as unknown as typeof recent._.selectedFields;
  const rows = await db
    .select(fields)
    .from(s.leads)
    .innerJoinLateral(recent, sql`true`)
    .where(and(eq(s.leads.tenantId, tenantId), inArray(s.leads.id, leadIds)))
    .orderBy(desc(recent.createdAt));
  return rows as unknown as T["$inferSelect"][];
}
export async function getCrmSnapshot(
  db: Database,
  context: Context,
): Promise<CrmSnapshot | null> {
  if (context.role === "member") return null;
  // The open pipeline only: won and lost leads are browsed through the paginated
  // search, so this stays bounded as closed history accumulates. When more open
  // leads exist than the cap, the most urgent are kept, because Today's commercial
  // priorities are computed from this list: follow-ups due or overdue, then
  // upcoming consultations, then new leads, then the most recently active. The
  // date windows extend a day either side of the priorities' seven-day window so
  // they hold for every viewer's local date.
  const open = await db
    .select()
    .from(s.leads)
    .where(
      and(
        eq(s.leads.tenantId, context.tenantId),
        notInArray(s.leads.stage, [...CLOSED_STAGES]),
      ),
    )
    .orderBy(
      desc(sql`coalesce(${s.leads.nextFollowUp} <= current_date + 8, false)`),
      desc(
        sql`coalesce(${s.leads.consultationDate} between current_date - 1 and current_date + 8, false)`,
      ),
      desc(sql`${s.leads.stage} = 'new'`),
      desc(s.leads.updatedAt),
      desc(s.leads.id),
    )
    .limit(CRM_SNAPSHOT_LEAD_LIMIT + 1);
  const leads = open.slice(0, CRM_SNAPSHOT_LEAD_LIMIT);
  const ids = leads.map((lead) => lead.id);
  const [activities, inquiries, sources, [counts]] = await Promise.all([
    latestPerLead(
      db,
      s.leadActivities,
      context.tenantId,
      ids,
      CRM_ACTIVITIES_PER_LEAD,
    ),
    latestPerLead(
      db,
      s.inquiries,
      context.tenantId,
      ids,
      CRM_INQUIRIES_PER_LEAD,
    ),
    // Every source any lead uses (open or closed), for the search filter. Served
    // by the (tenant_id, source) index and bounded.
    db
      .selectDistinct({ source: s.leads.source })
      .from(s.leads)
      .where(eq(s.leads.tenantId, context.tenantId))
      .orderBy(s.leads.source)
      .limit(CRM_SOURCE_LIMIT + 1),
    // Exact pipeline totals: the lead list above is capped, the metrics are not.
    db
      .select({
        open: sql<number>`count(*)::int`,
        new: sql<number>`(count(*) filter (where ${s.leads.stage} = 'new'))::int`,
      })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.tenantId, context.tenantId),
          notInArray(s.leads.stage, [...CLOSED_STAGES]),
        ),
      ),
  ]);
  return {
    leads: leads.map(publicLead),
    activities: activities.map(publicActivity),
    inquiries: inquiries.map(publicInquiry),
    truncated: open.length > CRM_SNAPSHOT_LEAD_LIMIT,
    sources: sources.slice(0, CRM_SOURCE_LIMIT).map((row) => row.source),
    sourcesTruncated: sources.length > CRM_SOURCE_LIMIT,
    counts: { open: counts.open, new: counts.new },
  };
}

// PostgreSQL text cannot hold NUL (SQLSTATE 22021). Trim does not remove it, so it is
// refused anywhere in the value, as a 400 rather than a database error.
const noNul = (value: string) => !value.includes("\0");
const searchInput = z
  .object({
    view: z.enum(opportunityViews).default("all"),
    q: z.string().trim().max(SEARCH_QUERY_MAX).refine(noNul).optional(),
    division: z.enum(divisions).optional(),
    source: z.string().trim().min(1).max(300).refine(noNul).optional(),
    stage: z.enum(stages).optional(),
    owner: z
      .union([
        z.literal("unassigned"),
        z.string().min(1).max(200).refine(noNul),
      ])
      .optional(),
    qualification: z.enum(qualifications).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(OPPORTUNITY_PAGE_SIZE),
  })
  .strict();
// Keyset cursor: the last lead's creation time and id, so pages stay stable while
// new leads arrive. It is opaque to clients. The time is PostgreSQL's own text of
// created_at at full microsecond precision (a JavaScript Date keeps milliseconds,
// and rounding would skip leads created within the same millisecond).
const cursorTime = sql<string>`to_char(${s.leads.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
function encodeCursor(at: string, id: string) {
  return Buffer.from(JSON.stringify([at, id])).toString("base64url");
}
function decodeCursor(cursor: string) {
  try {
    const [at, id] = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as [unknown, unknown];
    if (
      typeof at === "string" &&
      CURSOR_TIME.test(at) &&
      // A real calendar time: Date normalizes impossible dates (February 31
      // becomes March 3), so require an exact round trip to the second.
      // Cursors only ever come from stored created_at values, all after 1970;
      // this also rules out years PostgreSQL cannot represent (such as 0000).
      Date.parse(at) >= 0 &&
      new Date(at).toISOString().slice(0, 19) === at.slice(0, 19) &&
      typeof id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    )
      return { at, id };
  } catch {
    // fall through to the 400 below
  }
  throw new OperationError(400, "Invalid page cursor");
}
const likeEscape = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

// Server-side search over every lead in the tenant (open and closed), newest first,
// one bounded page at a time.
export async function searchOpportunities(
  db: Database,
  context: Context,
  params: URLSearchParams,
): Promise<OpportunityPage> {
  allowed(context);
  const parsed = searchInput.safeParse(
    Object.fromEntries(
      [...params.entries()].filter(([, value]) => value !== ""),
    ),
  );
  if (!parsed.success)
    throw new OperationError(400, "Invalid opportunity search");
  const f = parsed.data;
  const where: SQL[] = [eq(s.leads.tenantId, context.tenantId)];
  if (f.view === "active")
    where.push(notInArray(s.leads.stage, [...CLOSED_STAGES]));
  if (f.view === "closed")
    where.push(inArray(s.leads.stage, [...CLOSED_STAGES]));
  if (f.view === "new") where.push(eq(s.leads.stage, "new"));
  if (f.division) where.push(eq(s.leads.division, f.division));
  if (f.source) where.push(eq(s.leads.source, f.source));
  if (f.stage) where.push(eq(s.leads.stage, f.stage));
  if (f.qualification) where.push(eq(s.leads.qualification, f.qualification));
  if (f.owner)
    where.push(
      f.owner === "unassigned"
        ? isNull(s.leads.ownerId)
        : eq(s.leads.ownerId, f.owner),
    );
  if (f.q) {
    const pattern = `%${likeEscape(f.q)}%`;
    where.push(
      or(
        ilike(s.leads.name, pattern),
        ilike(s.leads.email, pattern),
        ilike(s.leads.phone, pattern),
        ilike(s.leads.serviceInterest, pattern),
        ilike(s.leads.details, pattern),
      )!,
    );
  }
  if (f.cursor) {
    const { at, id } = decodeCursor(f.cursor);
    where.push(
      or(
        sql`${s.leads.createdAt} < ${at}::timestamptz`,
        and(sql`${s.leads.createdAt} = ${at}::timestamptz`, lt(s.leads.id, id)),
      )!,
    );
  }
  const rows = await db
    .select({ lead: s.leads, cursorAt: cursorTime })
    .from(s.leads)
    .where(and(...where))
    .orderBy(desc(s.leads.createdAt), desc(s.leads.id))
    .limit(f.limit + 1);
  const page = rows.slice(0, f.limit);
  const last = page[page.length - 1];
  return {
    leads: page.map((row) => publicLead(row.lead)),
    nextCursor:
      rows.length > f.limit ? encodeCursor(last.cursorAt, last.lead.id) : null,
  };
}
/**
 * An executed contract wins its opportunity, in the transaction that executes it. The
 * lead row is locked and its version moves like any other edit, with an activity
 * recorded for the acting user. A lead already won is left alone with nothing recorded;
 * so is a lost lead (a person closed it) and a redacted one (it can no longer be edited).
 * Lock order is contract, lead, customer everywhere: redaction locks the lead and then
 * customers, and the job and project inserts take a key-share lock on the customer, so
 * the caller locks the lead (lockOpportunity) right after the contract, before any
 * insert, and calls this at the end with the row it already holds.
 */
export async function lockOpportunity(
  tx: Pick<Database, "select">,
  context: Context,
  opportunityId: string,
) {
  // NO KEY UPDATE: a proposal generation holding a key-share lock on the lead is not blocked.
  const [lead] = await tx
    .select()
    .from(s.leads)
    .where(
      and(
        eq(s.leads.tenantId, context.tenantId),
        eq(s.leads.id, opportunityId),
      ),
    )
    .for("no key update");
  return lead;
}
export async function winOpportunityForExecutedContract(
  tx: Pick<Database, "update" | "insert">,
  context: Context,
  lead: typeof s.leads.$inferSelect | undefined,
): Promise<"won" | "unchanged"> {
  if (!lead || lead.redactedAt || lead.stage === "won" || lead.stage === "lost")
    return "unchanged";
  const [won] = await tx
    .update(s.leads)
    .set({ stage: "won", version: lead.version + 1, updatedAt: new Date() })
    .where(
      and(
        eq(s.leads.tenantId, context.tenantId),
        eq(s.leads.id, lead.id),
        eq(s.leads.version, lead.version),
      ),
    )
    .returning();
  if (!won)
    throw new OperationError(
      409,
      "The opportunity changed since it was read; retry.",
    );
  await tx.insert(s.leadActivities).values({
    id: crypto.randomUUID(),
    tenantId: context.tenantId,
    leadId: lead.id,
    actorId: context.userId,
    eventType: "lead.updated",
    summary: "Marked won: the customer's contract was executed",
    before: publicLead(lead) as unknown as Record<string, unknown>,
    after: publicLead(won) as unknown as Record<string, unknown>,
  });
  return "won";
}
// One opportunity and its latest history, without loading the tenant snapshot.
export async function getOpportunity(
  db: Database,
  context: Context,
  id: string,
) {
  allowed(context);
  const [lead] = await db
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.tenantId, context.tenantId), eq(s.leads.id, id)));
  if (!lead) throw new OperationError(404, "Opportunity not found");
  const [activities, inquiries] = await Promise.all([
    db
      .select()
      .from(s.leadActivities)
      .where(
        and(
          eq(s.leadActivities.tenantId, context.tenantId),
          eq(s.leadActivities.leadId, id),
        ),
      )
      .orderBy(desc(s.leadActivities.createdAt))
      .limit(CRM_DETAIL_HISTORY_LIMIT),
    db
      .select()
      .from(s.inquiries)
      .where(
        and(
          eq(s.inquiries.tenantId, context.tenantId),
          eq(s.inquiries.leadId, id),
        ),
      )
      .orderBy(desc(s.inquiries.createdAt))
      .limit(CRM_DETAIL_HISTORY_LIMIT),
  ]);
  const properties = lead.customerId
    ? await db
        .select()
        .from(s.properties)
        .where(
          and(
            eq(s.properties.tenantId, context.tenantId),
            eq(s.properties.customerId, lead.customerId),
          ),
        )
        .orderBy(asc(s.properties.createdAt))
    : [];
  // Possible duplicates: the same match key on another customer's site. Never merged here.
  const keys = properties.flatMap((row) =>
    row.normalizedKey ? [row.normalizedKey] : [],
  );
  const matches = keys.length
    ? await db
        .select({ key: s.properties.normalizedKey })
        .from(s.properties)
        .where(
          and(
            eq(s.properties.tenantId, context.tenantId),
            inArray(s.properties.normalizedKey, keys),
            ne(s.properties.customerId, lead.customerId!),
          ),
        )
    : [];
  const duplicateKeys = new Set(matches.map((m) => m.key));
  // Names for the customers and sites the history mentions, so it reads in words. Only
  // this tenant's rows, and only for the managers who may open this page anyway.
  const mentioned = (key: "customerId" | "propertyId") => [
    ...new Set(
      activities.flatMap((row) =>
        [row.before, row.after].flatMap((snapshot) => {
          const value = (snapshot as Record<string, unknown> | null)?.[key];
          // Only well-formed ids reach the uuid comparison; anything else is ignored.
          return typeof value === "string" && UUID_TEXT.test(value)
            ? [value]
            : [];
        }),
      ),
    ),
  ];
  const customerIds = mentioned("customerId");
  const propertyIds = mentioned("propertyId");
  const [mentionedCustomers, mentionedProperties] = await Promise.all([
    customerIds.length
      ? db
          .select({ id: s.customers.id, name: s.customers.name })
          .from(s.customers)
          .where(
            and(
              eq(s.customers.tenantId, context.tenantId),
              inArray(s.customers.id, customerIds),
            ),
          )
      : [],
    propertyIds.length
      ? db
          .select({
            id: s.properties.id,
            label: s.properties.label,
            street: s.properties.street,
          })
          .from(s.properties)
          .where(
            and(
              eq(s.properties.tenantId, context.tenantId),
              inArray(s.properties.id, propertyIds),
            ),
          )
      : [],
  ]);
  return {
    lead: publicLead(lead),
    activities: activities.map(publicActivity),
    inquiries: inquiries.map(publicInquiry),
    references: {
      customers: mentionedCustomers,
      properties: mentionedProperties.map((row) => ({
        id: row.id,
        name: row.label ? `${row.label} · ${row.street}` : row.street,
      })),
    },
    properties: properties.map((row) => ({
      ...publicProperty(row),
      possibleDuplicate: Boolean(
        row.normalizedKey && duplicateKeys.has(row.normalizedKey),
      ),
    })),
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
  return db
    .transaction(async (tx) => {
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
      if (id && !existing)
        throw new OperationError(404, "Opportunity not found");
      if (existing?.redactedAt)
        throw new OperationError(
          409,
          "This opportunity's personal data was redacted. It can no longer be edited.",
        );
      let values: ReturnType<typeof leadInput.parse>;
      let note: string | undefined;
      let newProperty: PropertyInput | undefined;
      if (existing) {
        const patch = parsed(leadUpdateInput.safeParse(input));
        const {
          version: submittedVersion,
          note: submittedNote,
          newProperty: submittedProperty,
          ...changes
        } = patch;
        // A note alone is append-only activity, not a lead field: it skips the
        // optimistic lock (any submitted version is ignored) and keeps the
        // version, so it neither fails beside an in-flight save nor marks an
        // open edit form stale. The row is locked above; only updatedAt moves.
        if (
          submittedNote !== undefined &&
          !submittedProperty &&
          Object.keys(changes).length === 0
        ) {
          const [touched] = await tx
            .update(s.leads)
            .set({ updatedAt: new Date() })
            .where(
              and(
                eq(s.leads.tenantId, context.tenantId),
                eq(s.leads.id, existing.id),
              ),
            )
            .returning();
          await tx.insert(s.leadActivities).values({
            id: crypto.randomUUID(),
            tenantId: context.tenantId,
            leadId: existing.id,
            actorId: context.userId,
            eventType: "lead.note_added",
            summary: submittedNote,
            before: publicLead(existing),
            after: publicLead(touched),
          });
          return { id: existing.id, version: existing.version };
        }
        if (submittedVersion !== existing.version)
          throw new OperationError(
            409,
            "This opportunity changed. Refresh before saving.",
          );
        note = submittedNote;
        newProperty = submittedProperty;
        // Moving the opportunity to another customer drops a site that belongs to the old one.
        if (
          "customerId" in changes &&
          changes.customerId !== existing.customerId &&
          !("propertyId" in changes)
        )
          changes.propertyId = null;
        const {
          id: __,
          createdAt: ___,
          updatedAt: ____,
          version: _____,
          redactedAt: ______,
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
      if (newProperty) {
        if (!values.customerId)
          throw new OperationError(
            400,
            "Link a customer before adding a property",
          );
        values.propertyId = await createOrReuseProperty(
          tx as unknown as Database,
          context,
          values.customerId,
          newProperty,
        );
      } else if (
        values.propertyId &&
        !(
          await tx
            .select({ id: s.properties.id })
            .from(s.properties)
            .where(
              and(
                eq(s.properties.tenantId, context.tenantId),
                eq(s.properties.id, values.propertyId),
                ...(values.customerId
                  ? [eq(s.properties.customerId, values.customerId)]
                  : []),
              ),
            )
        )[0]
      )
        throw new OperationError(
          400,
          "Property must belong to this opportunity's customer",
        );
      if (values.propertyId && !values.customerId)
        throw new OperationError(
          400,
          "Property must belong to this opportunity's customer",
        );
      const recordId = id ?? crypto.randomUUID(),
        version = (existing?.version ?? 0) + 1;
      // A lead created from a website inquiry is matched to later inquiries by a key
      // derived from its contact details. Recompute it when staff edit those details,
      // so a later inquiry with the old details no longer attaches to the edited lead.
      // Manually created leads (no key) never take part in intake matching.
      const duplicateKey = existing?.duplicateKey
        ? await duplicateKeyFor(values)
        : (existing?.duplicateKey ?? null);
      if (duplicateKey && duplicateKey !== existing?.duplicateKey) {
        const [clash] = await tx
          .select({ id: s.leads.id })
          .from(s.leads)
          .where(
            and(
              eq(s.leads.tenantId, context.tenantId),
              eq(s.leads.duplicateKey, duplicateKey),
            ),
          );
        if (clash) throw duplicateContactConflict();
      }
      const [updated] = existing
        ? await tx
            .update(s.leads)
            .set({ ...values, duplicateKey, updatedAt: new Date(), version })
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
        // Never put an address in the summary: only staff notes are redacted as free text.
        summary:
          note ??
          (newProperty
            ? "Property added and linked"
            : existing
              ? "Opportunity updated"
              : "Opportunity created"),
        before: existing ? publicLead(existing) : null,
        after: publicLead(updated),
      });
      return { id: recordId, version };
    })
    .catch((error: unknown) => {
      // A concurrent intake or edit claimed the same contact details first.
      if (isUniqueViolation(error, "leads_tenant_id_duplicate_key_unique"))
        throw duplicateContactConflict();
      throw error;
    });
}
/** Adds a site to a customer, or returns the customer's existing site with the same match key. */
export async function createOrReuseProperty(
  db: Database,
  context: Context,
  customerId: string,
  input: PropertyInput,
): Promise<string> {
  const normalizedKey = propertyMatchKey(input);
  if (normalizedKey) {
    const [same] = await db
      .select({ id: s.properties.id })
      .from(s.properties)
      .where(
        and(
          eq(s.properties.tenantId, context.tenantId),
          eq(s.properties.customerId, customerId),
          eq(s.properties.normalizedKey, normalizedKey),
        ),
      )
      .limit(1);
    if (same) return same.id;
  }
  const id = crypto.randomUUID();
  const values = {
    ...input,
    id,
    tenantId: context.tenantId,
    customerId,
    normalizedKey,
    createdBy: context.userId,
  };
  if (!normalizedKey) {
    await db.insert(s.properties).values(values);
    return id;
  }
  // A concurrent caller may insert the same normalized address between the
  // lookup above and this insert. The partial unique index makes that a
  // no-op instead of a duplicate, and the following select converges both
  // callers on whichever row won.
  await db
    .insert(s.properties)
    .values(values)
    .onConflictDoNothing({
      target: [
        s.properties.tenantId,
        s.properties.customerId,
        s.properties.normalizedKey,
      ],
      where: sql`${s.properties.normalizedKey} is not null`,
    });
  const [existing] = await db
    .select({ id: s.properties.id })
    .from(s.properties)
    .where(
      and(
        eq(s.properties.tenantId, context.tenantId),
        eq(s.properties.customerId, customerId),
        eq(s.properties.normalizedKey, normalizedKey),
      ),
    )
    .limit(1);
  return existing?.id ?? id;
}
function publicProperty(row: typeof s.properties.$inferSelect): Property {
  return {
    id: row.id,
    customerId: row.customerId,
    label: row.label,
    street: row.street,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    createdAt: row.createdAt.toISOString(),
  };
}
function duplicateContactConflict() {
  return new OperationError(
    409,
    "Another open opportunity already has these contact details and request. Update that opportunity instead.",
  );
}
function isUniqueViolation(error: unknown, constraint: string) {
  for (let e: unknown = error; e && typeof e === "object";) {
    const {
      code,
      constraint: name,
      cause,
    } = e as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (code === "23505" && name === constraint) return true;
    e = cause;
  }
  return false;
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
      if (request.method === "GET")
        return Response.json(
          id
            ? await getOpportunity(db, context, id)
            : await searchOpportunities(
                db,
                context,
                new URL(request.url).searchParams,
              ),
          { headers: { "Cache-Control": "private, no-store" } },
        );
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
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
async function hash(value: string) {
  return hex(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
}
// Intake de-duplication key: website inquiries with identical contact details and
// request attach to the same open lead.
function duplicateKeyFor(data: {
  email: string;
  division: string;
  details: string;
  name: string;
  phone: string;
  serviceInterest: string;
}) {
  return hash(
    JSON.stringify([
      data.email,
      data.division,
      data.details,
      data.name.toLowerCase(),
      data.phone,
      data.serviceInterest,
    ]),
  );
}
// ---- Caller fingerprints for the intake rate limit ----
// A fingerprint is HMAC-SHA-256 over the caller's network address, keyed by a key
// derived from BETTER_AUTH_SECRET under a fixed context label. Unlike a bare hash it
// cannot be reversed by enumerating the IPv4 space without the server secret.
export const INQUIRY_FINGERPRINT_CONTEXT = "apex/inquiry-caller-fingerprint/v1";
const encoder = new TextEncoder();
let fingerprintKey: { secret: string; key: Promise<CryptoKey> } | undefined;
async function hmac(key: CryptoKey, value: string) {
  return crypto.subtle.sign("HMAC", key, encoder.encode(value));
}
function importHmacKey(raw: BufferSource) {
  return crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}
function fingerprintKeyFor(secret: string) {
  if (fingerprintKey?.secret !== secret)
    fingerprintKey = {
      secret,
      key: importHmacKey(encoder.encode(secret)).then(async (root) =>
        importHmacKey(await hmac(root, INQUIRY_FINGERPRINT_CONTEXT)),
      ),
    };
  return fingerprintKey.key;
}
function parseIpv4(value: string): number[] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}
function parseIpv6(value: string): number[] | null {
  let text = value;
  const dotted = text.lastIndexOf(":");
  if (dotted !== -1 && text.slice(dotted + 1).includes(".")) {
    const v4 = parseIpv4(text.slice(dotted + 1));
    if (!v4) return null;
    text = `${text.slice(0, dotted + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!groups.every((g) => /^[\da-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}
// The rate-limit identity of a caller address. IPv6 callers are bucketed by their
// /64 prefix: a single subscriber is usually delegated a whole /64 (or more), so
// per-address buckets could be rotated trivially. IPv4-mapped IPv6 is treated as IPv4.
export function callerBucket(address: string): string {
  let value = address.trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  const zone = value.indexOf("%");
  if (zone !== -1) value = value.slice(0, zone);
  const v4 = parseIpv4(value);
  if (v4) return `v4:${v4.join(".")}`;
  const v6 = parseIpv6(value);
  if (!v6) return `other:${value}`;
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff)
    return `v4:${[v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255].join(".")}`;
  return `v6:${v6
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}
export async function callerFingerprint(
  address: string,
  secret = process.env.BETTER_AUTH_SECRET,
) {
  // Fail closed: without the server secret no fingerprint can be computed safely.
  if (!secret || secret.length < 32)
    throw new OperationError(
      503,
      "Inquiry intake is not configured. Please call APEX.",
    );
  return hex(
    await hmac(await fingerprintKeyFor(secret), callerBucket(address)),
  );
}
// Public intake rate limits, counted over a rolling hour from accepted
// inquiries (replays of an already-recorded submission are never counted).
// Turnstile is the first gate; these are the second.
//  - The per-caller limit is the PRIMARY control. A caller is the keyed HMAC of its
//    cf-connecting-ip, with IPv6 bucketed by /64 (see callerFingerprint).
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
//    allowed, so a flood cannot lock out a legitimate first-time lead...
//  - ...up to a hard ceiling (twice the backstop). A flood that rotates addresses
//    gets each new address admitted once, so the first-time exemption itself is
//    bounded: at the ceiling every identified caller, new or not, is refused until
//    the hour rolls over. The no-IP bucket keeps its own cap and is unaffected.
export const UNIDENTIFIED_CALLER = "global";
export const INQUIRY_CALLER_LIMIT_PER_HOUR = 10;
export const INQUIRY_UNIDENTIFIED_LIMIT_PER_HOUR = 30;
export const INQUIRY_BACKSTOP_PER_HOUR = 600;
export const INQUIRY_HARD_CEILING_PER_HOUR = 2 * INQUIRY_BACKSTOP_PER_HOUR;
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
  const duplicateKey = await duplicateKeyFor(data);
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
        ((rate.caller >= 1 && rate.identified >= INQUIRY_BACKSTOP_PER_HOUR) ||
          rate.identified >= INQUIRY_HARD_CEILING_PER_HOUR))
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
      // Computed before any external call so a missing secret fails closed early.
      const fingerprint = clientIp
        ? await callerFingerprint(clientIp)
        : UNIDENTIFIED_CALLER;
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
        fingerprint,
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
