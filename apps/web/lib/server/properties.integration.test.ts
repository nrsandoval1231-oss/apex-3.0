import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import { closeDatabase, getDatabase, type Database } from "./db";
import {
  getOpportunity,
  mutateLead,
  submitInquiry,
  createOrReuseProperty,
} from "./crm";
import type { Context } from "./operations";

describe.skipIf(!process.env.DATABASE_URL)(
  "Customer properties against PostgreSQL",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID(),
      userId = crypto.randomUUID();
    let ctx: Context;
    const input = (overrides: Record<string, unknown> = {}) => ({
      submissionId: crypto.randomUUID(),
      name: "Site Owner",
      email: `${crypto.randomUUID()}@example.test`,
      phone: "",
      division: "designer-pools",
      serviceInterest: "Pool",
      details: "A pool request",
      consent: true,
      landingPage: "/contact",
      ...overrides,
    });
    const site = {
      street: "400 Fictional Ave.",
      city: "Lubbock",
      state: "TX",
      postalCode: "79401",
    };
    async function newLead(overrides: Record<string, unknown> = {}) {
      await submitInquiry(db, tenantId, input(overrides));
      const [lead] = await db
        .select()
        .from(s.leads)
        .where(eq(s.leads.tenantId, tenantId))
        .orderBy(sql`${s.leads.createdAt} desc`)
        .limit(1);
      return lead;
    }
    const dbError = (promise: Promise<unknown>) =>
      promise.then(
        () => "no error",
        (error: { cause?: { message?: string }; message: string }) =>
          error.cause?.message ?? error.message,
      );

    beforeAll(async () => {
      process.env.BETTER_AUTH_URL = "http://localhost:3100";
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Property test" },
        { id: otherTenant, name: "Other property test" },
      ]);
      await db.insert(s.user).values({
        id: userId,
        name: "Property Manager",
        email: `${userId}@example.test`,
      });
      await db
        .insert(s.memberships)
        .values({ tenantId, userId, role: "manager" });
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
            .where(inArray(table.tenantId, [tenantId, otherTenant]));
      });
      await db.delete(s.user).where(eq(s.user.id, userId));
      await db
        .delete(s.tenants)
        .where(inArray(s.tenants.id, [tenantId, otherTenant]));
      await closeDatabase();
    });

    it("keeps the optional inquiry address and starts with no linked site", async () => {
      const lead = await newLead({ projectAddress: "400 Fictional Ave" });
      expect(lead.customerId).toBeTruthy();
      expect(lead.propertyId).toBeNull();
      const detail = await getOpportunity(db, ctx, lead.id);
      expect(detail.properties).toEqual([]);
      expect(detail.inquiries[0].payload.projectAddress).toBe(
        "400 Fictional Ave",
      );
      const withoutAddress = await newLead();
      const [inquiry] = (await getOpportunity(db, ctx, withoutAddress.id))
        .inquiries;
      expect(inquiry.payload).not.toHaveProperty("projectAddress");
    });

    it("adds a site, links it, and reuses it for the same address", async () => {
      const lead = await newLead();
      const first = await mutateLead(
        db,
        ctx,
        { version: lead.version, newProperty: { ...site, label: "Home" } },
        lead.id,
      );
      const detail = await getOpportunity(db, ctx, lead.id);
      expect(detail.properties).toHaveLength(1);
      expect(detail.properties[0]).toMatchObject({
        ...site,
        label: "Home",
        customerId: lead.customerId,
        possibleDuplicate: false,
      });
      expect(detail.lead.propertyId).toBe(detail.properties[0].id);
      // Same street and ZIP, different punctuation and case: the existing site is reused.
      await mutateLead(
        db,
        ctx,
        {
          version: first.version,
          newProperty: { street: "400 fictional ave", postalCode: "79401" },
        },
        lead.id,
      );
      const again = await getOpportunity(db, ctx, lead.id);
      expect(again.properties).toHaveLength(1);
      expect(again.lead.propertyId).toBe(detail.properties[0].id);
      // The audit summary never carries the address.
      expect(
        JSON.stringify(again.activities.map((a) => a.summary)),
      ).not.toMatch(/fictional/i);
      expect(
        again.activities.some((a) => a.summary === "Property added and linked"),
      ).toBe(true);
    });

    it("converges concurrent inserts of the same address on one site", async () => {
      const [customer] = await db
        .insert(s.customers)
        .values({
          id: crypto.randomUUID(),
          tenantId,
          name: "Concurrent Owner",
        })
        .returning();
      const [first, second] = await Promise.all([
        createOrReuseProperty(db, ctx, customer.id, {
          label: "Home",
          street: "9 Race Way",
          city: "Lubbock",
          state: "TX",
          postalCode: "79401",
        }),
        createOrReuseProperty(db, ctx, customer.id, {
          label: "Home",
          street: "9 race way.",
          city: "Lubbock",
          state: "TX",
          postalCode: "79401",
        }),
      ]);
      expect(first).toBe(second);
      const rows = await db
        .select()
        .from(s.properties)
        .where(
          and(
            eq(s.properties.tenantId, tenantId),
            eq(s.properties.customerId, customer.id),
          ),
        );
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(first);
    });

    it("refuses another customer's or another workspace's site", async () => {
      const owner = await newLead();
      await mutateLead(
        db,
        ctx,
        { version: owner.version, newProperty: site },
        owner.id,
      );
      const [ownerSite] = (await getOpportunity(db, ctx, owner.id)).properties;
      const stranger = await newLead({ name: "Stranger" });
      await expect(
        mutateLead(
          db,
          ctx,
          { version: stranger.version, propertyId: ownerSite.id },
          stranger.id,
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutateLead(
          db,
          { ...ctx, tenantId: otherTenant },
          { version: stranger.version, propertyId: ownerSite.id },
          stranger.id,
        ),
      ).rejects.toMatchObject({ status: 404 });
      // The database enforces the same rule without the API.
      expect(
        await dbError(
          db
            .update(s.leads)
            .set({ propertyId: ownerSite.id })
            .where(eq(s.leads.id, stranger.id)),
        ),
      ).toMatch(/lead_property_fk/);
      expect(
        await dbError(
          db
            .update(s.leads)
            .set({ customerId: null, propertyId: ownerSite.id })
            .where(eq(s.leads.id, owner.id)),
        ),
      ).toMatch(/lead_property_customer/);
    });

    it("requires a customer before adding a site and drops the site when the customer changes", async () => {
      const [manual] = await db
        .insert(s.leads)
        .values({
          id: crypto.randomUUID(),
          tenantId,
          name: "No Customer",
          email: "none@example.test",
          division: "designer-pools",
          details: "Manual lead",
          source: "manual",
        })
        .returning();
      await expect(
        mutateLead(
          db,
          ctx,
          { version: manual.version, newProperty: site },
          manual.id,
        ),
      ).rejects.toMatchObject({ status: 400 });

      const lead = await newLead();
      const linked = await mutateLead(
        db,
        ctx,
        { version: lead.version, newProperty: site },
        lead.id,
      );
      const other = await newLead({ name: "Other Customer" });
      await mutateLead(
        db,
        ctx,
        { version: linked.version, customerId: other.customerId },
        lead.id,
      );
      const moved = await getOpportunity(db, ctx, lead.id);
      expect(moved.lead.customerId).toBe(other.customerId);
      expect(moved.lead.propertyId).toBeNull();
    });

    it("flags, but never merges, the same address on another customer", async () => {
      const a = await newLead({ name: "First Owner" });
      await mutateLead(
        db,
        ctx,
        {
          version: a.version,
          newProperty: { street: "77 Shared Rd", postalCode: "79424" },
        },
        a.id,
      );
      const b = await newLead({ name: "Second Owner" });
      await mutateLead(
        db,
        ctx,
        {
          version: b.version,
          newProperty: { street: "77 shared rd.", postalCode: "79424" },
        },
        b.id,
      );
      const first = await getOpportunity(db, ctx, a.id);
      const second = await getOpportunity(db, ctx, b.id);
      expect(first.properties[0].possibleDuplicate).toBe(true);
      expect(second.properties[0].possibleDuplicate).toBe(true);
      expect(first.properties[0].id).not.toBe(second.properties[0].id);
      const rows = await db
        .select()
        .from(s.properties)
        .where(
          and(
            eq(s.properties.tenantId, tenantId),
            eq(s.properties.normalizedKey, "77 shared rd|79424"),
          ),
        );
      expect(rows).toHaveLength(2);
    });
  },
);
