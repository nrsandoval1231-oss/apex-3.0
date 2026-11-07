import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDatabase, closeDatabase, type Database } from "./db";
import { createCustomer, type Context } from "./operations";
import * as s from "../../../../packages/database/src/schema";
describe.skipIf(!process.env.DATABASE_URL)("customer creation", () => {
  const tenantId = crypto.randomUUID(),
    otherTenant = crypto.randomUUID(),
    userId = crypto.randomUUID();
  let db: Database;
  let context: Context;
  beforeAll(async () => {
    db = await getDatabase();
    await db.insert(s.tenants).values([
      { id: tenantId, name: "Customer test" },
      { id: otherTenant, name: "Other customer test" },
    ]);
    await db
      .insert(s.user)
      .values({
        id: userId,
        name: "Customer admin",
        email: `${userId}@example.test`,
      });
    await db.insert(s.memberships).values({ tenantId, userId, role: "admin" });
    context = { tenantId, userId, role: "admin" };
  });
  afterAll(async () => {
    await db.delete(s.customers).where(eq(s.customers.tenantId, tenantId));
    await db.delete(s.memberships).where(eq(s.memberships.tenantId, tenantId));
    await db.delete(s.user).where(eq(s.user.id, userId));
    await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
    await db.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
    await closeDatabase();
  });
  it("creates only in the authenticated workspace and rejects blank or forged tenant fields", async () => {
    await expect(
      createCustomer(db, context, { name: " " }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createCustomer(db, context, { name: "Forged", tenantId: otherTenant }),
    ).rejects.toMatchObject({ status: 400 });
    const result = await createCustomer(db, context, { name: "Customer A" });
    expect(result.name).toBe("Customer A");
    expect(
      (
        await db.select().from(s.customers).where(eq(s.customers.id, result.id))
      )[0].tenantId,
    ).toBe(tenantId);
  });
  it("denies member creation", async () => {
    await expect(
      createCustomer(db, { ...context, role: "member" }, { name: "Forbidden" }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
