import { test, expect } from "@playwright/test";
import { connect, session } from "@apex/database";
import { eq } from "drizzle-orm";
import { provisionStaff } from "../lib/staff-admin";

test("Next HTTP boundary: session, authorization, atomic pipeline and renewal cookies", async ({ request, playwright }) => {
  test.skip(!process.env.TEST_DATABASE_URL, "Requires migrated disposable PostgreSQL.");
  const { db, client } = connect(process.env.TEST_DATABASE_URL!);
  const baseURL = "http://127.0.0.1:3100";
  const email = `${crypto.randomUUID()}@example.invalid`, password = `${crypto.randomUUID()}-Synthetic`;
  const anonymous = await playwright.request.newContext({ baseURL });
  try {
    const actorId = await provisionStaff(db, { email, password, name: "HTTP Synthetic Owner", role: "owner" });
    expect((await anonymous.get("/api/pipeline")).status()).toBe(401);
    const redirect = await anonymous.get("/workspace", { maxRedirects: 0 });
    // Next may have started the loading stream before the auth lookup completes.
    if (redirect.status() === 307) expect(redirect.headers().location).toBe("/sign-in");
    else { expect(redirect.status()).toBe(200); expect(await redirect.text()).toContain("url=/sign-in"); }
    const login = await request.post("/api/auth/sign-in/email", { headers: { origin: baseURL }, data: { email, password } });
    expect(login.status()).toBe(200);
    const html = await request.get("/workspace");
    expect(html.status()).toBe(200); expect(await html.text()).toContain("Your next project starts here.");
    const post = (data: object, key = crypto.randomUUID(), origin = baseURL) => request.post("/api/pipeline", { headers: { origin, "idempotency-key": key }, data });
    expect((await post({}, crypto.randomUUID(), "https://untrusted.example")).status()).toBe(403);
    expect((await post({ type: "intake" })).status()).toBe(400);
    expect((await post({ oversized: "x".repeat(20_000) })).status()).toBe(413);
    const key = crypto.randomUUID();
    const intake = { type: "intake", name: "HTTP Synthetic Customer", email: "http-customer@example.invalid", phone: "5550100000", address: "100 Synthetic Street", title: "HTTP synthetic pool", source: "Referral", consent: false, followUp: "2026-11-09", nextAction: "Call customer", reason: "Record synthetic inquiry" };
    const saved = await post(intake, key); expect(saved.status()).toBe(200); const lead = await saved.json();
    expect(await (await post(intake, key)).json()).toEqual(lead);
    expect((await post({ ...intake, title: "Changed payload" }, key)).status()).toBe(409);
    const q = await post({ type: "qualify", id: lead.id, reason: "Scope and site confirmed" }); expect(q.status()).toBe(200); const op = await q.json();
    const issued = await post({ type: "issue", id: op.id, expectedVersion: 0, amountCents: 10000000, basis: "Synthetic manual estimate revision A", reason: "Record issued proposal" });
    expect(issued.status()).toBe(200); const proposal = await issued.json();
    const accept = { type: "accept", id: op.id, proposalId: proposal.id, confirmed: true, acceptanceReference: "Synthetic signed proposal, version A", acceptedAt: "2026-11-06", reason: "Record external acceptance" };
    const accepted = await post(accept); expect(accepted.status()).toBe(200); const project = await accepted.json();
    expect(await (await post(accept)).json()).toEqual(project);
    const list = await request.get("/api/pipeline"); expect(list.headers()["cache-control"]).toContain("no-store");
    const row = (await list.json()).find((r: { id: string }) => r.id === lead.id);
    expect(row).toMatchObject({ projectId: project.id, consent: false, source: "Referral", amountCents: 10000000 });
    await db.update(session).set({ expiresAt: new Date(Date.now() + 60 * 60 * 1000) }).where(eq(session.userId, actorId));
    const renewed = await request.get("/api/pipeline");
    expect(renewed.status()).toBe(200); expect(renewed.headers()["set-cookie"]).toContain("session_token");
    expect((await request.post("/api/auth/sign-out", { headers: { origin: baseURL }, data: {} })).status()).toBe(200);
    expect((await request.get("/api/pipeline")).status()).toBe(401);
  } finally { await client.end(); await anonymous.dispose(); }
});
