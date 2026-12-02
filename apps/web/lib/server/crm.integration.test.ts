import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import { getDatabase, closeDatabase, type Database } from "./db";
import {
  submitInquiry,
  mutateLead,
  getCrmSnapshot,
  searchOpportunities,
  handleInquiry,
  handleCrm,
  getOpportunity,
  callerFingerprint,
  INQUIRY_BACKSTOP_PER_HOUR,
  INQUIRY_HARD_CEILING_PER_HOUR,
  INQUIRY_CALLER_LIMIT_PER_HOUR,
  INQUIRY_UNIDENTIFIED_LIMIT_PER_HOUR,
  UNIDENTIFIED_CALLER,
} from "./crm";
import type { Context } from "./operations";
import { registerErrorReporter } from "./observability";
import {
  CRM_ACTIVITIES_PER_LEAD,
  CRM_DETAIL_HISTORY_LIMIT,
  CRM_SNAPSHOT_LEAD_LIMIT,
  CRM_SOURCE_LIMIT,
  CRM_INQUIRIES_PER_LEAD,
} from "../crm";
describe.skipIf(!process.env.DATABASE_URL)(
  "CRM real PostgreSQL isolation and intake",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID(),
      rateTenant = crypto.randomUUID(),
      floodTenant = crypto.randomUUID(),
      userId = crypto.randomUUID(),
      memberId = crypto.randomUUID();
    let ctx: Context;
    let leadId: string;
    const input = (overrides: Record<string, unknown> = {}) => ({
      submissionId: crypto.randomUUID(),
      name: "CRM Test",
      email: "crm@example.test",
      phone: "123",
      division: "designer-pools",
      serviceInterest: "Pool",
      details: "A pool request",
      consent: false,
      landingPage: "/contact",
      attribution: { utm_source: "instagram" },
      ...overrides,
    });
    beforeAll(async () => {
      process.env.BETTER_AUTH_URL = "http://localhost:3100";
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "CRM test" },
        { id: otherTenant, name: "Other CRM" },
        { id: rateTenant, name: "Intake rate-limit test" },
        { id: floodTenant, name: "Intake backstop test" },
      ]);
      await db.insert(s.user).values({
        id: userId,
        name: "CRM Manager",
        email: `${userId}@example.test`,
      });
      await db
        .insert(s.memberships)
        .values({ tenantId, userId, role: "manager" });
      await db.insert(s.user).values({
        id: memberId,
        name: "CRM Member",
        email: `${memberId}@example.test`,
      });
      await db
        .insert(s.memberships)
        .values({ tenantId, userId: memberId, role: "member" });
      ctx = { tenantId, userId, role: "manager" };
    });
    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          s.leadActivities,
          s.inquiries,
          s.leads,
          s.properties,
          s.customerContacts,
          s.customers,
          s.memberships,
        ])
          await tx
            .delete(table)
            .where(
              inArray(table.tenantId, [
                tenantId,
                otherTenant,
                rateTenant,
                floodTenant,
              ]),
            );
      });
      await db.delete(s.user).where(eq(s.user.id, userId));
      await db.delete(s.user).where(eq(s.user.id, memberId));
      await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      await db.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
      await db
        .delete(s.tenants)
        .where(inArray(s.tenants.id, [rateTenant, floodTenant]));
      await closeDatabase();
    });
    it("handles concurrent retries once, preserves separate attribution, creates no project", async () => {
      const submission = input();
      const results = await Promise.all([
        submitInquiry(db, tenantId, submission),
        submitInquiry(db, tenantId, submission),
      ]);
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      await expect(
        submitInquiry(db, tenantId, { ...submission, name: "Changed" }),
      ).rejects.toMatchObject({ status: 409 });
      await submitInquiry(
        db,
        tenantId,
        input({ attribution: { utm_source: "facebook" } }),
      );
      const snap = (await getCrmSnapshot(db, ctx))!;
      expect(snap.leads).toHaveLength(1);
      expect(snap.inquiries).toHaveLength(2);
      expect(
        snap.inquiries
          .map(
            (i) => (i.payload.attribution as { utm_source: string }).utm_source,
          )
          .sort(),
      ).toEqual(["facebook", "instagram"]);
      expect(snap.inquiries[0].payload.consent).toBe(false);
      expect(
        await db
          .select()
          .from(s.projects)
          .where(eq(s.projects.tenantId, tenantId)),
      ).toHaveLength(0);
      leadId = snap.leads[0].id;
    });
    it("separates different contact identity, service or requested work", async () => {
      await submitInquiry(db, tenantId, input({ name: "Different person" }));
      await submitInquiry(db, tenantId, input({ serviceInterest: "Spa" }));
      const snap = (await getCrmSnapshot(db, ctx))!;
      expect(snap.leads).toHaveLength(3);
      expect(
        snap.leads.find((l) => l.name === "Different person")?.customerId,
      ).toBeNull();
    });
    it("denies members and cross tenant access and rejects forged references", async () => {
      expect(await getCrmSnapshot(db, { ...ctx, role: "member" })).toBeNull();
      await expect(
        mutateLead(db, { ...ctx, role: "member" }, {}, leadId),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        mutateLead(db, { ...ctx, role: "member" }, { note: "x" }, leadId),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        mutateLead(
          db,
          { ...ctx, tenantId: otherTenant },
          { note: "x" },
          leadId,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        mutateLead(
          db,
          { ...ctx, tenantId: otherTenant },
          { version: 1 },
          leadId,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        mutateLead(db, ctx, { version: 1, ownerId: memberId }, leadId),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutateLead(db, ctx, { version: 1, ownerId: "missing" }, leadId),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutateLead(db, ctx, { version: 1 }, "invalid"),
      ).rejects.toMatchObject({ status: 404 });
    });
    it("updates optimistically and preserves immutable note evidence", async () => {
      const result = await mutateLead(
        db,
        ctx,
        { version: 1, stage: "contacted", note: "Called the customer" },
        leadId,
      );
      expect(result.version).toBe(2);
      await expect(
        mutateLead(db, ctx, { version: 1, stage: "won" }, leadId),
      ).rejects.toMatchObject({ status: 409 });
      const snap = (await getCrmSnapshot(db, ctx))!;
      const event = snap.activities.find(
        (a) => a.summary === "Called the customer",
      )!;
      expect(event.before?.stage).toBe("new");
      expect(event.after?.stage).toBe("contacted");
      expect(snap.leads.find((l) => l.id === leadId)?.stage).toBe("contacted");
    });
    it("adds notes outside the optimistic lock without changing the version", async () => {
      const { id } = await mutateLead(db, ctx, {
        name: "Note Lock",
        email: "note-lock@example.test",
        division: "designer-pools",
        details: "Notes beside a save",
      });
      expect(
        (await mutateLead(db, ctx, { version: 1, stage: "contacted" }, id))
          .version,
      ).toBe(2);
      // A note built from a page that has not refreshed yet still lands.
      expect(
        await mutateLead(db, ctx, { version: 1, note: "Stale page note" }, id),
      ).toEqual({ id, version: 2 });
      expect(
        await mutateLead(db, ctx, { note: "Versionless note" }, id),
      ).toEqual({ id, version: 2 });
      const afterNotes = await getOpportunity(db, ctx, id);
      expect(afterNotes.lead.version).toBe(2);
      expect(afterNotes.lead.stage).toBe("contacted");
      for (const summary of ["Stale page note", "Versionless note"]) {
        const event = afterNotes.activities.find((a) => a.summary === summary)!;
        expect(event.eventType).toBe("lead.note_added");
        expect(event.actorId).toBe(userId);
        expect(event.before?.version).toBe(2);
        expect(event.after?.version).toBe(2);
        expect(event.after?.stage).toBe("contacted");
      }
      // Field edits stay optimistically locked, alone or with a note.
      expect(
        (await mutateLead(db, ctx, { version: 2, stage: "qualified" }, id))
          .version,
      ).toBe(3);
      await expect(
        mutateLead(db, ctx, { version: 2, stage: "consultation" }, id),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        mutateLead(
          db,
          ctx,
          { version: 2, stage: "consultation", note: "Stale with a field" },
          id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        mutateLead(db, ctx, { stage: "consultation", note: "No version" }, id),
      ).rejects.toMatchObject({ status: 400 });
      const final = await getOpportunity(db, ctx, id);
      expect(final.lead.version).toBe(3);
      expect(final.lead.stage).toBe("qualified");
      expect(
        final.activities.some((a) => a.summary === "Stale with a field"),
      ).toBe(false);
    });
    it("rejects modification or removal of inquiry and audit evidence in PostgreSQL", async () => {
      await expect(
        db
          .update(s.inquiries)
          .set({ payloadHash: "changed" })
          .where(eq(s.inquiries.tenantId, tenantId)),
      ).rejects.toThrow();
      await expect(
        db
          .delete(s.leadActivities)
          .where(eq(s.leadActivities.tenantId, tenantId)),
      ).rejects.toThrow();
      await expect(db.execute(sql`truncate inquiries`)).rejects.toThrow();
    });
    it("creates fresh demand after a terminal lead", async () => {
      await mutateLead(db, ctx, { version: 2, stage: "lost" }, leadId);
      await submitInquiry(db, tenantId, input());
      // The lost lead leaves the open-pipeline snapshot; search sees both.
      const matches = (
        await searchOpportunities(
          db,
          ctx,
          new URLSearchParams({ q: "CRM Test", limit: "100" }),
        )
      ).leads.filter(
        (l) => l.name === "CRM Test" && l.serviceInterest === "Pool",
      );
      expect(matches.map((l) => l.stage).sort()).toEqual(["lost", "new"]);
      const snap = (await getCrmSnapshot(db, ctx))!;
      expect(
        snap.leads.filter(
          (l) => l.name === "CRM Test" && l.serviceInterest === "Pool",
        ),
      ).toHaveLength(1);
    });
    it("keeps fresh demand active when staff closes the matching lead concurrently", async () => {
      const details = "Concurrent closure request";
      await submitInquiry(db, tenantId, input({ details }));
      const original = (await getCrmSnapshot(db, ctx))!.leads.find(
        (lead) => lead.details === details,
      )!;
      let markLocked!: (pid: number) => void;
      const locked = new Promise<number>((resolve) => {
        markLocked = resolve;
      });
      let releaseStaff!: () => void;
      const release = new Promise<void>((resolve) => {
        releaseStaff = resolve;
      });
      const staff = db.transaction(async (tx) => {
        const pid = (await tx.execute(sql`select pg_backend_pid() as pid`))
          .rows[0].pid as number;
        await tx
          .update(s.leads)
          .set({ stage: "won" })
          .where(eq(s.leads.id, original.id));
        markLocked(pid);
        await release;
      });
      const staffPid = await locked;
      const intake = submitInquiry(db, tenantId, input({ details }));
      try {
        // Confirm intake reached the held row before committing the staff
        // transaction. This fails the old implementation at the final assertions,
        // where its stale stage decision attaches the submission to a won lead.
        let waiting = false;
        for (let attempt = 0; attempt < 200 && !waiting; attempt++) {
          const result = await db.execute(
            sql`select exists(select 1 from pg_stat_activity where ${staffPid} = any(pg_blocking_pids(pid))) as waiting`,
          );
          waiting = result.rows[0].waiting === true;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(waiting).toBe(true);
      } finally {
        releaseStaff();
        await staff;
        await intake;
      }
      const snapshot = (await getCrmSnapshot(db, ctx))!;
      // The won lead is closed, so only search returns both.
      const matching = (
        await searchOpportunities(
          db,
          ctx,
          new URLSearchParams({ q: details, limit: "100" }),
        )
      ).leads.filter((lead) => lead.details === details);
      expect(matching).toHaveLength(2);
      expect(matching.find((lead) => lead.id === original.id)?.stage).toBe(
        "won",
      );
      const active = matching.find((lead) => lead.id !== original.id)!;
      expect(active.stage).toBe("new");
      expect(
        snapshot.inquiries.filter((inquiry) => inquiry.leadId === active.id),
      ).toHaveLength(1);
    });
    it("timestamps a waiting repeat inquiry after the staff action it follows", async () => {
      const details = "Concurrent active follow-up request";
      await submitInquiry(db, tenantId, input({ details }));
      const original = (await getCrmSnapshot(db, ctx))!.leads.find(
        (lead) => lead.details === details,
      )!;
      let markLocked!: (pid: number) => void;
      const locked = new Promise<number>((resolve) => {
        markLocked = resolve;
      });
      let releaseStaff!: () => void;
      const release = new Promise<void>((resolve) => {
        releaseStaff = resolve;
      });
      const staff = db.transaction(async (tx) => {
        const pid = (await tx.execute(sql`select pg_backend_pid() as pid`))
          .rows[0].pid as number;
        await tx
          .update(s.leads)
          .set({ stage: "contacted", version: 2 })
          .where(eq(s.leads.id, original.id));
        markLocked(pid);
        await release;
        await tx.insert(s.leadActivities).values({
          id: crypto.randomUUID(),
          tenantId,
          leadId: original.id,
          actorId: userId,
          eventType: "lead.updated",
          summary: "Staff reviewed while repeat inquiry waited",
        });
      });
      const staffPid = await locked;
      const repeat = input({ details });
      const intake = submitInquiry(db, tenantId, repeat);
      try {
        let waiting = false;
        for (let attempt = 0; attempt < 200 && !waiting; attempt++) {
          const result = await db.execute(
            sql`select exists(select 1 from pg_stat_activity where ${staffPid} = any(pg_blocking_pids(pid))) as waiting`,
          );
          waiting = result.rows[0].waiting === true;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(waiting).toBe(true);
      } finally {
        releaseStaff();
        await staff;
        await intake;
      }
      const snapshot = (await getCrmSnapshot(db, ctx))!;
      const latestStaff = snapshot.activities.find(
        (activity) =>
          activity.summary === "Staff reviewed while repeat inquiry waited",
      )!;
      const received = snapshot.inquiries.find(
        (inquiry) => inquiry.id === repeat.submissionId,
      )!;
      expect(new Date(received.createdAt).getTime()).toBeGreaterThan(
        new Date(latestStaff.createdAt).getTime(),
      );
      expect(
        snapshot.leads.find((lead) => lead.id === original.id)?.version,
      ).toBe(2);
      expect(received.leadId).toBe(original.id);
    });
    it("retains long attribution without blocking edits and omits private fingerprints", async () => {
      await submitInquiry(
        db,
        tenantId,
        input({
          details: "Long source",
          attribution: { utm_source: "x".repeat(500) },
        }),
      );
      const snap = (await getCrmSnapshot(db, ctx))!;
      const lead = snap.leads.find((l) => l.details === "Long source")!;
      expect(lead.source).toHaveLength(300);
      expect(
        snap.inquiries.every(
          (i) => !("fingerprint" in i) && !("payloadHash" in i),
        ),
      ).toBe(true);
      await expect(
        mutateLead(
          db,
          ctx,
          {
            version: 1,
            stage: "contacted",
            note: "Reviewed long attribution",
          },
          lead.id,
        ),
      ).resolves.toMatchObject({ version: 2 });
    });
    it("recomputes the intake match key when staff edit contact details", async () => {
      const original = input({ details: `Edit match ${crypto.randomUUID()}` });
      await submitInquiry(db, tenantId, original);
      const leadOf = async (details: string) =>
        (
          await db
            .select()
            .from(s.leads)
            .where(
              and(eq(s.leads.tenantId, tenantId), eq(s.leads.details, details)),
            )
        )[0];
      const lead = await leadOf(original.details);
      const edited = `${original.details} (corrected)`;
      await mutateLead(
        db,
        ctx,
        {
          version: lead.version,
          email: "corrected@example.test",
          details: edited,
        },
        lead.id,
      );
      // A later inquiry with the OLD details no longer attaches to the edited lead...
      await submitInquiry(db, tenantId, {
        ...original,
        submissionId: crypto.randomUUID(),
      });
      const fresh = await leadOf(original.details);
      expect(fresh.id).not.toBe(lead.id);
      // ...while one with the edited details does.
      await submitInquiry(
        db,
        tenantId,
        input({ email: "corrected@example.test", details: edited }),
      );
      const linked = await db
        .select()
        .from(s.inquiries)
        .where(
          and(
            eq(s.inquiries.tenantId, tenantId),
            eq(s.inquiries.leadId, lead.id),
          ),
        );
      expect(linked).toHaveLength(2);
      // Editing the fresh lead into the same details as the open edited lead is a
      // clear conflict, not a 503, and changes nothing.
      await expect(
        mutateLead(
          db,
          ctx,
          {
            version: fresh.version,
            email: "corrected@example.test",
            details: edited,
          },
          fresh.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect((await leadOf(original.details)).version).toBe(fresh.version);
      // Manually created leads never take part in intake matching.
      const manual = await mutateLead(db, ctx, {
        name: "Manual",
        email: "manual@example.test",
        division: "designer-pools",
        details: "Manual lead",
      });
      await mutateLead(
        db,
        ctx,
        { version: 1, details: "Manual lead 2" },
        manual.id,
      );
      const [row] = await db
        .select()
        .from(s.leads)
        .where(eq(s.leads.id, manual.id));
      expect(row.duplicateKey).toBeNull();
    });
    it("bounds per-lead history in the snapshot and serves one opportunity directly", async () => {
      const lead = (
        await mutateLead(db, ctx, {
          name: "History",
          email: "history@example.test",
          division: "designer-pools",
          details: "Many notes",
        })
      ).id;
      const total = CRM_DETAIL_HISTORY_LIMIT + 5;
      await db.insert(s.leadActivities).values(
        Array.from({ length: total }, (_, i) => ({
          id: crypto.randomUUID(),
          tenantId,
          leadId: lead,
          eventType: "lead.note_added",
          summary: `Note ${i}`,
          createdAt: new Date(Date.now() + i * 1000),
        })),
      );
      await db.insert(s.inquiries).values(
        Array.from({ length: CRM_INQUIRIES_PER_LEAD + 3 }, (_, i) => ({
          id: crypto.randomUUID(),
          tenantId,
          leadId: lead,
          payload: { n: i },
          payloadHash: `history-${i}`,
          fingerprint: "history",
          createdAt: new Date(Date.now() + i * 1000),
        })),
      );
      const snap = (await getCrmSnapshot(db, ctx))!;
      const mine = snap.activities.filter((a) => a.leadId === lead);
      expect(mine).toHaveLength(CRM_ACTIVITIES_PER_LEAD);
      // The newest entries are kept, newest first.
      expect(mine[0].summary).toBe(`Note ${total - 1}`);
      expect(snap.inquiries.filter((i) => i.leadId === lead)).toHaveLength(
        CRM_INQUIRIES_PER_LEAD,
      );
      // Other leads' history is still present.
      expect(snap.activities.some((a) => a.leadId !== lead)).toBe(true);
      for (let i = 1; i < snap.activities.length; i++)
        expect(
          snap.activities[i - 1].createdAt >= snap.activities[i].createdAt,
        ).toBe(true);

      const detail = await getOpportunity(db, ctx, lead);
      expect(detail.lead.id).toBe(lead);
      expect(detail.activities).toHaveLength(CRM_DETAIL_HISTORY_LIMIT);
      expect(detail.activities.every((a) => a.leadId === lead)).toBe(true);
      expect(detail.inquiries).toHaveLength(CRM_INQUIRIES_PER_LEAD + 3);
      expect(detail.inquiries[0]).not.toHaveProperty("fingerprint");
      expect(detail.inquiries[0]).not.toHaveProperty("payloadHash");
      await expect(
        getOpportunity(db, { ...ctx, tenantId: otherTenant }, lead),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        getOpportunity(db, { ...ctx, role: "member" }, lead),
      ).rejects.toMatchObject({ status: 403 });
    });
    it("names the customer and site a history entry mentions, within the tenant only", async () => {
      const customerId = crypto.randomUUID();
      const foreignCustomer = crypto.randomUUID();
      const propertyId = crypto.randomUUID();
      await db.insert(s.customers).values([
        { id: customerId, tenantId, name: "Rivera Family" },
        { id: foreignCustomer, tenantId: otherTenant, name: "Other Tenant Co" },
      ]);
      await db.insert(s.properties).values({
        id: propertyId,
        tenantId,
        customerId,
        label: "Home",
        street: "1 Fictional Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
        normalizedKey: "1 fictional way|79401|names",
      });
      const created = await mutateLead(db, ctx, {
        name: "Names",
        email: "names@example.test",
        division: "designer-pools",
        details: "Customer and site names",
      });
      const lead = await getOpportunity(db, ctx, created.id);
      await mutateLead(
        db,
        ctx,
        {
          version: lead.lead.version,
          customerId,
          propertyId,
          nextFollowUp: "2026-12-20",
        },
        created.id,
      );
      // A history entry that mentions another tenant's customer id must not resolve it.
      await db.insert(s.leadActivities).values({
        id: crypto.randomUUID(),
        tenantId,
        leadId: created.id,
        eventType: "lead.updated",
        summary: "Mentions a foreign id",
        before: null,
        after: { customerId: foreignCustomer },
      });
      // A malformed id in a record must not break the page (it would fail a uuid cast).
      await db.insert(s.leadActivities).values({
        id: crypto.randomUUID(),
        tenantId,
        leadId: created.id,
        eventType: "lead.updated",
        summary: "Mentions a malformed id",
        before: null,
        after: { customerId: "not-a-uuid", propertyId: 5 },
      });
      const detail = await getOpportunity(db, ctx, created.id);
      // The immutable records keep their ids; the references let a page show names.
      expect(
        detail.activities.some(
          (a) =>
            (a.after as Record<string, unknown> | null)?.customerId ===
            customerId,
        ),
      ).toBe(true);
      expect(detail.references.customers).toEqual([
        { id: customerId, name: "Rivera Family" },
      ]);
      expect(detail.references.properties).toEqual([
        { id: propertyId, name: "Home · 1 Fictional Way" },
      ]);
      // A customer of another tenant is never resolved, even when an id is mentioned.
      expect(JSON.stringify(detail.references)).not.toContain("Other Tenant");
      expect(
        (await getOpportunity(db, ctx, created.id)).references.customers.map(
          (c) => c.id,
        ),
      ).not.toContain(foreignCustomer);
    });
    it("keeps closed leads out of the snapshot and pages every lead through search", async () => {
      const token = `Paging${crypto.randomUUID().slice(0, 8)}`;
      const ids: string[] = [];
      for (const [i, stage] of [
        "new",
        "won",
        "contacted",
        "lost",
        "proposal",
      ].entries()) {
        const id = crypto.randomUUID();
        ids.push(id);
        await db.insert(s.leads).values({
          id,
          tenantId,
          name: `${token} lead ${i}`,
          email: `${token.toLowerCase()}-${i}@example.test`,
          division: "designer-pools",
          details: `${token} details ${i}`,
          source: stage === "won" ? `${token}-referral` : "manual",
          stage,
          createdAt: new Date(Date.now() + 60_000 + i * 1000),
        });
      }
      // Won and lost leads are not in the open-pipeline snapshot.
      const snap = (await getCrmSnapshot(db, ctx))!;
      const inSnapshot = snap.leads
        .filter((l) => l.name.startsWith(token))
        .map((l) => l.stage)
        .sort();
      expect(inSnapshot).toEqual(["contacted", "new", "proposal"]);
      expect(snap.truncated).toBe(false);
      // A source used only by a closed lead is still offered for filtering.
      expect(snap.sources).toContain(`${token}-referral`);
      // Search pages through every lead, newest first, without duplicates.
      const search = (params: Record<string, string>) =>
        searchOpportunities(db, ctx, new URLSearchParams(params));
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof search>> = await search({
          q: token,
          limit: "2",
          ...(cursor ? { cursor } : {}),
        });
        expect(page.leads.length).toBeLessThanOrEqual(2);
        seen.push(...page.leads.map((l) => l.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual([...ids].reverse());
      // View and field filters are applied on the server.
      const names = async (params: Record<string, string>) =>
        (await search({ q: token, ...params })).leads
          .map((l) => l.stage)
          .sort();
      expect(await names({ view: "closed" })).toEqual(["lost", "won"]);
      expect(await names({ view: "active" })).toEqual([
        "contacted",
        "new",
        "proposal",
      ]);
      expect(await names({ view: "new" })).toEqual(["new"]);
      expect(await names({ stage: "won" })).toEqual(["won"]);
      expect(await names({ owner: "unassigned" })).toHaveLength(5);
      // owner_id is text (user ids are not necessarily UUIDs), so any owner value
      // is a plain comparison: an unknown one matches nothing, it never errors.
      expect(await names({ owner: "not-a-uuid" })).toEqual([]);
      // LIKE wildcards in the query are literal.
      expect(await names({ q: `${token}%` })).toEqual([]);
      expect(await names({ q: `${token}_` })).toEqual([]);
      // Bad input is refused, and members cannot search.
      await expect(search({ cursor: "not-a-cursor" })).rejects.toMatchObject({
        status: 400,
      });
      // A well-formed cursor whose id is not a real UUID is refused before the
      // query, not passed to PostgreSQL (which would fail with a 500).
      const forged = Buffer.from(
        JSON.stringify([new Date().toISOString(), "-".repeat(36)]),
      ).toString("base64url");
      await expect(search({ cursor: forged })).rejects.toMatchObject({
        status: 400,
      });
      // An impossible calendar date is refused too, not normalized and then
      // rejected by PostgreSQL's timestamptz cast.
      const impossible = Buffer.from(
        JSON.stringify(["2026-02-31T10:00:00.000000Z", crypto.randomUUID()]),
      ).toString("base64url");
      await expect(search({ cursor: impossible })).rejects.toMatchObject({
        status: 400,
      });
      // So is a year PostgreSQL cannot represent (year 0000).
      const yearZero = Buffer.from(
        JSON.stringify(["0000-01-01T00:00:00.000000Z", crypto.randomUUID()]),
      ).toString("base64url");
      await expect(search({ cursor: yearZero })).rejects.toMatchObject({
        status: 400,
      });
      expect(await names({ source: `${token}-referral` })).toEqual(["won"]);
      await expect(search({ view: "everything" })).rejects.toMatchObject({
        status: 400,
      });
      await expect(search({ limit: "1000" })).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        searchOpportunities(
          db,
          { ...ctx, role: "member" },
          new URLSearchParams(),
        ),
      ).rejects.toMatchObject({ status: 403 });
      // A closed lead still opens directly.
      expect((await getOpportunity(db, ctx, ids[1])).lead.stage).toBe("won");
    });
    it("refuses a NUL character in q, source or owner with 400 instead of reaching PostgreSQL", async () => {
      const search = (params: Record<string, string>) =>
        searchOpportunities(db, ctx, new URLSearchParams(params));
      for (const name of ["q", "source", "owner"])
        for (const value of ["x\0", "\0x", "a\0b", "\0"])
          await expect(
            search({ [name]: value }),
            `${name}=${JSON.stringify(value)}`,
          ).rejects.toMatchObject({
            status: 400,
            message: "Invalid opportunity search",
          });
      // Ordinary text, including other control characters, still searches.
      await expect(search({ q: "no such lead \t" })).resolves.toMatchObject({
        leads: [],
      });
      await expect(search({ source: "nowhere" })).resolves.toMatchObject({
        leads: [],
      });
    });
    it("pages leads created within the same millisecond without skipping any", async () => {
      const token = `Micro${crypto.randomUUID().slice(0, 8)}`;
      const ids = [
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
      ];
      // Three leads 100 microseconds apart inside one millisecond: a cursor that
      // kept only milliseconds would skip the ones after the first page.
      for (const [i, id] of ids.entries())
        await db.execute(sql`
          insert into leads (id, tenant_id, name, email, division, details, source, created_at)
          values (${id}, ${tenantId}, ${`${token} ${i}`}, ${`micro-${i}@example.test`},
            'designer-pools', ${token}, 'manual',
            ${`2026-11-20 10:00:00.1231${i}0+00`}::timestamptz)`);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof searchOpportunities>> =
          await searchOpportunities(
            db,
            ctx,
            new URLSearchParams({
              q: token,
              limit: "1",
              ...(cursor ? { cursor } : {}),
            }),
          );
        seen.push(...page.leads.map((l) => l.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual([...ids].reverse());
    });
    it("caps the open-pipeline snapshot and reports that it was truncated", async () => {
      const bulkTenant = crypto.randomUUID();
      await db.insert(s.tenants).values({ id: bulkTenant, name: "Bulk CRM" });
      try {
        const now = Date.now();
        await db.insert(s.leads).values(
          Array.from({ length: CRM_SNAPSHOT_LEAD_LIMIT + 1 }, (_, i) => ({
            id: crypto.randomUUID(),
            tenantId: bulkTenant,
            name: `Bulk ${i}`,
            email: `bulk-${i}@example.test`,
            division: "designer-pools",
            details: "Bulk",
            source: `bulk-source-${String(i).padStart(3, "0")}`,
            createdAt: new Date(now + i * 1000),
            updatedAt: new Date(now + i * 1000),
            // The oldest, least recently active lead has a follow-up due.
            nextFollowUp: i === 0 ? "2026-01-01" : null,
          })),
        );
        const snap = (await getCrmSnapshot(db, {
          ...ctx,
          tenantId: bulkTenant,
        }))!;
        expect(snap.truncated).toBe(true);
        expect(snap.leads).toHaveLength(CRM_SNAPSHOT_LEAD_LIMIT);
        // Urgency decides what is kept: the oldest lead has a due follow-up, so it
        // comes first (Today's priorities need it); then the most recently active.
        // The least recently active lead without an urgent action is omitted.
        expect(snap.leads[0].name).toBe("Bulk 0");
        expect(snap.leads[1].name).toBe(`Bulk ${CRM_SNAPSHOT_LEAD_LIMIT}`);
        expect(snap.leads.some((l) => l.name === "Bulk 1")).toBe(false);
        // Pipeline totals stay exact even though the list is capped.
        expect(snap.counts).toEqual({
          open: CRM_SNAPSHOT_LEAD_LIMIT + 1,
          new: CRM_SNAPSHOT_LEAD_LIMIT + 1,
        });
        // The source list is capped too, and says so.
        expect(snap.sources).toHaveLength(CRM_SOURCE_LIMIT);
        expect(snap.sourcesTruncated).toBe(true);
      } finally {
        await db.delete(s.leads).where(eq(s.leads.tenantId, bulkTenant));
        await db.delete(s.tenants).where(eq(s.tenants.id, bulkTenant));
      }
    });
    it("bounds anonymous submissions persistently while allowing idempotent retries", async () => {
      const caller = "rate-test";
      for (let i = 0; i < 10; i++)
        await submitInquiry(
          db,
          tenantId,
          input({ details: `Rate request ${i}` }),
          caller,
        );
      await expect(
        submitInquiry(
          db,
          tenantId,
          input({ details: "Rate request final" }),
          caller,
        ),
      ).rejects.toMatchObject({ status: 429 });
    });
    it("fails closed without public tenant config, authentication, or valid origin", async () => {
      const restore = {
        tenant: process.env.APEX_INQUIRY_TENANT_ID,
        secret: process.env.TURNSTILE_SECRET_KEY,
      };
      delete process.env.APEX_INQUIRY_TENANT_ID;
      process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
      try {
        await assertFailsClosed();
      } finally {
        for (const [name, value] of [
          ["APEX_INQUIRY_TENANT_ID", restore.tenant],
          ["TURNSTILE_SECRET_KEY", restore.secret],
        ] as const) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      }
    });
    async function assertFailsClosed() {
      const post = (headers: Record<string, string>) =>
        new Request("http://localhost:3100/api/inquiries", {
          method: "POST",
          headers,
          body: JSON.stringify(input()),
        });
      expect(
        (
          await handleInquiry(
            post({
              origin: "http://localhost:3100",
              "content-type": "application/json",
            }),
          )
        ).status,
      ).toBe(503);
      expect(
        (
          await handleInquiry(
            post({
              origin: "https://evil.test",
              "content-type": "application/json",
            }),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await handleCrm(
            new Request("http://localhost:3100/api/opportunities"),
          )
        ).status,
      ).toBe(401);
    }
    describe("public intake: Turnstile and rate limits", () => {
      const savedEnv = {
        tenant: process.env.APEX_INQUIRY_TENANT_ID,
        secret: process.env.TURNSTILE_SECRET_KEY,
        url: process.env.BETTER_AUTH_URL,
        authSecret: process.env.BETTER_AUTH_SECRET,
      };
      const verifier = vi.fn();
      // The test secret is not a Cloudflare dummy secret, so the hostname
      // (BETTER_AUTH_URL's) is enforced and must be reported by the verifier.
      const verdict = (
        success: boolean,
        codes: string[] = [],
        hostname = "localhost",
      ) => Response.json({ success, hostname, "error-codes": codes });
      beforeAll(() => {
        process.env.APEX_INQUIRY_TENANT_ID = rateTenant;
        process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
        process.env.BETTER_AUTH_URL = "http://localhost:3100";
        // Caller fingerprints fail closed without a server secret. Use a
        // test-only one: scripts/ci.sh withholds the real secret from this stage.
        process.env.BETTER_AUTH_SECRET = "test-only-fingerprint-secret-".padEnd(
          48,
          "x",
        );
      });
      afterAll(() => {
        for (const [name, value] of [
          ["APEX_INQUIRY_TENANT_ID", savedEnv.tenant],
          ["TURNSTILE_SECRET_KEY", savedEnv.secret],
          ["BETTER_AUTH_URL", savedEnv.url],
          ["BETTER_AUTH_SECRET", savedEnv.authSecret],
        ] as const) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      });
      afterEach(() => {
        vi.unstubAllGlobals();
        verifier.mockReset();
      });
      function stubVerifier(
        impl: (body: Record<string, unknown>) => Response | Promise<Response>,
      ) {
        verifier.mockImplementation(async (_url: string, init: RequestInit) =>
          impl(JSON.parse(String(init.body))),
        );
        vi.stubGlobal("fetch", verifier);
      }
      const post = (
        body: Record<string, unknown>,
        { ip }: { ip?: string } = {},
      ) =>
        handleInquiry(
          new Request("http://localhost:3100/api/inquiries", {
            method: "POST",
            headers: {
              origin: "http://localhost:3100",
              "content-type": "application/json",
              ...(ip ? { "cf-connecting-ip": ip } : {}),
            },
            body: JSON.stringify(body),
          }),
        );
      const rowsFor = (submissionId: string) =>
        db
          .select()
          .from(s.inquiries)
          .where(
            and(
              eq(s.inquiries.tenantId, rateTenant),
              eq(s.inquiries.id, submissionId),
            ),
          );
      // Distinct details give each submission its own lead and payload.
      const unique = (label: string) =>
        input({ details: `${label} ${crypto.randomUUID()}` });
      const fingerprintOf = (ip: string) => callerFingerprint(ip);
      const anchorLead = async () =>
        (
          await db
            .select()
            .from(s.leads)
            .where(eq(s.leads.tenantId, rateTenant))
            .limit(1)
        )[0];
      const identifiedThisHour = async () =>
        (
          (
            await db.execute(
              sql`select count(*)::int as identified from inquiries where tenant_id = ${rateTenant} and fingerprint <> ${UNIDENTIFIED_CALLER} and created_at > now() - interval '1 hour'`,
            )
          ).rows[0] as { identified: number }
        ).identified;

      it("requires a Turnstile secret and verifies the token before any database work", async () => {
        delete process.env.TURNSTILE_SECRET_KEY;
        stubVerifier(() => verdict(true));
        const submission = unique("no secret");
        try {
          const response = await post(
            { ...submission, turnstileToken: "t" },
            { ip: "198.51.100.1" },
          );
          expect(response.status).toBe(503);
          expect((await response.json()).error).toBe(
            "Inquiry intake is not configured. Please call APEX.",
          );
        } finally {
          process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
        }
        expect(verifier).not.toHaveBeenCalled();
        expect(await rowsFor(submission.submissionId)).toHaveLength(0);
      });
      it("answers a NUL character in an inquiry field with 400, no report and nothing stored", async () => {
        stubVerifier(() => verdict(true));
        const reporter = vi.fn();
        registerErrorReporter(reporter);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          for (const [field, value] of [
            ["name", "before\0after"],
            ["details", "before\0after"],
            ["name", "lone \ud800 surrogate"],
            ["details", "lone \udc00 surrogate"],
          ] as const) {
            const submission = input({
              details: `nul ${crypto.randomUUID()}`,
              [field]: value,
            });
            const response = await post(
              { ...submission, turnstileToken: "t" },
              { ip: "198.51.100.9" },
            );
            expect(response.status, field).toBe(400);
            expect(await rowsFor(submission.submissionId)).toHaveLength(0);
          }
          expect(reporter).not.toHaveBeenCalled();
          expect(logged).not.toHaveBeenCalled();
        } finally {
          registerErrorReporter(undefined);
          logged.mockRestore();
        }
      });
      it("rejects a missing or refused token with a generic 403 and stores nothing", async () => {
        stubVerifier(() => verdict(false, ["invalid-input-response"]));
        const missing = unique("missing token");
        const noToken = await post(missing, { ip: "198.51.100.2" });
        expect(noToken.status).toBe(403);
        expect(verifier).not.toHaveBeenCalled();
        const refused = unique("refused token");
        const bad = await post(
          { ...refused, turnstileToken: "bad" },
          { ip: "198.51.100.2" },
        );
        expect(bad.status).toBe(403);
        expect((await bad.json()).error).toBe(
          "Verification failed. Please refresh the check and try again.",
        );
        expect(verifier).toHaveBeenCalledTimes(1);
        for (const submission of [missing, refused])
          expect(await rowsFor(submission.submissionId)).toHaveLength(0);
      });
      it("fails closed with 503 when the verifier or its secret is unavailable", async () => {
        const submission = unique("verifier down");
        verifier.mockRejectedValue(new TypeError("network down"));
        vi.stubGlobal("fetch", verifier);
        expect(
          (
            await post(
              { ...submission, turnstileToken: "t" },
              { ip: "198.51.100.3" },
            )
          ).status,
        ).toBe(503);
        verifier.mockReset();
        stubVerifier(() => verdict(false, ["invalid-input-secret"]));
        expect(
          (
            await post(
              { ...submission, turnstileToken: "t" },
              { ip: "198.51.100.3" },
            )
          ).status,
        ).toBe(503);
        expect(await rowsFor(submission.submissionId)).toHaveLength(0);
      });
      it("does not run the verifier for an invalid payload", async () => {
        stubVerifier(() => verdict(true));
        const response = await post(
          { ...unique("extra"), turnstileToken: "t", unexpected: "field" },
          { ip: "198.51.100.4" },
        );
        expect(response.status).toBe(400);
        expect(verifier).not.toHaveBeenCalled();
      });
      it("persists a verified inquiry without the token, and keeps payload hash and replays independent of it", async () => {
        const seen: Record<string, unknown>[] = [];
        stubVerifier((body) => (seen.push(body), verdict(true)));
        const submission = unique("verified");
        const ip = "198.51.100.5";
        const first = await post(
          { ...submission, turnstileToken: "token-one" },
          { ip },
        );
        expect(first.status).toBe(201);
        expect(seen[0]).toMatchObject({
          secret: "test-turnstile-secret",
          response: "token-one",
          remoteip: ip,
          idempotency_key: submission.submissionId,
        });
        const [row] = await rowsFor(submission.submissionId);
        expect(JSON.stringify(row.payload)).not.toContain("turnstile");
        expect(row.fingerprint).toBe(await fingerprintOf(ip));
        // Same submission and details with a different token: same payload hash, so a replay.
        const replay = await post(
          { ...submission, turnstileToken: "token-two" },
          { ip },
        );
        expect(replay.status).toBe(200);
        const rows = await rowsFor(submission.submissionId);
        expect(rows).toHaveLength(1);
        expect(rows[0].payloadHash).toBe(row.payloadHash);
        // Same id with different details is still a conflict.
        const changed = await post(
          { ...submission, name: "Someone else", turnstileToken: "token-one" },
          { ip },
        );
        expect(changed.status).toBe(409);
      });
      it("omits remoteip when no client IP header is present", async () => {
        const seen: Record<string, unknown>[] = [];
        stubVerifier((body) => (seen.push(body), verdict(true)));
        const response = await post({
          ...unique("no ip"),
          turnstileToken: "t",
        });
        expect(response.status).toBe(201);
        expect(seen[0]).not.toHaveProperty("remoteip");
      });
      it("enforces the per-caller limit (429) without blocking other callers, and never rate limits replays", async () => {
        stubVerifier(() => verdict(true));
        const a = "203.0.113.10";
        const accepted: ReturnType<typeof unique>[] = [];
        for (let i = 0; i < INQUIRY_CALLER_LIMIT_PER_HOUR; i++) {
          const submission = unique(`caller A ${i}`);
          accepted.push(submission);
          expect(
            (await post({ ...submission, turnstileToken: "t" }, { ip: a }))
              .status,
          ).toBe(201);
        }
        // (d) the per-caller limit still applies.
        const over = await post(
          { ...unique("caller A over"), turnstileToken: "t" },
          { ip: a },
        );
        expect(over.status).toBe(429);
        // (a) caller B is unaffected by caller A's exhaustion.
        expect(
          (
            await post(
              { ...unique("caller B"), turnstileToken: "t" },
              { ip: "203.0.113.11" },
            )
          ).status,
        ).toBe(201);
        // A replay of an already-recorded submission is acknowledged, not rate limited.
        const replay = await post(
          { ...accepted[0], turnstileToken: "t" },
          { ip: a },
        );
        expect(replay.status).toBe(200);
      });
      it("keeps the no-IP bucket isolated from identified callers", async () => {
        stubVerifier(() => verdict(true));
        const existing = (
          (
            await db.execute(
              sql`select count(*)::int as n from inquiries where tenant_id = ${rateTenant} and fingerprint = ${UNIDENTIFIED_CALLER} and created_at > now() - interval '1 hour'`,
            )
          ).rows[0] as { n: number }
        ).n;
        let accepted = 0;
        let blocked = false;
        for (let i = 0; i < INQUIRY_UNIDENTIFIED_LIMIT_PER_HOUR + 5; i++) {
          const response = await post({
            ...unique(`unidentified ${i}`),
            turnstileToken: "t",
          });
          if (response.status === 429) {
            blocked = true;
            break;
          }
          expect(response.status).toBe(201);
          accepted++;
        }
        expect(blocked).toBe(true);
        expect(accepted).toBe(INQUIRY_UNIDENTIFIED_LIMIT_PER_HOUR - existing);
        // (b) exhausting the no-IP bucket does not block an IP-identified caller.
        expect(
          (
            await post(
              { ...unique("identified after"), turnstileToken: "t" },
              { ip: "203.0.113.20" },
            )
          ).status,
        ).toBe(201);
      });
      it("does not let a modest volume of other callers' traffic block a caller under its own limit", async () => {
        stubVerifier(() => verdict(true));
        const anchor = await anchorLead();
        // 30 other callers x 5 inquiries = 150 identified inquiries this hour: above the
        // former 120/hour global cap but far below the backstop.
        await db.insert(s.inquiries).values(
          Array.from({ length: 150 }, (_, i) => ({
            id: crypto.randomUUID(),
            tenantId: rateTenant,
            leadId: anchor.id,
            payload: {},
            payloadHash: `modest-${i}`,
            fingerprint: `modest-caller-${i % 30}`,
          })),
        );
        expect(await identifiedThisHour()).toBeLessThan(
          INQUIRY_BACKSTOP_PER_HOUR,
        );
        // (c) a caller under its own limit is not blocked by that traffic.
        const response = await post(
          { ...unique("under own limit"), turnstileToken: "t" },
          { ip: "203.0.113.30" },
        );
        expect(response.status).toBe(201);
      });
      it("rejects a verdict reported for a different hostname", async () => {
        stubVerifier(() => verdict(true, [], "evil.test"));
        const submission = unique("wrong host");
        const response = await post(
          { ...submission, turnstileToken: "t" },
          { ip: "198.51.100.6" },
        );
        expect(response.status).toBe(403);
        expect(await rowsFor(submission.submissionId)).toHaveLength(0);
        // A verdict with no hostname at all also fails closed with a real secret.
        stubVerifier(() => Response.json({ success: true }));
        expect(
          (
            await post(
              { ...submission, turnstileToken: "t" },
              { ip: "198.51.100.6" },
            )
          ).status,
        ).toBe(403);
      });
      it("admits exactly the per-caller limit when one caller submits concurrently", async () => {
        stubVerifier(() => verdict(true));
        const ip = "203.0.113.50";
        const attempts = INQUIRY_CALLER_LIMIT_PER_HOUR + 5;
        const statuses = (
          await Promise.all(
            Array.from({ length: attempts }, (_, i) =>
              post(
                { ...unique(`concurrent ${i}`), turnstileToken: "t" },
                { ip },
              ),
            ),
          )
        ).map((response) => response.status);
        expect(statuses.filter((status) => status === 201)).toHaveLength(
          INQUIRY_CALLER_LIMIT_PER_HOUR,
        );
        expect(statuses.filter((status) => status === 429)).toHaveLength(5);
        expect(statuses).toHaveLength(attempts);
        const [{ n }] = (
          await db.execute(
            sql`select count(*)::int as n from inquiries where tenant_id = ${rateTenant} and fingerprint = ${await fingerprintOf(ip)}`,
          )
        ).rows as { n: number }[];
        expect(n).toBe(INQUIRY_CALLER_LIMIT_PER_HOUR);
      });
      it("applies the backstop only to identified callers, leaving the no-IP bucket on its own limit", async () => {
        const first = await submitInquiry(
          db,
          floodTenant,
          unique("flood anchor"),
          "flood-first",
        );
        expect(first.replayed).toBe(false);
        const [anchor] = await db
          .select()
          .from(s.leads)
          .where(eq(s.leads.tenantId, floodTenant))
          .limit(1);
        await db.insert(s.inquiries).values(
          Array.from({ length: INQUIRY_BACKSTOP_PER_HOUR }, (_, i) => ({
            id: crypto.randomUUID(),
            tenantId: floodTenant,
            leadId: anchor.id,
            payload: {},
            payloadHash: `flood-${i}`,
            fingerprint: `flood-caller-${i}`,
          })),
        );
        // Once the backstop is reached, identified callers that already have an
        // inquiry this hour are refused (the anchor caller and a flood caller)...
        for (const caller of ["flood-first", "flood-caller-0"])
          await expect(
            submitInquiry(db, floodTenant, unique("after backstop"), caller),
          ).rejects.toMatchObject({ status: 429 });
        // ...but a brand-new caller's first submission is still accepted.
        await expect(
          submitInquiry(
            db,
            floodTenant,
            unique("new caller during flood"),
            "flood-new-caller",
          ),
        ).resolves.toEqual({ replayed: false });
        // That caller has now used its first inquiry, so it is refused next.
        await expect(
          submitInquiry(
            db,
            floodTenant,
            unique("second during flood"),
            "flood-new-caller",
          ),
        ).rejects.toMatchObject({ status: 429 });
        // ...but the no-IP bucket is judged only on its own count.
        await expect(
          submitInquiry(db, floodTenant, unique("no-ip during flood")),
        ).resolves.toEqual({ replayed: false });
        // Rotating addresses cannot exceed the hard ceiling: once it is reached even
        // a brand-new caller's first submission is refused.
        const identified = (
          (
            await db.execute(
              sql`select count(*)::int as n from inquiries where tenant_id = ${floodTenant} and fingerprint <> ${UNIDENTIFIED_CALLER} and created_at > now() - interval '1 hour'`,
            )
          ).rows[0] as { n: number }
        ).n;
        await db.insert(s.inquiries).values(
          Array.from(
            { length: INQUIRY_HARD_CEILING_PER_HOUR - identified },
            (_, i) => ({
              id: crypto.randomUUID(),
              tenantId: floodTenant,
              leadId: anchor.id,
              payload: {},
              payloadHash: `ceiling-${i}`,
              fingerprint: `rotating-caller-${i}`,
            }),
          ),
        );
        await expect(
          submitInquiry(
            db,
            floodTenant,
            unique("rotated"),
            "flood-another-new",
          ),
        ).rejects.toMatchObject({ status: 429 });
        // The no-IP bucket is still judged only on its own count.
        await expect(
          submitInquiry(db, floodTenant, unique("no-ip at ceiling")),
        ).resolves.toEqual({ replayed: false });
      });
      it("buckets IPv6 callers by /64 so rotating addresses in one prefix share a limit", async () => {
        stubVerifier(() => verdict(true));
        const statuses: number[] = [];
        for (let i = 0; i <= INQUIRY_CALLER_LIMIT_PER_HOUR; i++)
          statuses.push(
            (
              await post(
                { ...unique(`v6 ${i}`), turnstileToken: "t" },
                {
                  ip: `2001:db8:77:${i % 2 ? "0" : "0000"}::${(i + 1).toString(16)}`,
                },
              )
            ).status,
          );
        expect(statuses.slice(0, -1).every((x) => x === 201)).toBe(true);
        expect(statuses.at(-1)).toBe(429);
        // Another /64 is a different caller.
        expect(
          (
            await post(
              { ...unique("v6 other prefix"), turnstileToken: "t" },
              { ip: "2001:db8:77:1::1" },
            )
          ).status,
        ).toBe(201);
      });
      it("fails closed (503, nothing stored) when the fingerprint key cannot be derived", async () => {
        stubVerifier(() => verdict(true));
        const saved = process.env.BETTER_AUTH_SECRET;
        delete process.env.BETTER_AUTH_SECRET;
        try {
          const submission = unique("no fingerprint key");
          const response = await post(
            { ...submission, turnstileToken: "t" },
            { ip: "198.51.100.77" },
          );
          expect(response.status).toBe(503);
          expect(verifier).not.toHaveBeenCalled();
          expect(await rowsFor(submission.submissionId)).toHaveLength(0);
        } finally {
          process.env.BETTER_AUTH_SECRET = saved;
        }
      });
    });
  },
);
