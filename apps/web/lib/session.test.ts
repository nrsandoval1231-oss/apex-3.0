import { describe, it, expect } from "vitest";
import { connect, staff, session } from "@apex/database";
import { eq } from "drizzle-orm";
import { createAuth } from "./session";
import { provisionStaff } from "./staff-admin";
import { staffIdentity } from "./pipeline";

describe.skipIf(!process.env.TEST_DATABASE_URL)("real Better Auth sessions", () => {
  it("disables public registration, signs staff in, persists and revokes a session", async () => {
    const { db, client } = connect(process.env.TEST_DATABASE_URL!);
    try {
      const email = `${crypto.randomUUID()}@example.invalid`;
      const password = crypto.randomUUID() + "-SyntheticOnly";
      const id = await provisionStaff(db, { email, password, name: "Synthetic Owner", role: "owner" });
      const auth = createAuth(db, crypto.randomUUID() + crypto.randomUUID(), "http://localhost:3100");
      const request = (path: string, data: unknown, cookie?: string) => auth.handler(new Request(`http://localhost:3100/api/auth/${path}`, {
        method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3100", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(data),
      }));
      expect((await request("sign-up/email", { email: `other-${email}`, name: "Stranger", password })).ok).toBe(false);
      expect((await request("sign-in/email", { email, password: "wrong-password" })).ok).toBe(false);
      const login = await request("sign-in/email", { email, password });
      expect(login.status).toBe(200);
      const cookie = login.headers.get("set-cookie")!;
      expect(cookie).toContain("HttpOnly");
      const headers = new Headers({ cookie });
      expect((await auth.api.getSession({ headers }))?.user.id).toBe(id);
      await db.update(session).set({ expiresAt: new Date(Date.now() + 60 * 60 * 1000) }).where(eq(session.userId, id));
      const readOnlySession = await auth.api.getSession({ headers, returnHeaders: true, query: { disableRefresh: true } });
      expect(readOnlySession.headers.get("set-cookie")).toBeNull();
      expect(readOnlySession.response!.session.expiresAt.getTime()).toBeLessThan(Date.now() + 61 * 60 * 1000);
      const renewed = await auth.api.getSession({ headers, returnHeaders: true });
      expect(renewed.headers.get("set-cookie")).toContain("session_token");
      expect(renewed.response?.user.id).toBe(id);
      expect(await staffIdentity(db, id)).toMatchObject({ role: "owner" });
      await db.update(staff).set({ active: false }).where(eq(staff.userId, id));
      await expect(staffIdentity(db, id)).rejects.toMatchObject({ status: 403 });
      expect((await request("sign-out", {}, cookie)).ok).toBe(true);
      expect(await auth.api.getSession({ headers })).toBeNull();
    } finally { await client.end(); }
  });
});
