import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import { getDatabase, closeDatabase, type Database } from "./db";
import {
  submitInquiry,
  mutateLead,
  getCrmSnapshot,
  handleInquiry,
  handleCrm,
} from "./crm";
import type { Context } from "./operations";
describe.skipIf(!process.env.DATABASE_URL)(
  "CRM real PostgreSQL isolation and intake",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID(),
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
          s.customerContacts,
          s.customers,
          s.memberships,
        ])
          await tx.delete(table).where(eq(table.tenantId, tenantId));
      });
      await db.delete(s.user).where(eq(s.user.id, userId));
      await db.delete(s.user).where(eq(s.user.id, memberId));
      await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      await db.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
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
      const snap = (await getCrmSnapshot(db, ctx))!;
      expect(
        snap.leads.filter(
          (l) => l.name === "CRM Test" && l.serviceInterest === "Pool",
        ),
      ).toHaveLength(2);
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
      const matching = snapshot.leads.filter(
        (lead) => lead.details === details,
      );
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
        await tx
          .insert(s.leadActivities)
          .values({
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
          { version: 1, note: "Reviewed long attribution" },
          lead.id,
        ),
      ).resolves.toMatchObject({ version: 2 });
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
      delete process.env.APEX_INQUIRY_TENANT_ID;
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
    });
  },
);
