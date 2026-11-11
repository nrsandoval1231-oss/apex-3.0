import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { hashPassword } from "better-auth/crypto";
import * as s from "./src/schema";
import { eq } from "drizzle-orm";
// This is an opt-in local fixture, never imported by application runtime.
if (process.env.APEX_ALLOW_DEV_FIXTURES !== "1")
  throw new Error(
    "Set APEX_ALLOW_DEV_FIXTURES=1 explicitly for a disposable development database",
  );
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
if (process.env.NODE_ENV === "production")
  throw new Error("Development fixtures are prohibited in production");
const url = new URL(process.env.DATABASE_URL);
if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search)
  throw new Error("Fixtures require a PostgreSQL URL without driver query overrides");
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname))
  throw new Error("Fixtures require a loopback PostgreSQL database");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);
export const fixtures = {
  tenant: "11111111-1111-4111-8111-111111111111",
  otherTenant: "22222222-2222-4222-8222-222222222222",
  admin: "dev-admin",
  manager: "dev-manager",
  member: "dev-member",
  outsider: "dev-outsider",
  customer: "33333333-3333-4333-8333-333333333333",
  otherCustomer: "44444444-4444-4444-8444-444444444444",
};
try {
  for (const [id, name] of [
    [fixtures.tenant, "Development Construction"],
    [fixtures.otherTenant, "Isolation Test Workspace"],
  ])
    await db.insert(s.tenants).values({ id, name }).onConflictDoNothing();
  for (const [id, name, email, role, tenantId] of [
    [
      fixtures.admin,
      "Development Admin",
      "admin@apex.local",
      "admin",
      fixtures.tenant,
    ],
    [
      fixtures.manager,
      "Fixture Manager",
      "manager@apex.local",
      "manager",
      fixtures.tenant,
    ],
    [
      fixtures.member,
      "Development Member",
      "member@apex.local",
      "member",
      fixtures.tenant,
    ],
    [
      fixtures.outsider,
      "Isolation Test Admin",
      "outsider@apex.local",
      "admin",
      fixtures.otherTenant,
    ],
  ]) {
    await db
      .insert(s.user)
      .values({ id, name, email, emailVerified: true })
      .onConflictDoUpdate({ target: s.user.id, set: { name, email } });
    const password = await hashPassword("Apex-local-2026!");
    await db
      .insert(s.account)
      .values({
        id: `account-${id}`,
        accountId: id,
        providerId: "credential",
        userId: id,
        password,
      })
      .onConflictDoUpdate({ target: s.account.id, set: { password } });
    await db
      .insert(s.memberships)
      .values({ tenantId, userId: id, role })
      .onConflictDoNothing();
  }
  await db
    .insert(s.customers)
    .values([
      {
        id: fixtures.customer,
        tenantId: fixtures.tenant,
        name: "Development Customer",
      },
      {
        id: fixtures.otherCustomer,
        tenantId: fixtures.otherTenant,
        name: "Other Workspace Customer",
      },
    ])
    .onConflictDoNothing();
  console.log(
    "Local fixtures ready: admin@apex.local, manager@apex.local, member@apex.local, outsider@apex.local / Apex-local-2026!",
  );
} finally {
  await pool.end();
}
