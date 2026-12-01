import { sql, type SQL } from "drizzle-orm";
import { emptyEstimateDraft } from "../../../../packages/domain/src/estimate-draft";

// Personal-data redaction for CRM intake records (an erasure request).
//
// `inquiries` and `lead_activities` are append-only evidence. Migration 0010 allows exactly one
// kind of UPDATE on them: replacing personal fields with REDACTION_MARKER (the exact form is
// computed by the database functions apex_redact_inquiry_payload / apex_redact_crm_snapshot) and
// stamping redacted_at once. The database refuses it unless the principal holds
// apex_crm_redactor with USAGE (inherited membership; on PostgreSQL 16+ a role creator's implicit
// non-inheriting membership does not count) AND the transaction sets apex.crm_redaction = 'on'.
// Grant the role only to the operator principal that runs the CLI, never to the runtime role.
//
// What one run changes for the selected person, in one transaction:
//  - inquiries: name/email/phone/details -> marker, click identifiers and referrer dropped
//    (utm_* campaign attribution kept), payload_hash and caller fingerprint -> 'redacted'.
//  - lead_activities of the affected leads: personal fields in before/after snapshots -> marker,
//    staff note text -> marker. Event types, actors and timestamps are kept.
//  - leads: name/details -> marker, email/phone emptied, intake match key cleared, redacted_at set;
//    a redacted lead can no longer be edited (mutateLead answers 409).
//  - estimates (the working estimate of every matching lead, when that table exists): the whole
//    draft is replaced by an empty one and its confirmations are cleared. A re-run also blanks an
//    estimate saved after an earlier run. The application refuses to save an estimate for a
//    redacted lead (re-checked under a row lock inside the save). Issued proposal versions are
//    immutable evidence and are not changed here. The operator principal needs SELECT and UPDATE
//    on estimates; without them the run stops with a message naming the grant.
//  - customer_contacts for the person's email addresses are deleted.
//  - customers created for the person are renamed to the marker only when nothing else depends on
//    them (no project, no proposal, no other unredacted lead, no other contact), and their
//    properties' addresses are replaced by the marker under the same rule. Customers that are
//    business records of delivered or proposed work, and their sites, are kept and reported for
//    manual review. Inquiry projectAddress values are redacted with the other inquiry fields.
//  - one 'lead.redacted' activity per lead records that a redaction occurred, with the operator's
//    reference and counts only, so the audit trail survives the erasure.
// Re-running is idempotent: already-redacted rows are never selected again.
export const REDACTION_MARKER = "[redacted]";
export const REDACTOR_ROLE = "apex_crm_redactor";

export class RedactionError extends Error {}

type Executor = { execute(query: SQL): Promise<{ rows: unknown[] }> };
type Transactional = Executor & {
  transaction<T>(work: (tx: Executor) => Promise<T>): Promise<T>;
};

export type RedactionTarget = {
  tenantId: string;
  /** Every lead and inquiry carrying this email address (case-insensitive). */
  email?: string;
  /** Exactly this lead and everything attached to it. */
  leadId?: string;
  /** Operator ticket reference recorded in the audit activity. Must not contain personal data. */
  reference: string;
};

export type RedactionResult = {
  apply: boolean;
  leads: number;
  inquiries: number;
  activities: number;
  contacts: number;
  /** Working estimates of the redacted leads that were blanked. */
  estimates: number;
  customersRedacted: number;
  /** Customers linked to the person but kept because other records depend on them. */
  customersRetained: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REFERENCE = /^[A-Za-z0-9._:/-]{1,80}$/;

function validate(target: RedactionTarget) {
  if (!UUID.test(target.tenantId))
    throw new RedactionError("tenantId must be a lowercase UUID");
  if ((target.email === undefined) === (target.leadId === undefined))
    throw new RedactionError(
      "Select exactly one of an email address or a lead id",
    );
  const email = target.email?.trim().toLowerCase();
  if (
    email !== undefined &&
    (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254)
  )
    throw new RedactionError("email must be a single email address");
  if (target.leadId !== undefined && !UUID.test(target.leadId))
    throw new RedactionError("leadId must be a lowercase UUID");
  if (!REFERENCE.test(target.reference))
    throw new RedactionError(
      "reference must be 1-80 characters of letters, digits and . _ : / - (a ticket id, never personal data)",
    );
  return { email: email ?? null, leadId: target.leadId ?? null };
}

const uuids = (ids: string[]) => sql`${sql.param(ids)}::uuid[]`;

export async function redactCrmPersonalData(
  db: Transactional,
  target: RedactionTarget,
  options: { apply?: boolean } = {},
): Promise<RedactionResult> {
  const { email, leadId } = validate(target);
  const apply = options.apply === true;
  const tenantId = target.tenantId;
  return db.transaction(async (tx) => {
    if (apply) {
      const [{ allowed }] = (
        await tx.execute(
          sql`SELECT pg_has_role(current_user, ${REDACTOR_ROLE}, 'USAGE') AS allowed`,
        )
      ).rows as { allowed: boolean }[];
      if (!allowed)
        throw new RedactionError(
          `Redaction requires a database principal with inherited membership in ${REDACTOR_ROLE}`,
        );
      await tx.execute(
        sql`SELECT set_config('apex.crm_redaction', 'on', true)`,
      );
    }
    // Same lock as public intake: no inquiry for this tenant can land mid-redaction.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`,
    );
    const leads = (
      await tx.execute(sql`
        SELECT id, lower(email) AS email, customer_id, redacted_at FROM leads
        WHERE tenant_id = ${tenantId}::uuid AND (
          id = ${leadId}::uuid
          OR (${email}::text IS NOT NULL AND lower(email) = ${email})
          OR id IN (
            SELECT lead_id FROM inquiries
            WHERE tenant_id = ${tenantId}::uuid AND redacted_at IS NULL
              AND ${email}::text IS NOT NULL AND lower(payload->>'email') = ${email}))
        ORDER BY id FOR UPDATE`)
    ).rows as {
      id: string;
      email: string;
      customer_id: string | null;
      redacted_at: Date | null;
    }[];
    if (leadId && !leads.length)
      throw new RedactionError("No lead with that id exists in this tenant");
    const leadIds = leads.map((l) => l.id);
    const pendingLeads = leads.filter((l) => !l.redacted_at).map((l) => l.id);
    const inquiries = (
      await tx.execute(sql`
        SELECT id, lead_id FROM inquiries
        WHERE tenant_id = ${tenantId}::uuid AND redacted_at IS NULL
          AND (lead_id = ANY(${uuids(leadIds)})
            OR (${email}::text IS NOT NULL AND lower(payload->>'email') = ${email}))`)
    ).rows as { id: string; lead_id: string }[];
    const activities = (
      await tx.execute(sql`
        SELECT id, lead_id FROM lead_activities
        WHERE tenant_id = ${tenantId}::uuid AND redacted_at IS NULL AND lead_id = ANY(${uuids(leadIds)})`)
    ).rows as { id: string; lead_id: string }[];
    // Contacts are matched only by an address that provably belongs to the
    // request: the requested email itself, or (when targeting a lead by id) that
    // lead's current email. A lead found through an older inquiry may now carry
    // a different address, whose contacts must not be erased by this request.
    const emails = (email ? [email] : leads.map((l) => l.email)).filter(
      Boolean,
    );
    const contacts = (
      await tx.execute(sql`
        SELECT id, customer_id FROM customer_contacts
        WHERE tenant_id = ${tenantId}::uuid AND normalized_email = ANY(${sql.param(emails)}::text[])
        FOR UPDATE`)
    ).rows as { id: string; customer_id: string }[];
    const candidates = [
      ...new Set([
        ...leads.flatMap((l) => (l.customer_id ? [l.customer_id] : [])),
        ...contacts.map((c) => c.customer_id),
      ]),
    ];
    const proposals = (
      await tx.execute(
        sql`SELECT to_regclass('public.proposals') IS NOT NULL AS present`,
      )
    ).rows as { present: boolean }[];
    const hasEstimates = (
      await tx.execute(
        sql`SELECT to_regclass('public.estimates') IS NOT NULL AS present`,
      )
    ).rows as { present: boolean }[];
    if (hasEstimates[0].present) {
      const [grants] = (
        await tx.execute(sql`
          SELECT has_table_privilege(current_user, 'public.estimates', 'SELECT') AS can_select,
            has_table_privilege(current_user, 'public.estimates', 'UPDATE') AS can_update`)
      ).rows as { can_select: boolean; can_update: boolean }[];
      if (!grants.can_select || !grants.can_update)
        throw new RedactionError(
          "Redaction also blanks working estimates and needs the grant: GRANT SELECT, UPDATE ON estimates TO <operator principal>",
        );
    }
    const blankEstimate = JSON.stringify(emptyEstimateDraft());
    const estimateIds = hasEstimates[0].present
      ? (
          (
            await tx.execute(sql`
              SELECT id FROM estimates
              WHERE tenant_id = ${tenantId}::uuid AND opportunity_id = ANY(${uuids(leadIds)})
                AND (content <> ${blankEstimate}::jsonb OR confirmation_evidence <> '{}'::jsonb)
              FOR UPDATE`)
          ).rows as { id: string }[]
        ).map((row) => row.id)
      : [];
    const dependents = (
      await tx.execute(sql`
        SELECT c.id,
          EXISTS (SELECT 1 FROM projects p WHERE p.tenant_id = c.tenant_id AND p.customer_id = c.id)
          ${proposals[0].present ? sql`OR EXISTS (SELECT 1 FROM proposals q WHERE q.tenant_id = c.tenant_id AND q.customer_id = c.id)` : sql``}
          OR EXISTS (SELECT 1 FROM leads l WHERE l.tenant_id = c.tenant_id AND l.customer_id = c.id
            AND l.redacted_at IS NULL AND NOT (l.id = ANY(${uuids(leadIds)})))
          OR EXISTS (SELECT 1 FROM customer_contacts k WHERE k.tenant_id = c.tenant_id AND k.customer_id = c.id
            AND NOT (k.id = ANY(${uuids(contacts.map((k) => k.id))})))
          AS retained
        FROM customers c
        WHERE c.tenant_id = ${tenantId}::uuid AND c.id = ANY(${uuids(candidates)}) AND c.name <> ${REDACTION_MARKER}
        FOR UPDATE OF c`)
    ).rows as { id: string; retained: boolean }[];
    const redactable = dependents.filter((c) => !c.retained).map((c) => c.id);
    const result: RedactionResult = {
      apply,
      leads: pendingLeads.length,
      inquiries: inquiries.length,
      activities: activities.length,
      contacts: contacts.length,
      estimates: estimateIds.length,
      customersRedacted: redactable.length,
      customersRetained: dependents.filter((c) => c.retained).map((c) => c.id),
    };
    if (!apply) return result;

    await tx.execute(sql`
      UPDATE inquiries SET payload = apex_redact_inquiry_payload(payload), payload_hash = 'redacted',
        fingerprint = 'redacted', redacted_at = now()
      WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${uuids(inquiries.map((i) => i.id))})`);
    await tx.execute(sql`
      UPDATE lead_activities SET before = apex_redact_crm_snapshot(before), after = apex_redact_crm_snapshot(after),
        summary = CASE WHEN event_type = 'lead.note_added' THEN ${REDACTION_MARKER} ELSE summary END, redacted_at = now()
      WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${uuids(activities.map((a) => a.id))})`);
    await tx.execute(sql`
      UPDATE leads SET name = ${REDACTION_MARKER}, email = '', phone = '', details = ${REDACTION_MARKER},
        duplicate_key = NULL, redacted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${uuids(pendingLeads)})`);
    if (estimateIds.length)
      await tx.execute(sql`
        UPDATE estimates SET content = ${blankEstimate}::jsonb,
          confirmation_evidence = '{}'::jsonb, version = version + 1, updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${uuids(estimateIds)})`);
    await tx.execute(sql`
      DELETE FROM customer_contacts WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${uuids(contacts.map((c) => c.id))})`);
    await tx.execute(sql`
      UPDATE customers SET name = ${REDACTION_MARKER} WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${uuids(redactable)})`);
    await tx.execute(sql`
      UPDATE properties SET label = '', street = ${REDACTION_MARKER}, city = '', state = '', postal_code = '',
        normalized_key = NULL
      WHERE tenant_id = ${tenantId}::uuid AND customer_id = ANY(${uuids(redactable)})`);
    // Audit evidence that a redaction occurred, written after the redaction so it is kept as is.
    for (const id of leadIds) {
      const details = {
        reference: target.reference,
        inquiries: inquiries.filter((i) => i.lead_id === id).length,
        activities: activities.filter((a) => a.lead_id === id).length,
      };
      if (
        !details.inquiries &&
        !details.activities &&
        !pendingLeads.includes(id)
      )
        continue;
      await tx.execute(sql`
        INSERT INTO lead_activities (id, tenant_id, lead_id, actor_id, event_type, summary, after)
        VALUES (gen_random_uuid(), ${tenantId}::uuid, ${id}::uuid, NULL, 'lead.redacted',
          'Personal data redacted on request', ${JSON.stringify(details)}::jsonb)`);
    }
    return result;
  });
}
