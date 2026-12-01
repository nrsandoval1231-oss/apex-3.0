import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as proposalSchema from "../../../../packages/database/src/schema-proposals";
import { emptyEstimateDraft } from "../../../../packages/domain/src/estimate-draft";
import { saveEstimate } from "./estimates";
import * as s from "../../../../packages/database/src/schema";
import { closeDatabase, getDatabase, type Database } from "./db";
import { getCrmSnapshot, mutateLead, submitInquiry } from "./crm";
import {
  REDACTION_MARKER,
  RedactionError,
  redactCrmPersonalData,
} from "./crm-redaction";
import type { Context } from "./operations";

describe("redaction target validation (no database)", () => {
  const neverCalled = {
    execute: async () => {
      throw new Error("database must not be queried");
    },
    transaction: async () => {
      throw new Error("database must not be queried");
    },
  };
  it("requires a tenant, exactly one selector and a personal-data-free reference", async () => {
    const tenantId = randomUUID();
    for (const target of [
      { tenantId: "nope", email: "a@example.test", reference: "T-1" },
      { tenantId, reference: "T-1" },
      {
        tenantId,
        email: "a@example.test",
        leadId: randomUUID(),
        reference: "T-1",
      },
      { tenantId, email: "not an email", reference: "T-1" },
      { tenantId, leadId: "nope", reference: "T-1" },
      { tenantId, email: "a@example.test", reference: "Jane Doe asked" },
      { tenantId, email: "a@example.test", reference: "" },
    ])
      await expect(
        redactCrmPersonalData(neverCalled, target, { apply: true }),
      ).rejects.toBeInstanceOf(RedactionError);
  });
});

const enabled = !!process.env.DATABASE_URL;
describe.skipIf(!enabled)(
  "CRM personal-data redaction against PostgreSQL",
  () => {
    let db: Database;
    let pool: Pool;
    const tenantId = randomUUID(),
      managerId = randomUUID();
    const roles: string[] = [];
    let ctx: Context;
    const person = "erase.me@example.test";
    const input = (overrides: Record<string, unknown> = {}) => ({
      submissionId: randomUUID(),
      name: "Erase Me",
      email: person,
      phone: "555-0100",
      division: "designer-pools",
      serviceInterest: "Pool",
      details: "Private backyard details",
      projectAddress: "12 Private Lane, Lubbock TX 79401",
      consent: true,
      landingPage: "/contact",
      attribution: {
        utm_source: "instagram",
        utm_campaign: "spring",
        gclid: "click-id-123",
        referrer: "https://example.test/?q=erase.me",
      },
      ...overrides,
    });
    const dbError = (promise: Promise<unknown>) =>
      promise.then(
        () => "no error",
        (error: { cause?: { message?: string }; message: string }) =>
          error.cause?.message ?? error.message,
      );
    async function dropRole(role: string) {
      try {
        await pool.query(`DROP OWNED BY "${role}"`);
        await pool.query(`DROP ROLE IF EXISTS "${role}"`);
      } catch {
        // ignored by design: harmless leftover state on a disposable database
      }
    }
    async function grantTables(role: string) {
      await pool.query(
        `GRANT SELECT, UPDATE ON inquiries, lead_activities, leads, customers, properties TO "${role}"`,
      );
      await pool.query(`GRANT INSERT ON lead_activities TO "${role}"`);
      await pool.query(
        `GRANT SELECT, UPDATE, DELETE ON customer_contacts TO "${role}"`,
      );
      await pool.query(`GRANT SELECT ON projects TO "${role}"`);
      if (
        (await pool.query("select to_regclass('public.proposals') as t"))
          .rows[0].t
      )
        await pool.query(`GRANT SELECT ON proposals TO "${role}"`);
      // The operator blanks working estimates too (SELECT ... FOR UPDATE, then UPDATE).
      if (
        (await pool.query("select to_regclass('public.estimates') as t"))
          .rows[0].t
      )
        await pool.query(`GRANT SELECT, UPDATE ON estimates TO "${role}"`);
    }
    async function restrictedPool(member: boolean) {
      const role = `apex_test_redact_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      roles.push(role);
      await pool.query(`CREATE ROLE "${role}" NOLOGIN`);
      await grantTables(role);
      if (member) await pool.query(`GRANT apex_crm_redactor TO "${role}"`);
      return new Pool({
        connectionString: process.env.DATABASE_URL,
        options: `-c role=${role}`,
      });
    }
    const leadsFor = () =>
      db.select().from(s.leads).where(eq(s.leads.tenantId, tenantId));
    const inquiriesFor = () =>
      db.select().from(s.inquiries).where(eq(s.inquiries.tenantId, tenantId));

    beforeAll(async () => {
      process.env.BETTER_AUTH_URL ??= "http://localhost:3100";
      db = await getDatabase();
      pool = new Pool({ connectionString: process.env.DATABASE_URL });
      const stale = await pool.query(
        "select rolname from pg_roles where rolname like 'apex\\_test\\_redact\\_%'",
      );
      for (const { rolname } of stale.rows as Array<{ rolname: string }>)
        await dropRole(rolname);
      await db
        .insert(s.tenants)
        .values({ id: tenantId, name: "Redaction test" });
      await db.insert(s.user).values({
        id: managerId,
        name: "Redaction Manager",
        email: `${managerId}@example.test`,
      });
      await db
        .insert(s.memberships)
        .values({ tenantId, userId: managerId, role: "manager" });
      ctx = { tenantId, userId: managerId, role: "manager" };
      // Two inquiries from the person (same lead), one note mentioning them, and a bystander.
      await submitInquiry(db, tenantId, input(), "fingerprint-a");
      await submitInquiry(db, tenantId, input(), "fingerprint-a");
      const [lead] = await leadsFor();
      await mutateLead(
        db,
        ctx,
        {
          version: lead.version,
          stage: "contacted",
          note: "Called Erase Me at 555-0100",
        },
        lead.id,
      );
      // Staff turn the inquiry address into the customer's site.
      await mutateLead(
        db,
        ctx,
        {
          version: lead.version + 1,
          newProperty: {
            street: "12 Private Lane",
            city: "Lubbock",
            state: "TX",
            postalCode: "79401",
          },
        },
        lead.id,
      );
      await submitInquiry(
        db,
        tenantId,
        input({
          name: "Bystander",
          email: "keep@example.test",
          details: "Keep me",
          projectAddress: "1 Keep Road",
        }),
        "fingerprint-b",
      );
    });

    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          proposalSchema.estimates,
          s.leadActivities,
          s.inquiries,
          s.projects,
          s.leads,
          s.properties,
          s.customerContacts,
          s.customers,
          s.memberships,
        ])
          await tx.delete(table).where(eq(table.tenantId, tenantId));
      });
      await db.delete(s.user).where(eq(s.user.id, managerId));
      await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      for (const role of roles) await dropRole(role);
      await pool.end();
      await closeDatabase();
    });

    it("keeps evidence immutable outside the gated redaction, even for a superuser", async () => {
      // No declared intent: the statement gate refuses.
      expect(
        await dbError(
          db.execute(
            sql`UPDATE inquiries SET payload = '{}'::jsonb WHERE tenant_id = ${tenantId}::uuid`,
          ),
        ),
      ).toMatch(/immutable/);
      // Declared intent but anything other than the fixed redaction: the row guard refuses.
      for (const change of [
        sql`UPDATE inquiries SET payload = '{}'::jsonb, payload_hash = 'redacted', fingerprint = 'redacted', redacted_at = now() WHERE tenant_id = ${tenantId}::uuid`,
        sql`UPDATE inquiries SET payload = apex_redact_inquiry_payload(payload), payload_hash = 'redacted', fingerprint = 'redacted', redacted_at = now(), created_at = now() WHERE tenant_id = ${tenantId}::uuid`,
        sql`UPDATE inquiries SET payload = apex_redact_inquiry_payload(payload), payload_hash = 'redacted', fingerprint = 'redacted' WHERE tenant_id = ${tenantId}::uuid`,
        sql`UPDATE lead_activities SET summary = 'rewritten', redacted_at = now() WHERE tenant_id = ${tenantId}::uuid`,
      ])
        expect(
          await dbError(
            db.transaction(async (tx) => {
              await tx.execute(
                sql`SELECT set_config('apex.crm_redaction', 'on', true)`,
              );
              await tx.execute(change);
            }),
          ),
        ).toMatch(/immutable/);
      expect(
        await dbError(
          db.execute(
            sql`DELETE FROM inquiries WHERE tenant_id = ${tenantId}::uuid`,
          ),
        ),
      ).toMatch(/immutable/);
      expect(
        await dbError(
          db.execute(
            sql`DELETE FROM lead_activities WHERE tenant_id = ${tenantId}::uuid`,
          ),
        ),
      ).toMatch(/immutable/);
      expect((await inquiriesFor()).every((i) => i.redactedAt === null)).toBe(
        true,
      );
    });

    it("is a dry run by default and changes nothing", async () => {
      const result = await redactCrmPersonalData(db, {
        tenantId,
        email: "ERASE.me@example.test",
        reference: "DSR-1",
      });
      expect(result).toMatchObject({
        apply: false,
        leads: 1,
        inquiries: 2,
        contacts: 1,
        customersRedacted: 1,
        customersRetained: [],
      });
      expect(result.activities).toBeGreaterThanOrEqual(4);
      expect((await leadsFor()).every((l) => l.redactedAt === null)).toBe(true);
    });

    it("refuses principals without inherited membership in apex_crm_redactor", async () => {
      const outsider = await restrictedPool(false);
      try {
        await expect(
          redactCrmPersonalData(
            drizzle(outsider),
            { tenantId, email: person, reference: "DSR-1" },
            { apply: true },
          ),
        ).rejects.toThrow(/apex_crm_redactor/);
        // Bypassing the library does not help: the database gate refuses too.
        const client = await outsider.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            "SELECT set_config('apex.crm_redaction', 'on', true)",
          );
          await expect(
            client.query(
              "UPDATE inquiries SET payload = apex_redact_inquiry_payload(payload), payload_hash = 'redacted', fingerprint = 'redacted', redacted_at = now() WHERE tenant_id = $1",
              [tenantId],
            ),
          ).rejects.toThrow(/apex_crm_redactor/);
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
      } finally {
        await outsider.end();
      }
      expect((await inquiriesFor()).every((i) => i.redactedAt === null)).toBe(
        true,
      );
    });

    it("does not accept a role creator's implicit non-inheriting membership (PostgreSQL 16+)", async () => {
      const version = Number(
        (await pool.query("show server_version_num")).rows[0]
          .server_version_num,
      );
      if (version < 160000) return; // earlier servers have no implicit creator membership
      const creator = `apex_test_redact_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      roles.push(creator);
      await pool.query(`CREATE ROLE "${creator}" NOLOGIN CREATEROLE`);
      // The state a migrating principal is left in for apex_crm_redactor.
      await pool.query(
        `GRANT apex_crm_redactor TO "${creator}" WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`,
      );
      await grantTables(creator);
      const restricted = new Pool({
        connectionString: process.env.DATABASE_URL,
        options: `-c role=${creator}`,
      });
      try {
        expect(
          (
            await restricted.query(
              "select pg_has_role(current_user, 'apex_crm_redactor', 'MEMBER') as m",
            )
          ).rows[0].m,
        ).toBe(true);
        await expect(
          redactCrmPersonalData(
            drizzle(restricted),
            { tenantId, email: person, reference: "DSR-1" },
            { apply: true },
          ),
        ).rejects.toThrow(/apex_crm_redactor/);
      } finally {
        await restricted.end();
      }
    });

    it("redacts the person's data for a member principal, keeps audit evidence, and is idempotent", async () => {
      const member = await restrictedPool(true);
      try {
        const result = await redactCrmPersonalData(
          drizzle(member),
          { tenantId, email: person, reference: "DSR-1" },
          { apply: true },
        );
        expect(result).toMatchObject({
          apply: true,
          leads: 1,
          inquiries: 2,
          contacts: 1,
          customersRedacted: 1,
        });
        const again = await redactCrmPersonalData(
          drizzle(member),
          { tenantId, email: person, reference: "DSR-1" },
          { apply: true },
        );
        expect(again).toMatchObject({
          leads: 0,
          inquiries: 0,
          activities: 0,
          contacts: 0,
        });
      } finally {
        await member.end();
      }
      const leads = await leadsFor();
      const erased = leads.find((l) => l.redactedAt)!;
      expect(erased).toMatchObject({
        name: REDACTION_MARKER,
        email: "",
        phone: "",
        details: REDACTION_MARKER,
        duplicateKey: null,
      });
      const bystander = leads.find((l) => l.id !== erased.id)!;
      expect(bystander).toMatchObject({ name: "Bystander", redactedAt: null });

      const inquiries = await inquiriesFor();
      const redacted = inquiries.filter((i) => i.leadId === erased.id);
      expect(redacted).toHaveLength(2);
      for (const row of redacted) {
        expect(row.redactedAt).not.toBeNull();
        expect(row.payloadHash).toBe("redacted");
        expect(row.fingerprint).toBe("redacted");
        expect(row.payload).toMatchObject({
          name: REDACTION_MARKER,
          email: REDACTION_MARKER,
          phone: REDACTION_MARKER,
          details: REDACTION_MARKER,
          division: "designer-pools",
          consent: true,
          attribution: { utm_source: "instagram", utm_campaign: "spring" },
        });
        expect(row.payload.attribution).not.toHaveProperty("gclid");
        expect(row.payload.attribution).not.toHaveProperty("referrer");
        expect(JSON.stringify(row.payload)).not.toMatch(
          /erase|555-0100|backyard|private lane/i,
        );
        expect(row.payload.projectAddress).toBe(REDACTION_MARKER);
      }
      expect(
        inquiries.find((i) => i.leadId === bystander.id)?.payload,
      ).toMatchObject({ name: "Bystander", email: "keep@example.test" });

      const activities = await db
        .select()
        .from(s.leadActivities)
        .where(
          and(
            eq(s.leadActivities.tenantId, tenantId),
            eq(s.leadActivities.leadId, erased.id),
          ),
        );
      const history = activities.filter((a) => a.eventType !== "lead.redacted");
      expect(history.every((a) => a.redactedAt)).toBe(true);
      expect(JSON.stringify(history)).not.toMatch(
        /erase|555-0100|backyard|private lane/i,
      );
      expect(
        history.find((a) => a.eventType === "lead.note_added"),
      ).toMatchObject({
        summary: REDACTION_MARKER,
        actorId: managerId,
        after: { stage: "contacted" },
      });
      const audit = activities.filter((a) => a.eventType === "lead.redacted");
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorId: null,
        redactedAt: null,
        after: { reference: "DSR-1", inquiries: 2 },
      });

      const contacts = await db
        .select()
        .from(s.customerContacts)
        .where(eq(s.customerContacts.tenantId, tenantId));
      expect(contacts.map((c) => c.normalizedEmail)).toEqual([
        "keep@example.test",
      ]);
      const customers = await db
        .select()
        .from(s.customers)
        .where(eq(s.customers.tenantId, tenantId));
      expect(customers.map((c) => c.name).sort()).toEqual([
        "Bystander",
        REDACTION_MARKER,
      ]);
      // The redacted customer's site address is gone; the link to the lead stays.
      const sites = await db
        .select()
        .from(s.properties)
        .where(eq(s.properties.tenantId, tenantId));
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({
        street: REDACTION_MARKER,
        city: "",
        state: "",
        postalCode: "",
        normalizedKey: null,
      });
      expect(erased.propertyId).toBe(sites[0].id);

      // A redacted row can never be changed again, even through the gate.
      expect(
        await dbError(
          db.transaction(async (tx) => {
            await tx.execute(
              sql`SELECT set_config('apex.crm_redaction', 'on', true)`,
            );
            await tx.execute(
              sql`UPDATE inquiries SET payload = apex_redact_inquiry_payload(payload), payload_hash = 'redacted', fingerprint = 'redacted', redacted_at = now() WHERE tenant_id = ${tenantId}::uuid AND lead_id = ${erased.id}::uuid`,
            );
          }),
        ),
      ).toMatch(/already redacted/);
      // Staff can no longer edit the redacted lead, and the workspace still loads.
      await expect(
        mutateLead(
          db,
          ctx,
          { version: erased.version, stage: "lost" },
          erased.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      // Notes skip the optimistic lock but not the redaction guard.
      await expect(
        mutateLead(db, ctx, { note: "After erasure" }, erased.id),
      ).rejects.toMatchObject({ status: 409 });
      const snap = (await getCrmSnapshot(db, ctx))!;
      expect(
        snap.leads.find((l) => l.id === erased.id)?.redactedAt,
      ).toBeTruthy();
      expect(snap.inquiries.every((i) => !("redactedAt" in i))).toBe(true);
      // The same person can submit again later; that is new, unredacted demand.
      await submitInquiry(db, tenantId, input(), "fingerprint-a");
      expect((await leadsFor()).filter((l) => l.email === person)).toHaveLength(
        1,
      );
    });

    it("erasing an email never deletes contacts for a different address on the same lead", async () => {
      const oldEmail = "moved.old@example.test",
        newEmail = "moved.new@example.test";
      await submitInquiry(
        db,
        tenantId,
        input({ name: "Moved Person", email: oldEmail, details: "Moved" }),
        "fingerprint-moved",
      );
      const [lead] = (await leadsFor()).filter((l) => l.email === oldEmail);
      // Staff later changed the lead to another address; an older inquiry still
      // holds the original one.
      await mutateLead(
        db,
        ctx,
        { version: lead.version, email: newEmail },
        lead.id,
      );
      const otherCustomerId = randomUUID(),
        otherContactId = randomUUID();
      await db
        .insert(s.customers)
        .values({ id: otherCustomerId, tenantId, name: "New Address Owner" });
      await db.insert(s.customerContacts).values({
        id: otherContactId,
        tenantId,
        customerId: otherCustomerId,
        normalizedEmail: newEmail,
      });
      const member = await restrictedPool(true);
      try {
        const result = await redactCrmPersonalData(
          drizzle(member),
          { tenantId, email: oldEmail, reference: "DSR-3" },
          { apply: true },
        );
        // Only the requested address's contact (created by the inquiry) goes.
        expect(result).toMatchObject({ leads: 1, contacts: 1 });
      } finally {
        await member.end();
      }
      const [kept] = await db
        .select()
        .from(s.customerContacts)
        .where(eq(s.customerContacts.id, otherContactId));
      expect(kept?.normalizedEmail).toBe(newEmail);
      const [otherCustomer] = await db
        .select()
        .from(s.customers)
        .where(eq(s.customers.id, otherCustomerId));
      expect(otherCustomer.name).toBe("New Address Owner");
      expect(
        await db
          .select()
          .from(s.customerContacts)
          .where(
            and(
              eq(s.customerContacts.tenantId, tenantId),
              eq(s.customerContacts.normalizedEmail, oldEmail),
            ),
          ),
      ).toHaveLength(0);
    });

    it("blanks the working estimate of a redacted lead and refuses later saves", async () => {
      const lead = await mutateLead(db, ctx, {
        name: "Estimate Owner",
        email: "estimate.owner@example.test",
        division: "designer-pools",
        details: "Has an estimate",
      });
      const draft = emptyEstimateDraft();
      draft.design.title = "Private backyard for Estimate Owner";
      draft.inclusions = ["Call Estimate Owner at 555-0100"];
      const saved = await saveEstimate(db, ctx, {
        opportunityId: lead.id,
        content: draft,
      });
      const dry = await redactCrmPersonalData(db, {
        tenantId,
        leadId: lead.id,
        reference: "DSR-3",
      });
      expect(dry.estimates).toBe(1);
      expect(
        (
          await db
            .select()
            .from(proposalSchema.estimates)
            .where(eq(proposalSchema.estimates.opportunityId, lead.id))
        )[0].version,
      ).toBe(1);
      const applied = await redactCrmPersonalData(
        db,
        { tenantId, leadId: lead.id, reference: "DSR-3" },
        { apply: true },
      );
      expect(applied.estimates).toBe(1);
      const [row] = await db
        .select()
        .from(proposalSchema.estimates)
        .where(eq(proposalSchema.estimates.opportunityId, lead.id));
      expect(JSON.stringify(row.content)).not.toContain("Estimate Owner");
      expect(JSON.stringify(row.content)).not.toContain("555-0100");
      expect(row.content).toEqual(emptyEstimateDraft());
      expect(row.confirmationEvidence).toEqual({});
      expect(row.version).toBe(2);
      await expect(
        saveEstimate(db, ctx, {
          opportunityId: lead.id,
          version: row.version,
          content: draft,
        }),
      ).rejects.toMatchObject({ status: 409, message: /redacted/ });
      expect(saved.estimate!.version).toBe(1);
      // Re-running is idempotent: nothing left to blank.
      const again = await redactCrmPersonalData(
        db,
        { tenantId, leadId: lead.id, reference: "DSR-3" },
        { apply: true },
      );
      expect(again.estimates).toBe(0);
    });

    it("blanks an estimate saved after an earlier redaction when it is run again", async () => {
      const lead = await mutateLead(db, ctx, {
        name: "Late Estimate Owner",
        email: "late.estimate@example.test",
        division: "designer-pools",
        details: "Redacted before the estimate was saved",
      });
      await redactCrmPersonalData(
        db,
        { tenantId, leadId: lead.id, reference: "DSR-4" },
        { apply: true },
      );
      // A save that raced the first run committed after it (simulated directly).
      const late = emptyEstimateDraft();
      late.design.title = "Late free text";
      await db.insert(proposalSchema.estimates).values({
        id: randomUUID(),
        tenantId,
        opportunityId: lead.id,
        content: late as unknown as Record<string, unknown>,
        createdBy: managerId,
        updatedBy: managerId,
      });
      const again = await redactCrmPersonalData(
        db,
        { tenantId, leadId: lead.id, reference: "DSR-4" },
        { apply: true },
      );
      expect(again.estimates).toBe(1);
      const [row] = await db
        .select()
        .from(proposalSchema.estimates)
        .where(eq(proposalSchema.estimates.opportunityId, lead.id));
      expect(row.content).toEqual(emptyEstimateDraft());
    });

    it("stops with a message naming the grant when the operator cannot read or update estimates", async () => {
      const lead = await mutateLead(db, ctx, {
        name: "Grantless Owner",
        email: "grantless@example.test",
        division: "designer-pools",
        details: "Operator lacks the estimates grant",
      });
      const operator = await restrictedPool(true);
      const role = roles[roles.length - 1];
      try {
        await pool.query(`REVOKE SELECT, UPDATE ON estimates FROM "${role}"`);
        await expect(
          redactCrmPersonalData(
            drizzle(operator),
            { tenantId, leadId: lead.id, reference: "DSR-5" },
            { apply: true },
          ),
        ).rejects.toThrow(/GRANT SELECT, UPDATE ON estimates/);
        await expect(
          redactCrmPersonalData(drizzle(operator), {
            tenantId,
            leadId: lead.id,
            reference: "DSR-5",
          }),
        ).rejects.toThrow(/GRANT SELECT, UPDATE ON estimates/);
        // Nothing was redacted by the refused run.
        const [after] = await db
          .select()
          .from(s.leads)
          .where(eq(s.leads.id, lead.id));
        expect(after.redactedAt).toBeNull();
      } finally {
        await operator.end();
      }
    });

    it("keeps a customer that other business records depend on and reports it", async () => {
      const lead = await mutateLead(db, ctx, {
        name: "Project Owner",
        email: "owner@example.test",
        division: "designer-pools",
        details: "Has a project",
      });
      const customerId = randomUUID();
      await db
        .insert(s.customers)
        .values({ id: customerId, tenantId, name: "Project Owner" });
      await db.insert(s.customerContacts).values({
        id: randomUUID(),
        tenantId,
        customerId,
        normalizedEmail: "owner@example.test",
      });
      await db.insert(s.projects).values({
        id: randomUUID(),
        tenantId,
        customerId,
        name: "Delivered pool",
      });
      const result = await redactCrmPersonalData(
        db,
        { tenantId, leadId: lead.id, reference: "DSR-2" },
        { apply: true },
      );
      expect(result).toMatchObject({
        leads: 1,
        contacts: 1,
        customersRedacted: 0,
        customersRetained: [customerId],
      });
      const [customer] = await db
        .select()
        .from(s.customers)
        .where(eq(s.customers.id, customerId));
      expect(customer.name).toBe("Project Owner");
    });
  },
);
