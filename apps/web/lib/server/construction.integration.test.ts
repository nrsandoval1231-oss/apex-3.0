import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { closeDatabase, getDatabase, type Database } from "./db";
import { getAuth } from "./auth";
import { mutate, getSnapshot, type Context } from "./operations";
import {
  CONSTRUCTION_TEMPLATES,
  addGate,
  applyConstructionTemplate,
  completeMilestone,
  constructionHooks,
  getConstructionView,
  handleConstruction,
  recordEvidence,
  reopenMilestone,
} from "./construction";
import * as s from "../../../../packages/database/src/schema";
import * as c from "../../../../packages/database/src/schema-construction";

const enabled = !!process.env.DATABASE_URL;
const key = () => crypto.randomUUID();

// The Postgres message is on `cause`; Drizzle wraps it in a "Failed query" error.
async function expectPg(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e as Error & { cause?: Error },
  );
  expect(error, "expected the database to reject this statement").toBeDefined();
  expect(`${error?.cause?.message ?? ""} ${error?.message ?? ""}`).toMatch(
    pattern,
  );
}

describe.skipIf(!enabled)("construction execution on real PostgreSQL", () => {
  let db: Database;
  const tenantId = crypto.randomUUID();
  const otherTenant = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const managerId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const outsiderId = crypto.randomUUID();
  const admin: Context = { tenantId, userId: adminId, role: "admin" };
  const manager: Context = { tenantId, userId: managerId, role: "manager" };
  const member: Context = { tenantId, userId: memberId, role: "member" };
  const outsider: Context = {
    tenantId: otherTenant,
    userId: outsiderId,
    role: "admin",
  };
  let projectId: string;
  let managerCookie = "";
  let memberCookie = "";

  async function newProject(name: string, status = "active") {
    return (await mutate(db, admin, "projects", { name, status })).id;
  }
  async function plan(project: string) {
    await applyConstructionTemplate(db, manager, project, {
      templateKey: "apex-default",
      templateVersion: 1,
    });
    return getConstructionView(db, manager, project);
  }
  /** Records a passing record for every gate of a milestone. */
  async function satisfy(
    view: Awaited<ReturnType<typeof plan>>,
    milestoneId: string,
    ctx: Context = manager,
  ) {
    const milestone = view.milestones.find((m) => m.id === milestoneId)!;
    for (const gate of milestone.gates)
      await recordEvidence(db, ctx, milestoneId, {
        gateId: gate.id,
        evidenceType: gate.evidenceType,
        outcome: "passed",
        description: `Passed: ${gate.label}`,
        reference: "Field note 14",
        idempotencyKey: key(),
      });
  }
  async function cookieFor(userId: string) {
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
    return response.headers.get("set-cookie")?.split(";")[0] ?? "";
  }

  beforeAll(async () => {
    process.env.BETTER_AUTH_URL = "http://localhost:3100";
    process.env.BETTER_AUTH_SECRET =
      "integration-test-secret-at-least-32-characters";
    db = await getDatabase();
    await db.insert(s.tenants).values([
      { id: tenantId, name: "Construction A" },
      { id: otherTenant, name: "Construction B" },
    ]);
    await db.insert(s.user).values(
      [adminId, managerId, memberId, outsiderId].map((id) => ({
        id,
        name: `User ${id.slice(0, 4)}`,
        email: `${id}@example.test`,
      })),
    );
    await db.insert(s.memberships).values([
      { tenantId, userId: adminId, role: "admin" },
      { tenantId, userId: managerId, role: "manager" },
      { tenantId, userId: memberId, role: "member" },
      { tenantId: otherTenant, userId: outsiderId, role: "admin" },
    ]);
    managerCookie = await cookieFor(managerId);
    memberCookie = await cookieFor(memberId);
    projectId = await newProject("Construction project");
  });

  afterAll(async () => {
    if (!db) return;
    await db.transaction(async (tx) => {
      // Evidence is immutable; disposable test data is removed with triggers off.
      await tx.execute(sql`set local session_replication_role = replica`);
      for (const t of [
        c.milestoneTransitions,
        c.milestoneEvidence,
        c.milestoneGates,
        s.activity,
        s.tasks,
        s.milestones,
        c.constructionPhases,
        c.constructionPlans,
        s.projects,
        s.memberships,
        s.customers,
      ])
        await tx
          .delete(t)
          .where(sql`${t.tenantId} in (${tenantId},${otherTenant})`);
      await tx
        .delete(s.session)
        .where(
          sql`${s.session.userId} in (${adminId},${managerId},${memberId},${outsiderId})`,
        );
      await tx
        .delete(s.account)
        .where(
          sql`${s.account.userId} in (${adminId},${managerId},${memberId},${outsiderId})`,
        );
      await tx
        .delete(s.user)
        .where(
          sql`${s.user.id} in (${adminId},${managerId},${memberId},${outsiderId})`,
        );
      await tx
        .delete(s.tenants)
        .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
    });
    await closeDatabase();
  });

  describe("applying the template", () => {
    it("offers only validated, versioned templates and flags the default as unapproved", () => {
      expect(
        CONSTRUCTION_TEMPLATES.map((t) => `${t.key}@${t.version}`),
      ).toEqual(["apex-default@1"]);
      expect(CONSTRUCTION_TEMPLATES[0]!.status).toBe("unapproved_default");
    });
    it("creates ordered phases, milestones and gates once and replays the same request", async () => {
      const view = await plan(projectId);
      expect(view.plan).toMatchObject({
        templateKey: "apex-default",
        templateVersion: 1,
        templateStatus: "unapproved_default",
        appliedBy: managerId,
      });
      expect(view.phases.map((p) => p.sequence)).toEqual([1, 2, 3, 4, 5]);
      expect(view.milestones).toHaveLength(5);
      expect(view.milestones.flatMap((m) => m.gates)).toHaveLength(9);
      expect(view.milestones.every((m) => m.status === "planned")).toBe(true);
      expect(view.milestones.every((m) => m.version === 1)).toBe(true);
      const again = await applyConstructionTemplate(db, manager, projectId, {
        templateKey: "apex-default",
        templateVersion: 1,
      });
      expect(again.replayed).toBe(true);
      expect(
        (await getConstructionView(db, manager, projectId)).milestones,
      ).toHaveLength(5);
      const events = (await getSnapshot(db, admin)).activity.filter(
        (a) =>
          a.projectId === projectId &&
          a.eventType === "construction.plan_applied",
      );
      expect(events).toHaveLength(1);
    });
    it("refuses members, unknown templates, another tenant, and closed-out projects", async () => {
      const fresh = await newProject("Template denials");
      const body = { templateKey: "apex-default", templateVersion: 1 };
      await expect(
        applyConstructionTemplate(db, member, fresh, body),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        applyConstructionTemplate(db, manager, fresh, {
          templateKey: "apex-default",
          templateVersion: 2,
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        applyConstructionTemplate(db, outsider, fresh, body),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        applyConstructionTemplate(db, manager, "not-a-uuid", body),
      ).rejects.toMatchObject({ status: 404 });
      const done = await newProject("Already complete", "complete");
      await expect(
        applyConstructionTemplate(db, manager, done, body),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("lets members read the plan but not another tenant", async () => {
      const view = await getConstructionView(db, member, projectId);
      expect(view.canManage).toBe(false);
      expect(view.milestones).toHaveLength(5);
      await expect(
        getConstructionView(db, outsider, projectId),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("readiness gates and authorized completion", () => {
    let view: Awaited<ReturnType<typeof plan>>;
    beforeAll(async () => {
      projectId = await newProject("Gate project");
      view = await plan(projectId);
    });
    it("rejects completion without the required evidence and names what is missing", async () => {
      const m = view.milestones[0]!;
      const error = await completeMilestone(db, manager, m.id, {
        expectedVersion: 1,
        idempotencyKey: key(),
      }).catch((e) => e);
      expect(error).toMatchObject({ status: 422 });
      expect(error.message).toContain("Layout confirmed with customer");
      expect(error.message).toContain("Excavation inspection passed");
      const after = (await getConstructionView(db, manager, projectId))
        .milestones[0]!;
      expect(after).toMatchObject({ status: "planned", version: 1 });
      expect(after.blockers).toHaveLength(2);
    });
    it("rejects a failed record, and evidence of the wrong type", async () => {
      const m = view.milestones[0]!;
      const [layout, inspection] = m.gates;
      await recordEvidence(db, manager, m.id, {
        gateId: layout!.id,
        evidenceType: "sign_off",
        outcome: "passed",
        description: "Customer signed the layout",
        idempotencyKey: key(),
      });
      await expect(
        recordEvidence(db, manager, m.id, {
          gateId: inspection!.id,
          evidenceType: "photo_reference",
          outcome: "passed",
          description: "Photo is not an inspection",
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        recordEvidence(db, manager, m.id, {
          gateId: inspection!.id,
          evidenceType: "inspection",
          outcome: "noted",
          description: "Not a gate outcome",
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 400 });
      await recordEvidence(db, manager, m.id, {
        gateId: inspection!.id,
        evidenceType: "inspection",
        outcome: "failed",
        description: "Inspector failed the excavation",
        idempotencyKey: key(),
      });
      const failed = await completeMilestone(db, manager, m.id, {
        expectedVersion: 1,
        idempotencyKey: key(),
      }).catch((e) => e);
      expect(failed).toMatchObject({ status: 422 });
      expect(
        (
          await getConstructionView(db, manager, projectId)
        ).milestones[0]!.gates.map((g) => g.state),
      ).toEqual(["met", "failed"]);
    });
    it("supersedes the failed record with a pass, then completes with actor, time and evidence basis", async () => {
      const current = (await getConstructionView(db, manager, projectId))
        .milestones[0]!;
      const inspection = current.gates[1]!;
      // A second record must supersede the current one; stale or missing links are refused.
      await expect(
        recordEvidence(db, manager, current.id, {
          gateId: inspection.id,
          evidenceType: "inspection",
          outcome: "passed",
          description: "Retest passed",
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      await recordEvidence(db, manager, current.id, {
        gateId: inspection.id,
        evidenceType: "inspection",
        outcome: "passed",
        description: "Retest passed",
        supersedesId: inspection.currentEvidenceId,
        idempotencyKey: key(),
      });
      const result = await completeMilestone(db, manager, current.id, {
        expectedVersion: 1,
        idempotencyKey: key(),
      });
      expect(result).toMatchObject({
        status: "complete",
        version: 2,
        replayed: false,
      });
      const done = await getConstructionView(db, manager, projectId);
      const milestone = done.milestones[0]!;
      expect(milestone).toMatchObject({
        status: "complete",
        version: 2,
        completedBy: managerId,
      });
      expect(milestone.completedAt).not.toBeNull();
      const transition = done.transitions.find(
        (t) => t.milestoneId === current.id,
      )!;
      expect(transition).toMatchObject({
        action: "complete",
        actorId: managerId,
        toVersion: 2,
      });
      const [row] = await db
        .select()
        .from(c.milestoneTransitions)
        .where(eq(c.milestoneTransitions.id, transition.id));
      // Basis = the current record of each gate: the sign-off and the passed retest.
      expect(row!.evidenceBasis).toHaveLength(2);
      expect(row!.evidenceBasis).toContain(
        done.evidence.find((e) => e.gateId === inspection.id && e.current)!.id,
      );
      // History is retained, including the failed record the retest superseded.
      expect(
        done.evidence
          .filter((e) => e.gateId === inspection.id)
          .map((e) => [e.outcome, e.current]),
      ).toEqual([
        ["failed", false],
        ["passed", true],
      ]);
    });
    it("denies members every construction command", async () => {
      const m = view.milestones[1]!;
      const gate = m.gates[0]!;
      const evidence = {
        gateId: gate.id,
        evidenceType: gate.evidenceType,
        outcome: "passed",
        description: "Member attempt",
        idempotencyKey: key(),
      };
      for (const attempt of [
        () => recordEvidence(db, member, m.id, evidence),
        () =>
          addGate(db, member, m.id, {
            key: "x",
            label: "X",
            evidenceType: "other",
          }),
        () =>
          completeMilestone(db, member, m.id, {
            expectedVersion: 1,
            idempotencyKey: key(),
          }),
        () =>
          reopenMilestone(db, member, m.id, {
            expectedVersion: 2,
            idempotencyKey: key(),
            reason: "Trying",
          }),
      ])
        await expect(attempt()).rejects.toMatchObject({ status: 403 });
    });
    it("never lets another tenant see or change a milestone", async () => {
      const m = view.milestones[1]!;
      await expect(
        completeMilestone(db, outsider, m.id, {
          expectedVersion: 1,
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        recordEvidence(db, outsider, m.id, {
          evidenceType: "other",
          description: "Cross-tenant",
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 404 });
    });
    it("adds a custom requirement to an incomplete milestone but not a completed one", async () => {
      const open = view.milestones[2]!;
      const added = await addGate(db, manager, open.id, {
        key: "customer-walk",
        label: "Customer walk-through",
        evidenceType: "sign_off",
      });
      expect(added.id).toBeTruthy();
      await expect(
        addGate(db, manager, open.id, {
          key: "customer-walk",
          label: "Again",
          evidenceType: "sign_off",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        addGate(db, manager, view.milestones[0]!.id, {
          key: "late",
          label: "Late",
          evidenceType: "other",
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  describe("stale, duplicate and idempotent completion", () => {
    let milestoneId: string;
    let project: string;
    beforeAll(async () => {
      project = await newProject("Concurrency project");
      const view = await plan(project);
      milestoneId = view.milestones[2]!.id; // one gate
      await satisfy(view, milestoneId);
    });
    it("rejects a stale expected version without changing anything", async () => {
      await expect(
        completeMilestone(db, manager, milestoneId, {
          expectedVersion: 7,
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await getConstructionView(db, manager, project)).milestones[2]!.status,
      ).toBe("planned");
    });
    it("lets exactly one of two concurrent completions win", async () => {
      const results = await Promise.allSettled([
        completeMilestone(db, manager, milestoneId, {
          expectedVersion: 1,
          idempotencyKey: key(),
        }),
        completeMilestone(db, admin, milestoneId, {
          expectedVersion: 1,
          idempotencyKey: key(),
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const failure = results.find(
        (r) => r.status === "rejected",
      ) as PromiseRejectedResult;
      expect(failure.reason).toMatchObject({ status: 409 });
      const done = await getConstructionView(db, manager, project);
      expect(
        done.transitions.filter((t) => t.milestoneId === milestoneId),
      ).toHaveLength(1);
    });
    it("replays a retried command with the same key as a no-op, even after the version moved", async () => {
      const retryKey = key();
      const project2 = await newProject("Retry project");
      const view = await plan(project2);
      const id = view.milestones[2]!.id;
      await satisfy(view, id);
      const first = await completeMilestone(db, manager, id, {
        expectedVersion: 1,
        idempotencyKey: retryKey,
      });
      const events = async () =>
        (await getSnapshot(db, admin)).activity.filter(
          (a) =>
            a.projectId === project2 && a.eventType === "milestone.completed",
        ).length;
      expect(await events()).toBe(1);
      const retry = await completeMilestone(db, manager, id, {
        expectedVersion: 1,
        idempotencyKey: retryKey,
      });
      expect(retry).toMatchObject({
        id: first.id,
        status: "complete",
        version: 2,
        replayed: true,
      });
      expect(await events()).toBe(1);
      // A different, fresh key is a new decision and sees the milestone as already done.
      await expect(
        completeMilestone(db, manager, id, {
          expectedVersion: 2,
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      // The same key cannot be borrowed for a different command or milestone.
      await expect(
        reopenMilestone(db, manager, id, {
          expectedVersion: 2,
          idempotencyKey: retryKey,
          reason: "Reusing a key",
        }),
      ).rejects.toMatchObject({ status: 409 });
      const other = view.milestones[0]!.id;
      await expect(
        completeMilestone(db, manager, other, {
          expectedVersion: 1,
          idempotencyKey: retryKey,
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("replays evidence with the same key and refuses the same key for different evidence", async () => {
      const project3 = await newProject("Evidence retry");
      const view = await plan(project3);
      const m = view.milestones[2]!;
      const gate = m.gates[0]!;
      const body = {
        gateId: gate.id,
        evidenceType: gate.evidenceType,
        outcome: "passed" as const,
        description: "Passed once",
        idempotencyKey: key(),
      };
      const first = await recordEvidence(db, manager, m.id, body);
      const again = await recordEvidence(db, manager, m.id, body);
      expect(again).toMatchObject({ id: first.id, replayed: true });
      const records = (await getConstructionView(db, manager, project3))
        .evidence;
      expect(records).toHaveLength(1);
      await expect(
        recordEvidence(db, manager, m.id, {
          ...body,
          description: "Different text",
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("rolls the whole completion back when any part fails", async () => {
      const project4 = await newProject("Rollback project");
      const view = await plan(project4);
      const id = view.milestones[2]!.id;
      await satisfy(view, id);
      await expect(
        completeMilestone(db, { ...manager, userId: "not-a-member" }, id, {
          expectedVersion: 1,
          idempotencyKey: key(),
        }),
      ).rejects.toThrow();
      expect(
        (await getConstructionView(db, manager, project4)).milestones[2],
      ).toMatchObject({ status: "planned", version: 1, completedBy: null });
    });
  });

  describe("reopening", () => {
    let project: string;
    let milestoneId: string;
    beforeAll(async () => {
      project = await newProject("Reopen project");
      const view = await plan(project);
      milestoneId = view.milestones[2]!.id;
      await satisfy(view, milestoneId);
      await completeMilestone(db, manager, milestoneId, {
        expectedVersion: 1,
        idempotencyKey: key(),
      });
    });
    it("needs a reason, a fresh version and a completed milestone", async () => {
      await expect(
        reopenMilestone(db, manager, milestoneId, {
          expectedVersion: 2,
          idempotencyKey: key(),
          reason: "no",
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        reopenMilestone(db, manager, milestoneId, {
          expectedVersion: 1,
          idempotencyKey: key(),
          reason: "Stale view",
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("is impossible once the billing hook reports an external reference", async () => {
      const original = constructionHooks.milestoneHasExternalReference;
      constructionHooks.milestoneHasExternalReference = async () => true;
      try {
        const error = await reopenMilestone(db, admin, milestoneId, {
          expectedVersion: 2,
          idempotencyKey: key(),
          reason: "Try to unwind billing",
        }).catch((e) => e);
        expect(error).toMatchObject({ status: 409 });
        expect(error.message).toContain(
          "external invoice or payment reference",
        );
      } finally {
        constructionHooks.milestoneHasExternalReference = original;
      }
      expect(
        (await getConstructionView(db, manager, project)).milestones[2]!.status,
      ).toBe("complete");
    });
    it("reopens with an audited reason, keeps all evidence, and allows a corrected completion", async () => {
      const reopenKey = key();
      const result = await reopenMilestone(db, admin, milestoneId, {
        expectedVersion: 2,
        idempotencyKey: reopenKey,
        reason: "Inspector withdrew the approval",
      });
      expect(result).toMatchObject({
        status: "planned",
        version: 3,
        replayed: false,
      });
      expect(
        await reopenMilestone(db, admin, milestoneId, {
          expectedVersion: 2,
          idempotencyKey: reopenKey,
          reason: "Inspector withdrew the approval",
        }),
      ).toMatchObject({ replayed: true });
      const view = await getConstructionView(db, manager, project);
      const m = view.milestones[2]!;
      expect(m).toMatchObject({
        status: "planned",
        version: 3,
        completedBy: null,
        completedAt: null,
      });
      expect(
        view.evidence.filter((e) => e.milestoneId === milestoneId),
      ).toHaveLength(m.gates.length);
      expect(
        view.transitions
          .filter((t) => t.milestoneId === milestoneId)
          .map((t) => [t.action, t.actorId, t.reason]),
      ).toEqual([
        ["complete", managerId, null],
        ["reopen", adminId, "Inspector withdrew the approval"],
      ]);
      const gate = m.gates[0]!;
      await recordEvidence(db, manager, milestoneId, {
        gateId: gate.id,
        evidenceType: gate.evidenceType,
        outcome: "failed",
        description: "Re-inspection failed",
        supersedesId: gate.currentEvidenceId,
        idempotencyKey: key(),
      });
      await expect(
        completeMilestone(db, manager, milestoneId, {
          expectedVersion: 3,
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 422 });
    });
  });

  describe("database protections hold for every writer", () => {
    let project: string;
    let view: Awaited<ReturnType<typeof plan>>;
    let milestoneId: string;
    let gateId: string;
    let evidenceId: string;
    beforeAll(async () => {
      project = await newProject("Direct SQL project");
      view = await plan(project);
      milestoneId = view.milestones[2]!.id;
      gateId = view.milestones[2]!.gates[0]!.id;
      evidenceId = (
        await recordEvidence(db, manager, milestoneId, {
          gateId,
          evidenceType: view.milestones[2]!.gates[0]!.evidenceType,
          outcome: "passed",
          description: "Direct SQL baseline",
          idempotencyKey: key(),
        })
      ).id;
    });
    it("makes evidence, gates, transitions, phases and plans immutable", async () => {
      await completeMilestone(db, manager, milestoneId, {
        expectedVersion: 1,
        idempotencyKey: key(),
      });
      for (const table of [
        "milestone_evidence",
        "milestone_gates",
        "milestone_transitions",
        "construction_phases",
        "construction_plans",
        "activity",
      ]) {
        await expectPg(
          db.execute(sql.raw(`UPDATE ${table} SET tenant_id = tenant_id`)),
          /immutable/i,
        );
        await expectPg(
          db.execute(sql.raw(`DELETE FROM ${table}`)),
          /immutable/i,
        );
        await expectPg(
          db.execute(sql.raw(`TRUNCATE ${table} CASCADE`)),
          /immutable/i,
        );
      }
      await expectPg(
        db.execute(
          sql`UPDATE milestone_evidence SET description = 'edited' WHERE id = ${evidenceId}`,
        ),
        /immutable/i,
      );
    });
    it("refuses evidence and new gates on a completed milestone", async () => {
      await expectPg(
        db.execute(sql`
          INSERT INTO milestone_evidence (id, tenant_id, project_id, milestone_id, evidence_type, outcome, description, recorded_by, idempotency_key)
          VALUES (${crypto.randomUUID()}, ${tenantId}, ${project}, ${milestoneId}, 'other', 'noted', 'late', ${managerId}, ${key()})`),
        /completed milestone/i,
      );
      await expectPg(
        db.execute(sql`
          INSERT INTO milestone_gates (id, tenant_id, project_id, milestone_id, key, label, evidence_type, created_by)
          VALUES (${crypto.randomUUID()}, ${tenantId}, ${project}, ${milestoneId}, 'late', 'Late', 'other', ${managerId})`),
        /not complete/i,
      );
    });
    it("refuses a completed milestone edit, a bare status change, and a completion with unmet gates", async () => {
      await expectPg(
        db.execute(
          sql`UPDATE milestones SET name = 'renamed' WHERE id = ${milestoneId}`,
        ),
        /read-only/i,
      );
      await expectPg(
        db.execute(
          sql`UPDATE milestones SET status = 'planned', completed_at = null WHERE id = ${milestoneId}`,
        ),
        /reopen/i,
      );
      const other = view.milestones[0]!.id;
      await expectPg(
        db.execute(
          sql`UPDATE milestones SET status = 'complete', completed_at = now(), completed_by = ${managerId}, version = 2 WHERE id = ${other}`,
        ),
        /authorized completion action/i,
      );
      // Even with a forged transition row in the same transaction, unmet gates still block.
      await expectPg(
        db.transaction(async (tx) => {
          await tx.insert(c.milestoneTransitions).values({
            id: crypto.randomUUID(),
            tenantId,
            projectId: project,
            milestoneId: other,
            action: "complete",
            fromVersion: 1,
            toVersion: 2,
            actorId: managerId,
            idempotencyKey: key(),
          });
          await tx.execute(
            sql`UPDATE milestones SET status = 'complete', completed_at = now(), completed_by = ${managerId}, version = 2 WHERE id = ${other}`,
          );
        }),
        /gate evidence is missing/i,
      );
      await expectPg(
        db.execute(
          sql`INSERT INTO milestones (id, tenant_id, project_id, name, status, completed_at) VALUES (${crypto.randomUUID()}, ${tenantId}, ${project}, 'Born complete', 'complete', now())`,
        ),
        /created planned/i,
      );
      expect(
        (await getConstructionView(db, manager, project)).milestones.find(
          (m) => m.id === other,
        )!.status,
      ).toBe("planned");
    });
    it("keeps every record on the same project, milestone and tenant", async () => {
      const otherProject = await newProject("Other project, same tenant");
      const otherView = await plan(otherProject);
      const foreignMilestone = otherView.milestones[2]!.id;
      const foreignGate = otherView.milestones[2]!.gates[0]!.id;
      const insertEvidence = (over: Record<string, string | null>) => {
        const v = {
          id: crypto.randomUUID(),
          tenant: tenantId,
          project,
          milestone: view.milestones[3]!.id,
          gate: null as string | null,
          supersedes: null as string | null,
          type: "other",
          outcome: "noted",
          ...over,
        };
        return db.execute(sql`
          INSERT INTO milestone_evidence (id, tenant_id, project_id, milestone_id, gate_id, supersedes_id, evidence_type, outcome, description, recorded_by, idempotency_key)
          VALUES (${v.id}, ${v.tenant}, ${v.project}, ${v.milestone}, ${v.gate}, ${v.supersedes}, ${v.type}, ${v.outcome}, 'direct', ${managerId}, ${key()})`);
      };
      // Milestone from another project in this tenant.
      await expectPg(
        insertEvidence({ milestone: foreignMilestone }),
        /foreign key/i,
      );
      // Right project and milestone, but the gate belongs to another milestone/project.
      await expectPg(
        insertEvidence({
          gate: foreignGate,
          type: "sign_off",
          outcome: "passed",
        }),
        /foreign key/i,
      );
      // Superseding a record that belongs to a different milestone.
      await expectPg(
        insertEvidence({ supersedes: evidenceId }),
        /foreign key/i,
      );
      // Another tenant's id for the same milestone.
      await expectPg(insertEvidence({ tenant: otherTenant }), /foreign key/i);
      // A gate's evidence type must match the gate; one chain per gate.
      const gateMilestone = view.milestones[3]!;
      const g = gateMilestone.gates[0]!;
      await expectPg(
        insertEvidence({
          milestone: gateMilestone.id,
          gate: g.id,
          type: "sign_off",
          outcome: "passed",
        }),
        /must match the gate/i,
      );
      await insertEvidence({
        milestone: gateMilestone.id,
        gate: g.id,
        type: g.evidenceType,
        outcome: "passed",
      });
      await expectPg(
        insertEvidence({
          milestone: gateMilestone.id,
          gate: g.id,
          type: g.evidenceType,
          outcome: "passed",
        }),
        /already has a current record/i,
      );
      // A gate record cannot be a bare "noted"; a noted record cannot name a gate.
      const fresh = view.milestones[1]!;
      await expectPg(
        insertEvidence({
          milestone: fresh.id,
          gate: fresh.gates[0]!.id,
          type: fresh.gates[0]!.evidenceType,
          outcome: "noted",
        }),
        /gate_outcome|violates check/i,
      );
    });
    it("accepts reference text but refuses links in evidence", async () => {
      await expect(
        recordEvidence(db, manager, view.milestones[4]!.id, {
          evidenceType: "photo_reference",
          description: "Photo log",
          reference: "https://example.test/photo.jpg",
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 400 });
      const ok = await recordEvidence(db, manager, view.milestones[4]!.id, {
        evidenceType: "photo_reference",
        description: "Photo log",
        reference: "Roll 4, frames 12-19",
        idempotencyKey: key(),
      });
      expect(ok.replayed).toBe(false);
    });
    it("cannot close a project outside confirmed closeout, and a closed project stays read-only", async () => {
      const p = await newProject("No closing yet");
      await expectPg(
        db.execute(sql`UPDATE projects SET status = 'closed' WHERE id = ${p}`),
        /confirmed closeout/i,
      );
      await expect(
        mutate(db, admin, "projects", { status: "closed" }, p),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe("existing project operations stay coherent", () => {
    it("routes milestone status through construction actions only", async () => {
      const p = await newProject("Generic path project");
      const id = (
        await mutate(db, admin, "milestones", {
          projectId: p,
          name: "Plain milestone",
        })
      ).id;
      await expect(
        mutate(db, admin, "milestones", {
          projectId: p,
          name: "Born complete",
          status: "complete",
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        mutate(db, admin, "milestones", { status: "complete" }, id),
      ).rejects.toMatchObject({ status: 400 });
      // Unchanged status and ordinary edits still work, and a plain milestone has no gates.
      await mutate(
        db,
        admin,
        "milestones",
        { name: "Renamed", plannedDate: "2026-12-01" },
        id,
      );
      await mutate(db, admin, "milestones", { status: "planned" }, id);
      const done = await completeMilestone(db, manager, id, {
        expectedVersion: 1,
        idempotencyKey: key(),
      });
      expect(done.status).toBe("complete");
      await expect(
        mutate(
          db,
          admin,
          "milestones",
          { name: "Edited after completion" },
          id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await getSnapshot(db, admin)).milestones.find((m) => m.id === id),
      ).toMatchObject({
        status: "complete",
        version: 2,
        completedBy: managerId,
        phaseId: null,
      });
    });
    it("does not let a project complete while construction milestones are open, then makes it read-only", async () => {
      const p = await newProject("Completion project");
      const view = await plan(p);
      await expect(
        mutate(db, admin, "projects", { status: "complete" }, p),
      ).rejects.toMatchObject({ status: 409 });
      await expectPg(
        db.execute(
          sql`UPDATE projects SET status = 'complete' WHERE id = ${p}`,
        ),
        /construction milestones are incomplete/i,
      );
      for (const m of view.milestones) {
        await satisfy(view, m.id);
        await completeMilestone(db, manager, m.id, {
          expectedVersion: 1,
          idempotencyKey: key(),
        });
      }
      await mutate(db, admin, "projects", { status: "complete" }, p);
      const after = await getConstructionView(db, manager, p);
      expect(after.writable).toBe(false);
      await expect(
        reopenMilestone(db, admin, view.milestones[0]!.id, {
          expectedVersion: 2,
          idempotencyKey: key(),
          reason: "Too late",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        recordEvidence(db, manager, view.milestones[0]!.id, {
          evidenceType: "other",
          description: "Late note",
          idempotencyKey: key(),
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("keeps the shared snapshot readable and tenant-scoped with the new milestone fields", async () => {
      const snap = await getSnapshot(db, outsider);
      expect(snap.milestones).toEqual([]);
      const mine = await getSnapshot(db, member);
      expect(mine.milestones.length).toBeGreaterThan(0);
      expect(mine.milestones[0]).toHaveProperty("version");
    });
  });

  describe("HTTP routes", () => {
    const post = (
      path: string,
      route: Parameters<typeof handleConstruction>[1],
      id: string,
      body: unknown,
      cookie = managerCookie,
      origin = "http://localhost:3100",
    ) =>
      handleConstruction(
        new Request(`http://localhost:3100${path}`, {
          method: "POST",
          headers: { cookie, origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        route,
        id,
      );
    it("requires a session, the configured origin and a manager", async () => {
      const p = await newProject("HTTP project");
      const view = await plan(p);
      const id = view.milestones[2]!.id;
      const body = { expectedVersion: 1, idempotencyKey: key() };
      expect(
        (
          await handleConstruction(
            new Request("http://localhost:3100/x"),
            "view",
            p,
          )
        ).status,
      ).toBe(401);
      expect((await post("/x", "complete", id, body, "")).status).toBe(401);
      expect(
        (
          await post(
            "/x",
            "complete",
            id,
            body,
            managerCookie,
            "https://evil.example",
          )
        ).status,
      ).toBe(403);
      expect(
        (await post("/x", "complete", id, body, memberCookie)).status,
      ).toBe(403);
      const missing = await post("/x", "complete", id, body);
      expect(missing.status).toBe(422);
      expect((await missing.json()).details.unmet).toHaveLength(1);
      await satisfy(view, id);
      const ok = await post("/x", "complete", id, body);
      expect(ok.status).toBe(201);
      const retry = await post("/x", "complete", id, body);
      expect(retry.status).toBe(200);
      expect((await retry.json()).replayed).toBe(true);
      const read = await handleConstruction(
        new Request("http://localhost:3100/x", {
          headers: { cookie: memberCookie },
        }),
        "view",
        p,
      );
      expect(read.status).toBe(200);
      expect(read.headers.get("cache-control")).toContain("no-store");
      expect((await read.json()).milestones[2].status).toBe("complete");
    });
    it("reports invalid bodies as 400 and never leaks internals", async () => {
      const response = await post("/x", "evidence", crypto.randomUUID(), {
        nope: true,
      });
      expect(response.status).toBe(400);
      const bad = await handleConstruction(
        new Request("http://localhost:3100/x", {
          method: "POST",
          headers: { cookie: managerCookie, origin: "http://localhost:3100" },
          body: "{not json",
        }),
        "complete",
        crypto.randomUUID(),
      );
      expect(bad.status).toBe(400);
    });
  });

  it("keeps tenant data separated at the table level", async () => {
    const mine = await db
      .select({ id: c.milestoneEvidence.id })
      .from(c.milestoneEvidence)
      .where(and(eq(c.milestoneEvidence.tenantId, otherTenant)));
    expect(mine).toEqual([]);
  });
});
