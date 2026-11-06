import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { connect, user, staff, auditEvents, projects, customers } from "@apex/database";
import { eq } from "drizzle-orm";
import { execute, listPipeline } from "./pipeline";

// Integration tests require a disposable migrated PostgreSQL database. No mock database.
describe.skipIf(!process.env.TEST_DATABASE_URL)("persistent pipeline", () => {
  const connection = process.env.TEST_DATABASE_URL ? connect(process.env.TEST_DATABASE_URL) : null;
  const db = connection?.db;
  const prefix = crypto.randomUUID();
  const owner = `${prefix}-owner`, seller = `${prefix}-seller`, other = `${prefix}-other`, field = `${prefix}-field`;
  const intake = { type: "intake", name: "Synthetic Customer", email: "synthetic@example.invalid", phone: "5550100000", address: "1 Test Street", title: "Synthetic pool", source: "Referral", consent: false, followUp: "2026-11-09", nextAction: "Call customer", reason: "Record new inquiry" };
  const command = (payload: object, actor = owner, key = crypto.randomUUID()) => execute(db!, actor, key, payload);
  beforeAll(async () => {
    for (const [id, role] of [[owner, "owner"], [seller, "sales"], [other, "sales"], [field, "field"]]) {
      await db!.insert(user).values({ id, name: "Synthetic staff", email: `${id}@example.invalid` });
      await db!.insert(staff).values({ userId: id, role });
    }
  });
  afterAll(async () => { await connection?.client.end(); });

  it("denies missing, unknown and field identities before any writes", async () => {
    for (const actor of ["", "not-a-user", field]) await expect(command(intake, actor)).rejects.toMatchObject({ status: 403 });
  });
  it("validates dates, required consent, empty identities and unsafe money", async () => {
    for (const invalid of [{ ...intake, followUp: "2026-02-31" }, { ...intake, consent: undefined }, { ...intake, name: " " }]) {
      await expect(command(invalid)).rejects.toMatchObject({ status: 400 });
    }
  });
  it("keeps retries atomic and rejects changed payload reuse", async () => {
    const key = crypto.randomUUID();
    const results = await Promise.all(Array.from({ length: 6 }, () => command(intake, owner, key)));
    expect(new Set(results.map(r => r.id)).size).toBe(1);
    await expect(command({ ...intake, title: "Changed request" }, owner, key)).rejects.toMatchObject({ status: 409 });
    const rows = await db!.select().from(auditEvents).where(eq(auditEvents.entityId, results[0].id));
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe(intake.reason);
  });
  it("isolates sales customers for reads and writes and ignores client role claims", async () => {
    const lead = await command(intake, seller);
    expect((await listPipeline(db!, other)).some(r => r.id === lead.id)).toBe(false);
    await expect(command({ type: "qualify", id: lead.id, reason: "Qualified discovery", role: "owner" }, other)).rejects.toMatchObject({ status: 404 });
    expect((await listPipeline(db!, owner)).some(r => r.id === lead.id)).toBe(true);
    await db!.update(staff).set({ active: false }).where(eq(staff.userId, other));
    await expect(listPipeline(db!, other)).rejects.toMatchObject({ status: 403 });
  });
  it("allows staff to reschedule follow-ups and denies sales acceptance", async () => {
    const lead = await command(intake, seller);
    await command({ type: "followup", id: lead.id, followUp: "2026-12-15", nextAction: "Review site survey", reason: "Customer rescheduled" }, seller);
    const updated = (await listPipeline(db!, seller)).find(r => r.id === lead.id)!;
    expect(updated.nextAction).toBe("Review site survey");
    expect(updated.followUp.toISOString().slice(0,10)).toBe("2026-12-15");
    const op = await command({ type: "qualify", id: lead.id, reason: "Scope confirmed" }, seller);
    const proposal = await command({ type: "issue", id: op.id, expectedVersion: 0, amountCents: 5000000, basis: "Reviewed manual estimate", reason: "Record issued proposal" }, seller);
    await expect(command({ type: "accept", id: op.id, proposalId: proposal.id, confirmed: true, acceptanceReference: "Synthetic acceptance", acceptedAt: "2026-11-06", reason: "Attempt acceptance" }, seller)).rejects.toMatchObject({ status: 403 });
  });
  it("runs qualification, versioned issue and exact acceptance with race-safe project creation", async () => {
    const lead = await command(intake);
    const qualified = await Promise.all([command({ type: "qualify", id: lead.id, reason: "Site confirmed" }), command({ type: "qualify", id: lead.id, reason: "Retry qualification" })]);
    expect(qualified[0].id).toBe(qualified[1].id);
    const op = qualified[0].id;
    await expect(command({ type: "issue", id: op, expectedVersion: 0, amountCents: 100, basis: " ", reason: "Manual quote" })).rejects.toMatchObject({ status: 400 });
    await expect(command({ type: "issue", id: op, expectedVersion: 0, amountCents: 1.2, basis: "Documented manual estimate", reason: "Manual quote" })).rejects.toMatchObject({ status: 400 });
    const proposal = await command({ type: "issue", id: op, expectedVersion: 0, amountCents: 12500000, basis: "Synthetic manual estimate", reason: "Issue reviewed price" });
    await expect(command({ type: "issue", id: op, expectedVersion: 0, amountCents: 100, basis: "Old draft", reason: "Stale issue" })).rejects.toMatchObject({ status: 409 });
    const current = await command({ type: "issue", id: op, expectedVersion: 1, amountCents: 13000000, basis: "Synthetic revised estimate", reason: "Issue revised price" });
    const acceptance = { type: "accept", id: op, proposalId: proposal.id, confirmed: true, acceptanceReference: "Synthetic signed proposal reference", acceptedAt: "2026-11-06", reason: "Record external acceptance" };
    await expect(command(acceptance)).rejects.toMatchObject({ status: 409 });
    await expect(command({ ...acceptance, proposalId: current.id, confirmed: false })).rejects.toMatchObject({ status: 400 });
    const accepted = await Promise.all(Array.from({ length: 6 }, () => command({ ...acceptance, proposalId: current.id })));
    expect(new Set(accepted.map(p => p.id)).size).toBe(1);
    const saved = await db!.select().from(projects).where(eq(projects.opportunityId, op));
    expect(saved).toHaveLength(1);
    expect(saved[0].proposalId).toBe(current.id);
    await expect(command({ type: "issue", id: op, expectedVersion: 2, amountCents: 100, basis: "New reviewed estimate", reason: "Attempt after acceptance" })).rejects.toMatchObject({ status: 409 });
    const row = (await listPipeline(db!, owner)).find(r => r.id === lead.id)!;
    expect(row.source).toBe("Referral"); expect(row.consent).toBe(false); expect(row.projectId).toBe(saved[0].id);
  });
  it("database rejects attempts to alter immutable evidence", async () => {
    await expect(connection!.client`update audit_events set reason = 'tampered' where actor_id = ${owner}`).rejects.toThrow();
    await expect(connection!.client`update proposal_versions set amount_cents = 1 where issued_by = ${owner}`).rejects.toThrow();
  });
});
