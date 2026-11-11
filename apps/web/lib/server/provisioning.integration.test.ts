import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { verifyPassword } from "better-auth/crypto";
import * as s from "../../../../packages/database/src/schema";
import { closeDatabase, getDatabase, type Database } from "./db";
import {
  provisionWorkspace,
  type WorkspaceProvisionInput,
} from "../../../../packages/database/src/provisioning";

describe.skipIf(!process.env.DATABASE_URL)(
  "explicit workspace provisioning against PostgreSQL",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID();
    const otherTenantId = crypto.randomUUID();
    const email = `provision-${crypto.randomUUID()}@example.test`;
    const password = "Long secure test phrase 2026!".padEnd(128, "!");
    const input: WorkspaceProvisionInput = {
      tenantId,
      tenantName: "Provisioning Integration",
      email,
      personName: "Provisioned Administrator",
      role: "admin",
      password,
    };

    beforeAll(async () => {
      db = await getDatabase();
    });

    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        const user = (
          await tx
            .select({ id: s.user.id })
            .from(s.user)
            .where(eq(s.user.email, email))
        )[0];
        if (user) {
          await tx.delete(s.session).where(eq(s.session.userId, user.id));
          await tx
            .delete(s.memberships)
            .where(eq(s.memberships.userId, user.id));
          await tx.delete(s.account).where(eq(s.account.userId, user.id));
          await tx.delete(s.user).where(eq(s.user.id, user.id));
        }
        await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId));
        await tx.delete(s.tenants).where(eq(s.tenants.id, otherTenantId));
      });
      await closeDatabase();
    });

    it("creates a Better Auth login once under concurrent retries and never resets its password", async () => {
      const results = await Promise.all([
        provisionWorkspace(db, input),
        provisionWorkspace(db, input),
      ]);
      expect(results.map((result) => result.created).sort()).toEqual([
        false,
        true,
      ]);
      expect(results[0].tenantId).toBe(tenantId);
      expect(results[0].userId).toBe(results[1].userId);
      const provisionedUser = (
        await db
          .select({ emailVerified: s.user.emailVerified })
          .from(s.user)
          .where(eq(s.user.id, results[0].userId))
      )[0];
      expect(provisionedUser.emailVerified).toBe(false);

      const account = (
        await db
          .select()
          .from(s.account)
          .where(eq(s.account.userId, results[0].userId))
      )[0];
      expect(account.providerId).toBe("credential");
      expect(await verifyPassword({ hash: account.password!, password })).toBe(
        true,
      );

      const auth = betterAuth({
        database: drizzleAdapter(db, { provider: "pg", schema: s }),
        secret: "provisioning-integration-secret-0001",
        baseURL: "http://localhost:3100",
        emailAndPassword: { enabled: true, disableSignUp: true },
        advanced: { database: { generateId: () => crypto.randomUUID() } },
      });
      const login = await auth.api.signInEmail({
        body: { email, password },
      });
      expect(login.user.id).toBe(results[0].userId);

      const retry = await provisionWorkspace(db, {
        ...input,
        password: "A completely different retry password!",
      });
      expect(retry).toMatchObject({
        tenantId,
        userId: results[0].userId,
        created: false,
      });
      const unchanged = (
        await db
          .select({ password: s.account.password })
          .from(s.account)
          .where(eq(s.account.userId, results[0].userId))
      )[0].password!;
      expect(unchanged).toBe(account.password);
      expect(
        await verifyPassword({
          hash: unchanged,
          password: "A completely different retry password!",
        }),
      ).toBe(false);
    });

    it("rejects cross-workspace, role, and name changes without creating records", async () => {
      const created = (
        await db
          .select({ id: s.user.id })
          .from(s.user)
          .where(eq(s.user.email, email))
      )[0];
      await expect(
        provisionWorkspace(db, {
          ...input,
          tenantId: otherTenantId,
          tenantName: "Cross Workspace Attempt",
        }),
      ).rejects.toMatchObject({ code: "conflict" });
      await expect(
        provisionWorkspace(db, { ...input, role: "manager" }),
      ).rejects.toMatchObject({ code: "conflict" });
      await expect(
        provisionWorkspace(db, { ...input, personName: "Different Name" }),
      ).rejects.toMatchObject({ code: "conflict" });
      await expect(
        provisionWorkspace(db, { ...input, tenantName: "Renamed Workspace" }),
      ).rejects.toMatchObject({ code: "conflict" });

      expect(
        await db
          .select()
          .from(s.memberships)
          .where(eq(s.memberships.userId, created.id)),
      ).toMatchObject([{ tenantId, userId: created.id, role: "admin" }]);
      expect(
        await db
          .select()
          .from(s.tenants)
          .where(eq(s.tenants.id, otherTenantId)),
      ).toHaveLength(0);
    });

    it("validates role, tenant UUID, and password bounds", async () => {
      await expect(
        provisionWorkspace(db, { ...input, role: "member" as "admin" }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      await expect(
        provisionWorkspace(db, { ...input, tenantId: "bad" }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      await expect(
        provisionWorkspace(db, { ...input, password: "short" }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      const tooLongEmail = `too-long-${crypto.randomUUID()}@example.test`;
      await expect(
        provisionWorkspace(db, {
          ...input,
          email: tooLongEmail,
          password: "x".repeat(129),
        }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(
        await db.select().from(s.user).where(eq(s.user.email, tooLongEmail)),
      ).toHaveLength(0);
    });

    it("uses Better Auth's email validator and inserts none of its rejected addresses", async () => {
      for (const invalidEmail of [
        "admin@example..test",
        "admin@example.c",
        "a..b@example.test",
      ]) {
        await expect(
          provisionWorkspace(db, { ...input, email: invalidEmail }),
        ).rejects.toMatchObject({ code: "invalid_input" });
        expect(
          await db.select().from(s.user).where(eq(s.user.email, invalidEmail)),
        ).toHaveLength(0);
      }
    });
  },
);
