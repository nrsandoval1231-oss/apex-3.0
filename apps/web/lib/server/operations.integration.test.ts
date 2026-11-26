import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, eq } from "drizzle-orm";
import { getDatabase, closeDatabase, type Database } from "./db";
import { hashPassword } from "better-auth/crypto";
import { getAuth } from "./auth";
import { getSnapshot, mutate, handle, type Context } from "./operations";
import * as s from "../../../../packages/database/src/schema";
const enabled = !!process.env.DATABASE_URL;
// Explicitly skipped without a local test database; the local harness must supply DATABASE_URL.
describe.skipIf(!enabled)(
  "real PostgreSQL operations and tenant isolation",
  () => {
    let db: Database;
    let sessionCookie = "";
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID(),
      userId = crypto.randomUUID(),
      otherUser = crypto.randomUUID(),
      memberUser = crypto.randomUUID(),
      customerId = crypto.randomUUID(),
      otherCustomer = crypto.randomUUID();
    let ctx: Context;
    let projectId: string;
    let taskId: string;
    let milestoneId: string;
    beforeAll(async () => {
      process.env.BETTER_AUTH_URL = "http://localhost:3100";
      process.env.BETTER_AUTH_SECRET =
        "integration-test-secret-at-least-32-characters";
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Integration A" },
        { id: otherTenant, name: "Integration B" },
      ]);
      await db.insert(s.user).values([
        { id: userId, name: "Test A", email: `${userId}@example.test` },
        { id: otherUser, name: "Test B", email: `${otherUser}@example.test` },
        { id: memberUser, name: "Test M", email: `${memberUser}@example.test` },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId, role: "admin" },
        { tenantId, userId: memberUser, role: "member" },
        { tenantId: otherTenant, userId: otherUser, role: "admin" },
      ]);
      await db.insert(s.customers).values([
        { id: customerId, tenantId, name: "Test customer" },
        { id: otherCustomer, tenantId: otherTenant, name: "Other customer" },
      ]);
      ctx = { tenantId, userId, role: "admin" };
      await db.insert(s.account).values({
        id: crypto.randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: await hashPassword("test-password-12345"),
      });
      const response = await (
        await getAuth()
      ).api.signInEmail({
        body: {
          email: `${userId}@example.test`,
          password: "test-password-12345",
        },
        asResponse: true,
      });
      sessionCookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(sessionCookie).toContain("session_token=");
    });
    afterAll(async () => {
      if (!db) return;
      // Activity is immutable audit evidence; disposable test data is removed with triggers off.
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.delete(s.activity).where(eq(s.activity.tenantId, tenantId));
      });
      await db.delete(s.tasks).where(eq(s.tasks.tenantId, tenantId));
      await db.delete(s.milestones).where(eq(s.milestones.tenantId, tenantId));
      await db.delete(s.projects).where(eq(s.projects.tenantId, tenantId));
      await db
        .delete(s.customers)
        .where(sql`${s.customers.tenantId} in (${tenantId},${otherTenant})`);
      await db
        .delete(s.memberships)
        .where(sql`${s.memberships.tenantId} in (${tenantId},${otherTenant})`);
      await db
        .delete(s.user)
        .where(sql`${s.user.id} in (${userId},${otherUser},${memberUser})`);
      await db
        .delete(s.tenants)
        .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
      await closeDatabase();
    });
    it("fails closed without a signed session", async () => {
      const r = await handle(new Request("http://localhost/api/operations"));
      expect(r.status).toBe(401);
    });
    it("uses signed sessions and refuses forged tenant headers and cross-origin writes", async () => {
      const response = await handle(
        new Request("http://localhost:3100/api/operations", {
          headers: { cookie: sessionCookie, "x-tenant-id": otherTenant },
        }),
      );
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result.currentUser.id).toBe(userId);
      expect(result.users.map((u: { id: string }) => u.id).sort()).toEqual(
        [userId, memberUser].sort(),
      );
      const badCookie = await handle(
        new Request("http://localhost:3100/api/operations", {
          headers: { cookie: "better-auth.session_token=forged" },
        }),
      );
      expect(badCookie.status).toBe(401);
      const crossOrigin = await handle(
        new Request("http://localhost:3100/api/projects", {
          method: "POST",
          headers: { cookie: sessionCookie, origin: "https://evil.example" },
          body: JSON.stringify({ name: "Forbidden" }),
        }),
        "projects",
      );
      expect(crossOrigin.status).toBe(403);
    });
    it("creates a project and validates both date ranges and tenant references", async () => {
      await expect(
        mutate(db, ctx, "projects", { name: "Pool", managerId: otherUser }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutate(db, ctx, "projects", {
          name: "Pool",
          customerId: otherCustomer,
        }),
      ).rejects.toMatchObject({ status: 400 });
      projectId = (
        await mutate(db, ctx, "projects", {
          name: "Persisted pool",
          managerId: userId,
          customerId,
          address: "Test address",
          status: "active",
          plannedStart: "2026-11-01",
          plannedEnd: "2026-12-01",
        })
      ).id;
      await expect(
        mutate(db, ctx, "projects", { plannedEnd: "2026-10-01" }, projectId),
      ).rejects.toMatchObject({ status: 400 });
      expect(
        (await getSnapshot(db, ctx)).projects.find((p) => p.id === projectId)
          ?.name,
      ).toBe("Persisted pool");
    });
    it("keeps tasks, milestones and activity persisted with generated completion times", async () => {
      milestoneId = (
        await mutate(db, ctx, "milestones", {
          projectId,
          name: "Inspection",
          plannedDate: "2026-11-10",
          ownerId: userId,
        })
      ).id;
      taskId = (
        await mutate(db, ctx, "tasks", {
          projectId,
          title: "Book inspector",
          ownerId: userId,
          dueDate: "2026-11-09",
          milestoneId,
        })
      ).id;
      await mutate(db, ctx, "tasks", { status: "complete" }, taskId);
      const first = (await getSnapshot(db, ctx)).tasks.find(
        (t) => t.id === taskId,
      )!;
      expect(first.completedAt).not.toBeNull();
      expect(first.status).toBe("complete");
      await mutate(db, ctx, "tasks", { status: "complete" }, taskId);
      expect(
        (await getSnapshot(db, ctx)).tasks.find((t) => t.id === taskId)
          ?.completedAt,
      ).toBe(first.completedAt);
      await mutate(db, ctx, "tasks", { status: "open" }, taskId);
      expect(
        (await getSnapshot(db, ctx)).tasks.find((t) => t.id === taskId)
          ?.completedAt,
      ).toBeNull();
      const result = await getSnapshot(db, ctx);
      expect(
        result.activity.filter((a) => a.projectId === projectId).length,
      ).toBe(5);
    });
    it("denies cross-tenant reads, writes and forged relationships", async () => {
      const otherCtx: Context = {
        tenantId: otherTenant,
        userId: otherUser,
        role: "admin",
      };
      expect((await getSnapshot(db, otherCtx)).projects).toEqual([]);
      expect((await getSnapshot(db, otherCtx)).users.map((u) => u.id)).toEqual([
        otherUser,
      ]);
      await expect(
        mutate(db, otherCtx, "projects", { name: "Hijacked" }, projectId),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        mutate(db, otherCtx, "tasks", { projectId, title: "Cross tenant" }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        mutate(db, ctx, "tasks", { ownerId: otherUser }, taskId),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutate(db, ctx, "tasks", { tenantId: otherTenant }, taskId),
      ).rejects.toMatchObject({ status: 400 });
      const second = (await mutate(db, ctx, "projects", { name: "Second" })).id;
      await expect(
        mutate(db, ctx, "tasks", {
          projectId: second,
          title: "Wrong milestone",
          milestoneId,
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutate(db, ctx, "tasks", { projectId: second }, taskId),
      ).rejects.toMatchObject({ status: 400 });
    });
    it("enforces role writes and atomic rollback", async () => {
      const member = { ...ctx, role: "member" as const };
      await expect(
        mutate(db, member, "projects", { name: "Forbidden" }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        mutate(db, member, "milestones", { projectId, name: "Forbidden" }),
      ).rejects.toMatchObject({ status: 403 });
      const before = (await getSnapshot(db, ctx)).activity.length;
      await expect(
        mutate(
          db,
          ctx,
          "tasks",
          { ownerId: otherUser, title: "Not committed" },
          taskId,
        ),
      ).rejects.toMatchObject({ status: 400 });
      const after = await getSnapshot(db, ctx);
      expect(after.activity.length).toBe(before);
      expect(after.tasks.find((t) => t.id === taskId)?.title).toBe(
        "Book inspector",
      );
    });
    it("rolls back a record if its activity insert fails", async () => {
      const name = `rollback-${crypto.randomUUID()}`;
      await expect(
        mutate(db, { ...ctx, userId: "missing-actor" }, "projects", { name }),
      ).rejects.toThrow();
      expect(
        (await getSnapshot(db, ctx)).projects.some((p) => p.name === name),
      ).toBe(false);
    });
    it("gives members only the customers linked to this tenant's projects", async () => {
      const member: Context = { tenantId, userId: memberUser, role: "member" };
      const unlinked = crypto.randomUUID();
      await db
        .insert(s.customers)
        .values({ id: unlinked, tenantId, name: "Unlinked CRM customer" });
      const linkedProject = (
        await mutate(db, ctx, "projects", {
          name: `Linked ${crypto.randomUUID()}`,
          customerId,
        })
      ).id;
      // A second project for the same customer must not duplicate it.
      await mutate(db, ctx, "projects", {
        name: `Linked again ${crypto.randomUUID()}`,
        customerId,
      });
      const memberView = await getSnapshot(db, member);
      expect(memberView.crm).toBeNull();
      expect(memberView.customers).toEqual([
        { id: customerId, name: "Test customer" },
      ]);
      expect(memberView.projects.some((p) => p.id === linkedProject)).toBe(
        true,
      );
      // Managers and administrators keep the full tenant customer list.
      const adminIds = (await getSnapshot(db, ctx)).customers.map((c) => c.id);
      expect(adminIds).toEqual(expect.arrayContaining([customerId, unlinked]));
      expect(adminIds).not.toContain(otherCustomer);
    });
    it("refuses an update whose expected state is stale (409) and applies a current one", async () => {
      const id = (
        await mutate(db, ctx, "tasks", {
          projectId,
          title: "Toggle me",
          ownerId: memberUser,
        })
      ).id;
      const member: Context = { tenantId, userId: memberUser, role: "member" };
      await mutate(
        db,
        member,
        "tasks",
        { status: "complete", expected: { status: "open" } },
        id,
      );
      // A second tab still showing "open" tries to complete it again (a no-op) or a
      // stale client tries to reopen based on an old view: both are refused.
      await expect(
        mutate(
          db,
          member,
          "tasks",
          { status: "complete", expected: { status: "open" } },
          id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      const [row] = await db.select().from(s.tasks).where(eq(s.tasks.id, id));
      expect(row.status).toBe("complete");
      await mutate(
        db,
        member,
        "tasks",
        { status: "open", expected: { status: "complete" } },
        id,
      );
      await expect(
        mutate(db, ctx, "tasks", { status: "open", expected: { nope: 1 } }, id),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutate(db, ctx, "tasks", { status: "open", expected: [] }, id),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutate(db, ctx, "tasks", {
          projectId,
          title: "New",
          expected: { status: "open" },
        }),
      ).rejects.toMatchObject({ status: 400 });
      // Without a precondition the existing behavior is unchanged.
      await mutate(db, ctx, "tasks", { status: "complete" }, id);
    });
    it("lets members change only tasks assigned to them, never reassign them, and owns what they create", async () => {
      const member: Context = { tenantId, userId: memberUser, role: "member" };
      const unassigned = (
        await mutate(db, ctx, "tasks", { projectId, title: "Unassigned work" })
      ).id;
      const managersOwn = (
        await mutate(db, ctx, "tasks", {
          projectId,
          title: "Manager's work",
          ownerId: userId,
        })
      ).id;
      const assigned = (
        await mutate(db, ctx, "tasks", {
          projectId,
          title: "Member's work",
          ownerId: memberUser,
        })
      ).id;
      for (const id of [unassigned, managersOwn])
        await expect(
          mutate(db, member, "tasks", { status: "complete" }, id),
        ).rejects.toMatchObject({ status: 403 });
      // Their own task: allowed, but handing it to someone else is not.
      await mutate(db, member, "tasks", { status: "complete" }, assigned);
      await expect(
        mutate(db, member, "tasks", { ownerId: userId }, assigned),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        mutate(db, member, "tasks", { ownerId: null }, assigned),
      ).rejects.toMatchObject({ status: 403 });
      const [row] = await db
        .select()
        .from(s.tasks)
        .where(eq(s.tasks.id, assigned));
      expect(row).toMatchObject({ status: "complete", ownerId: memberUser });
      // New tasks are theirs; assigning one to someone else at creation is refused.
      const created = await mutate(db, member, "tasks", {
        projectId,
        title: "Self-started work",
      });
      const [createdRow] = await db
        .select()
        .from(s.tasks)
        .where(eq(s.tasks.id, created.id));
      expect(createdRow.ownerId).toBe(memberUser);
      await expect(
        mutate(db, member, "tasks", {
          projectId,
          title: "Delegated work",
          ownerId: userId,
        }),
      ).rejects.toMatchObject({ status: 403 });
      // Managers still assign and change any task.
      await mutate(db, ctx, "tasks", { ownerId: memberUser }, unassigned);
      await mutate(db, ctx, "tasks", { status: "complete" }, managersOwn);
      await mutate(db, member, "tasks", { status: "in_progress" }, unassigned);
    });
    it("lets only one of several concurrent updates with the same expected state win", async () => {
      const id = (
        await mutate(db, ctx, "tasks", { projectId, title: "Race me" })
      ).id;
      // The row is read FOR UPDATE before the precondition is compared, so the
      // concurrent requests serialize: the first commits, the rest then see the
      // new status and are refused rather than overwriting it.
      const outcomes = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          mutate(
            db,
            ctx,
            "tasks",
            { status: "complete", expected: { status: "open" } },
            id,
          ),
        ),
      );
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      const refused = outcomes.filter(
        (o): o is PromiseRejectedResult => o.status === "rejected",
      );
      expect(refused).toHaveLength(4);
      for (const o of refused) expect(o.reason).toMatchObject({ status: 409 });
    });
    it("bounds the request body while streaming, even without a Content-Length", async () => {
      let pulled = 0;
      const chunk = new TextEncoder().encode(`"${"x".repeat(8190)}",`);
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled++;
          if (pulled > 100) controller.close();
          else controller.enqueue(chunk);
        },
      });
      const response = await handle(
        new Request("http://localhost:3100/api/projects", {
          method: "POST",
          headers: {
            cookie: sessionCookie,
            origin: "http://localhost:3100",
            "content-type": "application/json",
          },
          body: stream,
          duplex: "half",
        } as RequestInit),
        "projects",
      );
      expect(response.status).toBe(413);
      // Reading stopped shortly after the 32 KB limit, not at the end of the stream.
      expect(pulled).toBeLessThan(10);
      const declared = await handle(
        new Request("http://localhost:3100/api/projects", {
          method: "POST",
          headers: {
            cookie: sessionCookie,
            origin: "http://localhost:3100",
            "content-type": "application/json",
            "content-length": "40000",
          },
          body: "{}",
        }),
        "projects",
      );
      expect(declared.status).toBe(413);
      const invalid = await handle(
        new Request("http://localhost:3100/api/projects", {
          method: "POST",
          headers: { cookie: sessionCookie, origin: "http://localhost:3100" },
          body: "{",
        }),
        "projects",
      );
      expect(invalid.status).toBe(400);
    });
    it("enforces cross-tenant foreign keys at the database boundary", async () => {
      await expect(
        db.insert(s.tasks).values({
          id: crypto.randomUUID(),
          tenantId: otherTenant,
          projectId,
          title: "Database isolation",
        }),
      ).rejects.toThrow();
    });
  },
);
