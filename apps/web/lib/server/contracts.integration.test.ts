import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as c from "../../../../packages/database/src/schema-contracts";
import { closeDatabase, getDatabase, type Database } from "./db";
import {
  customerProposalAction,
  generateProposal,
  getProposal,
  proposalAction,
} from "./proposals";
import {
  contractErrorResponse,
  createChangeOrder,
  decideChangeOrder,
  findContract,
  getContract,
  recordContractAcceptance,
  transitionJob,
} from "./contracts";
import { memoryArtifactStorage } from "./artifact-storage";
import { setArtifactStorageForTests } from "./artifact-storage-runtime";
import { mutate, type Context } from "./operations";
import { mutateLead } from "./crm";
import { verifiedManual } from "../../tests/proposal-fixtures";

/** Messages of a rejected statement, including drizzle's wrapped driver error, or null when it succeeded. */
async function rejection(query: PromiseLike<unknown>) {
  try {
    await query;
  } catch (error) {
    let text = "";
    for (
      let e: unknown = error;
      e instanceof Error;
      e = (e as { cause?: unknown }).cause
    )
      text += `${e.message}\n`;
    return text;
  }
  return null;
}
async function rejects(query: PromiseLike<unknown>, pattern: RegExp) {
  const text = await rejection(query);
  expect(text, "statement should be rejected").not.toBeNull();
  expect(text).toMatch(pattern);
}

describe.skipIf(!process.env.DATABASE_URL)(
  "Contract acceptance creates exactly one linked job and project",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      adminId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      otherManagerId = crypto.randomUUID();
    const customerId = crypto.randomUUID(),
      otherCustomerId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const admin: Context = { tenantId, userId: adminId, role: "admin" };
    const member: Context = { tenantId, userId: memberId, role: "member" };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };
    const storage = memoryArtifactStorage();
    const saved = {
      share: process.env.PROPOSAL_SHARE_SECRET,
      auth: process.env.BETTER_AUTH_SECRET,
    };
    const today = new Date().toISOString().slice(0, 10);
    let leadCounter = 0;

    async function newLead(stage = "proposal") {
      const id = crypto.randomUUID();
      leadCounter += 1;
      await db.insert(s.leads).values({
        id,
        tenantId,
        customerId,
        name: `Fictional contract lead ${leadCounter}`,
        email: `contract-${leadCounter}-${id}@example.test`,
        division: "designer-pools",
        serviceInterest: "Pool and spa",
        details: "Independent contract fixture",
        source: "test",
        stage,
        ownerId: managerId,
      });
      return id;
    }
    async function approvedProposal(opportunityId?: string) {
      const lead = opportunityId ?? (await newLead());
      const created = await generateProposal(db, manager, {
        opportunityId: lead,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual: verifiedManual(),
      });
      // Separation of duties: the manager submits, a different person (the admin) approves.
      for (const [who, action] of [
        [manager, "submit"],
        [admin, "approve"],
      ] as const)
        await proposalAction(db, who, created.id, {
          action,
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
      const detail = await getProposal(db, manager, created.id);
      return {
        opportunityId: lead,
        proposalId: created.id,
        versionId: created.versionId,
        contentHash: created.contentHash,
        lockVersion: detail.lockVersion,
      };
    }
    type Approved = Awaited<ReturnType<typeof approvedProposal>>;
    const input = (target: Approved, over: Record<string, unknown> = {}) => ({
      versionId: target.versionId,
      contentHash: target.contentHash,
      expectedLockVersion: target.lockVersion,
      signerName: "Fictional Homeowner",
      signerRole: "owner",
      method: "wet-signature",
      executedOn: today,
      documentReference: "Binder 4, tab 2",
      idempotencyKey: crypto.randomUUID(),
      ...over,
    });
    const accept = (
      target: Approved,
      over: Record<string, unknown> = {},
      who: Context = manager,
    ) =>
      recordContractAcceptance(db, who, target.proposalId, input(target, over));
    async function counts(proposalId: string) {
      const one = async (query: PromiseLike<{ n: number }[]>) =>
        (await query)[0].n;
      return {
        contracts: await one(
          db
            .select({ n: sql<number>`count(*)::int` })
            .from(c.contracts)
            .where(eq(c.contracts.proposalId, proposalId)),
        ),
        jobs: await one(
          db
            .select({ n: sql<number>`count(*)::int` })
            .from(c.jobs)
            .innerJoin(
              c.contracts,
              and(
                eq(c.contracts.tenantId, c.jobs.tenantId),
                eq(c.contracts.id, c.jobs.contractId),
              ),
            )
            .where(eq(c.contracts.proposalId, proposalId)),
        ),
        acceptances: await one(
          db
            .select({ n: sql<number>`count(*)::int` })
            .from(c.contractAcceptances)
            .innerJoin(
              c.contracts,
              and(
                eq(c.contracts.tenantId, c.contractAcceptances.tenantId),
                eq(c.contracts.id, c.contractAcceptances.contractId),
              ),
            )
            .where(eq(c.contracts.proposalId, proposalId)),
        ),
      };
    }
    const tenantProjectCount = async () =>
      (
        await db
          .select({ n: sql<number>`count(*)::int` })
          .from(s.projects)
          .where(eq(s.projects.tenantId, tenantId))
      )[0].n;

    beforeAll(async () => {
      process.env.PROPOSAL_SHARE_SECRET =
        "contract-share-test-secret-0123456789ab";
      process.env.BETTER_AUTH_SECRET =
        "session-secret-session-secret-0123456789";
      setArtifactStorageForTests(storage);
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Contract conversion" },
        { id: otherTenant, name: "Other contract conversion" },
      ]);
      await db.insert(s.user).values(
        [
          [managerId, "Contract Manager"],
          [adminId, "Contract Admin"],
          [memberId, "Contract Member"],
          [otherManagerId, "Other Manager"],
        ].map(([id, name]) => ({
          id,
          name,
          email: `${id}@example.test`,
        })),
      );
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: adminId, role: "admin" },
        { tenantId, userId: memberId, role: "member" },
        { tenantId: otherTenant, userId: otherManagerId, role: "manager" },
      ]);
      await db.insert(s.customers).values([
        { id: customerId, tenantId, name: "Fictional contracted homeowner" },
        { id: otherCustomerId, tenantId: otherTenant, name: "Other homeowner" },
      ]);
    });
    afterAll(async () => {
      setArtifactStorageForTests(undefined);
      for (const [name, value] of [
        ["PROPOSAL_SHARE_SECRET", saved.share],
        ["BETTER_AUTH_SECRET", saved.auth],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await db.execute(
        sql`drop trigger if exists test_fail_job_insert on jobs`,
      );
      await db.execute(sql`drop function if exists test_fail_job_insert()`);
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        const both = sql`in (${tenantId},${otherTenant})`;
        for (const table of [
          c.changeOrders,
          c.contractAcceptances,
          c.jobs,
          c.contracts,
          p.proposalEvents,
          p.proposalArtifacts,
          p.proposalGenerationRequests,
          p.proposalShareGrants,
          p.proposalVersions,
          p.proposals,
          s.activity,
          s.projects,
          s.leadActivities,
          s.leads,
          s.customers,
          s.memberships,
        ])
          await tx.delete(table).where(sql`${table.tenantId} ${both}`);
        await tx
          .delete(s.user)
          .where(
            sql`${s.user.id} in (${managerId},${adminId},${memberId},${otherManagerId})`,
          );
        await tx.delete(s.tenants).where(sql`${s.tenants.id} ${both}`);
      });
      await closeDatabase();
    });

    it("records acceptance: one contract, acceptance, job and project linked to the exact version, with the opportunity won and the proposal terminal", async () => {
      const target = await approvedProposal();
      const projectsBefore = await tenantProjectCount();
      const result = await accept(target);
      expect(result.replayed).toBe(false);
      expect(result.contract).toMatchObject({
        status: "executed",
        currency: "USD",
        totalMinor: 143000,
        adjustedTotalMinor: 143000,
      });
      expect(result.pinnedVersion).toMatchObject({
        proposalId: target.proposalId,
        versionId: target.versionId,
        version: 1,
        contentHash: target.contentHash,
      });
      expect(result.acceptance).toMatchObject({
        signerName: "Fictional Homeowner",
        signerRole: "owner",
        method: "wet-signature",
        executedOn: today,
        documentReference: "Binder 4, tab 2",
        recordedBy: managerId,
        recordedByName: "Contract Manager",
      });
      expect(result.job).toMatchObject({ status: "contracted" });
      expect(result.job!.jobNumber).toMatch(/^JB-[0-9A-F]{10}$/);
      expect(result.contract.contractNumber).toMatch(/^CT-[0-9A-F]{10}$/);
      expect(await tenantProjectCount()).toBe(projectsBefore + 1);
      // The project inherits identity from canonical records; nothing is retyped.
      const [project] = await db
        .select()
        .from(s.projects)
        .where(eq(s.projects.id, result.project!.id));
      expect(project).toMatchObject({
        customerId,
        division: "designer-pools",
        status: "planned",
        managerId,
        name: expect.stringContaining("Fictional contracted homeowner"),
      });
      expect(project.description).toContain(result.contract.contractNumber);
      const [proposal] = await db
        .select()
        .from(p.proposals)
        .where(eq(p.proposals.id, target.proposalId));
      expect(proposal.status).toBe("contracted");
      expect(proposal.lockVersion).toBe(target.lockVersion + 1);
      const [lead] = await db
        .select()
        .from(s.leads)
        .where(eq(s.leads.id, target.opportunityId));
      expect(lead.stage).toBe("won");
      const events = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.proposalId, target.proposalId),
            eq(p.proposalEvents.eventType, "contracted"),
          ),
        );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        actorId: managerId,
        toState: "contracted",
      });
      const leadActivity = await db
        .select()
        .from(s.leadActivities)
        .where(
          and(
            eq(s.leadActivities.leadId, target.opportunityId),
            eq(s.leadActivities.eventType, "lead.won"),
          ),
        );
      expect(leadActivity).toHaveLength(1);
      const activity = await db
        .select()
        .from(s.activity)
        .where(eq(s.activity.projectId, result.project!.id));
      expect(activity.map((a) => a.eventType)).toEqual([
        "project.created_from_contract",
      ]);
      expect(await counts(target.proposalId)).toEqual({
        contracts: 1,
        jobs: 1,
        acceptances: 1,
      });
      // Both-way lookups resolve the same records.
      for (const lookup of [
        { proposalId: target.proposalId },
        { projectId: result.project!.id },
        { opportunityId: target.opportunityId },
      ]) {
        const found = await findContract(db, manager, lookup);
        expect(found.contract?.contract.id).toBe(result.contract.id);
        expect(found.contract?.job?.id).toBe(result.job!.id);
      }
      expect(
        (await getContract(db, admin, result.contract.id)).project?.id,
      ).toBe(result.project!.id);
      // The proposal is read-only afterwards: no revision, no workflow action.
      await expect(
        generateProposal(db, manager, {
          opportunityId: target.opportunityId,
          proposalId: target.proposalId,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          manual: verifiedManual(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        proposalAction(db, manager, target.proposalId, {
          action: "expire",
          versionId: target.versionId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("denies members and other tenants, creating nothing", async () => {
      const target = await approvedProposal();
      await expect(accept(target, {}, member)).rejects.toMatchObject({
        status: 403,
      });
      await expect(accept(target, {}, outsider)).rejects.toMatchObject({
        status: 404,
      });
      expect(await counts(target.proposalId)).toEqual({
        contracts: 0,
        jobs: 0,
        acceptances: 0,
      });
      const done = await accept(target, {}, admin);
      await expect(
        getContract(db, member, done.contract.id),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        getContract(db, outsider, done.contract.id),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        findContract(db, outsider, { proposalId: target.proposalId }),
      ).resolves.toEqual({ contract: null });
      await expect(
        findContract(db, member, { proposalId: target.proposalId }),
      ).rejects.toMatchObject({ status: 403 });
      const response = contractErrorResponse(
        await accept(target, {}, member).catch((e) => e),
      );
      expect(response.status).toBe(403);
    });

    it("rejects the wrong version, a wrong hash and a stale proposal with 409, creating nothing", async () => {
      const target = await approvedProposal();
      const other = await approvedProposal();
      await expect(
        accept(target, { versionId: other.versionId }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        accept(target, { contentHash: "0".repeat(64) }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        accept(target, { expectedLockVersion: target.lockVersion + 7 }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        accept(target, { contentHash: "not-a-hash" }),
      ).rejects.toMatchObject({ status: 422 });
      await expect(
        accept(target, { executedOn: "2099-01-01" }),
      ).rejects.toMatchObject({ status: 422 });
      await expect(accept(target, { signerName: " " })).rejects.toMatchObject({
        status: 422,
      });
      await expect(accept(target, { unexpected: true })).rejects.toMatchObject({
        status: 422,
      });
      expect(await counts(target.proposalId)).toEqual({
        contracts: 0,
        jobs: 0,
        acceptances: 0,
      });
      expect(await counts(other.proposalId)).toEqual({
        contracts: 0,
        jobs: 0,
        acceptances: 0,
      });
    });

    it("refuses a superseded version after a revision, and unapproved or customer-declined proposals", async () => {
      const target = await approvedProposal();
      const revised = await generateProposal(db, manager, {
        opportunityId: target.opportunityId,
        proposalId: target.proposalId,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        manual: verifiedManual(),
      });
      await expect(accept(target)).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(/superseded/),
      });
      // The new version is still a draft: not contractable until approved.
      await expect(
        accept(target, {
          versionId: revised.versionId,
          contentHash: revised.contentHash,
          expectedLockVersion: undefined,
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await counts(target.proposalId)).toMatchObject({ contracts: 0 });

      const declined = await approvedProposal();
      const share = await proposalAction(db, manager, declined.proposalId, {
        action: "share",
        versionId: declined.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const token = share.reviewUrl!.split("/").pop()!;
      await customerProposalAction(db, token, {
        action: "decline",
        idempotencyKey: crypto.randomUUID(),
      });
      await expect(accept(declined)).rejects.toMatchObject({ status: 409 });
    });

    it("contracts from a customer acknowledgment or without one, and ends the customer review link", async () => {
      const acknowledged = await approvedProposal();
      const share = await proposalAction(db, manager, acknowledged.proposalId, {
        action: "share",
        versionId: acknowledged.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const token = share.reviewUrl!.split("/").pop()!;
      await customerProposalAction(db, token, {
        action: "acknowledge",
        idempotencyKey: crypto.randomUUID(),
      });
      const detail = await getProposal(db, manager, acknowledged.proposalId);
      expect(detail.status).toBe("accepted");
      const result = await accept({
        ...acknowledged,
        lockVersion: detail.lockVersion,
      });
      expect(result.proposal?.status).toBe("contracted");
      await expect(
        getProposal(db, manager, acknowledged.proposalId),
      ).resolves.toMatchObject({ status: "contracted" });
      // The private link is revoked; the customer cannot respond to a contracted proposal.
      await expect(
        customerProposalAction(db, token, {
          action: "comment",
          message: "hello",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 410 });
    });

    it("is idempotent: the same key, or the same evidence under a new key, returns the same job and project", async () => {
      const target = await approvedProposal();
      const key = crypto.randomUUID();
      const first = await accept(target, { idempotencyKey: key });
      expect(first.replayed).toBe(false);
      const sameKey = await accept(target, { idempotencyKey: key });
      expect(sameKey.replayed).toBe(true);
      const newKey = await accept(target, {
        idempotencyKey: crypto.randomUUID(),
        // The retry carries a stale lock; the replay is recognised before staleness.
        expectedLockVersion: target.lockVersion,
      });
      expect(newKey.replayed).toBe(true);
      for (const again of [sameKey, newKey]) {
        expect(again.job!.id).toBe(first.job!.id);
        expect(again.project!.id).toBe(first.project!.id);
        expect(again.contract.id).toBe(first.contract.id);
      }
      expect(await counts(target.proposalId)).toEqual({
        contracts: 1,
        jobs: 1,
        acceptances: 1,
      });
      // Different evidence, or a key used for other evidence, is a conflict - evidence is immutable.
      await expect(
        accept(target, { signerName: "Someone Else" }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        accept(target, { idempotencyKey: key, signerName: "Someone Else" }),
      ).rejects.toMatchObject({ status: 409 });
      const another = await approvedProposal();
      await expect(
        accept(another, { idempotencyKey: key }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await counts(another.proposalId)).toMatchObject({ contracts: 0 });
    });

    it("yields exactly one job and one project when the same acceptance is submitted concurrently", async () => {
      const target = await approvedProposal();
      const projectsBefore = await tenantProjectCount();
      const sharedKey = crypto.randomUUID();
      const attempts = Array.from({ length: 12 }, (_, index) =>
        accept(target, {
          idempotencyKey: index % 2 ? sharedKey : crypto.randomUUID(),
        }),
      );
      const results = await Promise.all(attempts);
      expect(new Set(results.map((r) => r.job!.id)).size).toBe(1);
      expect(new Set(results.map((r) => r.project!.id)).size).toBe(1);
      expect(new Set(results.map((r) => r.contract.id)).size).toBe(1);
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      expect(await counts(target.proposalId)).toEqual({
        contracts: 1,
        jobs: 1,
        acceptances: 1,
      });
      expect(await tenantProjectCount()).toBe(projectsBefore + 1);
      const events = await db
        .select()
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.proposalId, target.proposalId),
            eq(p.proposalEvents.eventType, "contracted"),
          ),
        );
      expect(events).toHaveLength(1);
    });

    it("lets exactly one of several concurrent conflicting acceptances win, and the rest fail with 409", async () => {
      const target = await approvedProposal();
      const projectsBefore = await tenantProjectCount();
      const settled = await Promise.allSettled(
        Array.from({ length: 8 }, (_, index) =>
          accept(target, { signerName: `Signer ${index}` }),
        ),
      );
      const won = settled.filter((r) => r.status === "fulfilled");
      const lost = settled.filter((r) => r.status === "rejected");
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(7);
      for (const loss of lost)
        expect((loss as PromiseRejectedResult).reason).toMatchObject({
          status: 409,
        });
      expect(await counts(target.proposalId)).toEqual({
        contracts: 1,
        jobs: 1,
        acceptances: 1,
      });
      expect(await tenantProjectCount()).toBe(projectsBefore + 1);
    });

    it("allows one live contract per opportunity even across competing proposals", async () => {
      const lead = await newLead();
      const first = await approvedProposal(lead);
      const second = await approvedProposal(lead);
      const projectsBefore = await tenantProjectCount();
      const settled = await Promise.allSettled([accept(first), accept(second)]);
      expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const loser = settled.find((r) => r.status === "rejected") as
        PromiseRejectedResult | undefined;
      expect(loser?.reason).toMatchObject({ status: 409 });
      expect(await tenantProjectCount()).toBe(projectsBefore + 1);
      const rows = await db
        .select()
        .from(c.contracts)
        .where(eq(c.contracts.opportunityId, lead));
      expect(rows).toHaveLength(1);
    });

    it("rolls everything back when any step fails, then succeeds on retry", async () => {
      const target = await approvedProposal();
      const projectsBefore = await tenantProjectCount();
      await db.execute(
        sql.raw(`
        create function test_fail_job_insert() returns trigger language plpgsql as $$
        begin
          if new.tenant_id = '${tenantId}' then raise exception 'simulated failure after the project, contract and acceptance were written'; end if;
          return new;
        end; $$`),
      );
      await db.execute(
        sql`create trigger test_fail_job_insert before insert on jobs for each row execute function test_fail_job_insert()`,
      );
      try {
        await expect(accept(target)).rejects.toThrow();
      } finally {
        await db.execute(sql`drop trigger test_fail_job_insert on jobs`);
        await db.execute(sql`drop function test_fail_job_insert()`);
      }
      expect(await counts(target.proposalId)).toEqual({
        contracts: 0,
        jobs: 0,
        acceptances: 0,
      });
      expect(await tenantProjectCount()).toBe(projectsBefore);
      const [proposal] = await db
        .select()
        .from(p.proposals)
        .where(eq(p.proposals.id, target.proposalId));
      expect(proposal.status).toBe("approved");
      expect(proposal.lockVersion).toBe(target.lockVersion);
      const [lead] = await db
        .select()
        .from(s.leads)
        .where(eq(s.leads.id, target.opportunityId));
      expect(lead.stage).toBe("proposal");
      const retry = await accept(target);
      expect(retry.replayed).toBe(false);
      expect(await counts(target.proposalId)).toMatchObject({ jobs: 1 });
    });

    it("refuses an opportunity that is lost and keeps it won when already won", async () => {
      const lost = await approvedProposal(await newLead("lost"));
      await expect(accept(lost)).rejects.toMatchObject({ status: 409 });
      const won = await approvedProposal(await newLead("won"));
      const result = await accept(won);
      expect(result.opportunity?.stage).toBe("won");
      const activities = await db
        .select()
        .from(s.leadActivities)
        .where(
          and(
            eq(s.leadActivities.leadId, won.opportunityId),
            eq(s.leadActivities.eventType, "lead.won"),
          ),
        );
      expect(activities).toHaveLength(0);
    });

    it("contracts a priced preliminary version and records its readiness, but never an unpriced one", async () => {
      const full = verifiedManual();
      const partial = {
        sourceReference: full.sourceReference,
        verified: true as const,
        scope: full.scope,
        financial: full.financial,
        expiresAt: full.expiresAt,
      };
      const lead = await newLead();
      const created = await generateProposal(db, manager, {
        opportunityId: lead,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        manual: partial,
      });
      expect(created.readiness).toBe("Preliminary");
      for (const [who, action] of [
        [manager, "submit"],
        [admin, "approve"],
      ] as const)
        await proposalAction(db, who, created.id, {
          action,
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
      const preliminary: Approved = {
        opportunityId: lead,
        proposalId: created.id,
        versionId: created.versionId,
        contentHash: created.contentHash,
        lockVersion: (await getProposal(db, manager, created.id)).lockVersion,
      };
      const done = await accept(preliminary);
      expect(done.contract).toMatchObject({
        readiness: "preliminary",
        totalMinor: 143000,
      });
      expect(done.replayed).toBe(false);

      // No pricing at all: approved, but there is nothing to contract.
      const unpricedLead = await newLead();
      const unpriced = await generateProposal(db, manager, {
        opportunityId: unpricedLead,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
      });
      for (const [who, action] of [
        [manager, "submit"],
        [admin, "approve"],
      ] as const)
        await proposalAction(db, who, unpriced.id, {
          action,
          versionId: unpriced.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
      const target: Approved = {
        opportunityId: unpricedLead,
        proposalId: unpriced.id,
        versionId: unpriced.versionId,
        contentHash: unpriced.contentHash,
        lockVersion: (await getProposal(db, manager, unpriced.id)).lockVersion,
      };
      await expect(accept(target)).rejects.toMatchObject({
        status: 422,
        message: expect.stringMatching(/Pricing is unavailable/),
      });
      expect(await counts(unpriced.id)).toMatchObject({ contracts: 0 });
    });

    describe("separation of duties on proposal approval", () => {
      const draftFor = async (who: Context) => {
        const created = await generateProposal(db, who, {
          opportunityId: await newLead(),
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          manual: verifiedManual(),
        });
        await proposalAction(db, who, created.id, {
          action: "submit",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        return created;
      };
      const approve = (
        who: Context,
        created: Awaited<ReturnType<typeof draftFor>>,
        extra: Record<string, unknown> = {},
      ) =>
        proposalAction(db, who, created.id, {
          action: "approve",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
          ...extra,
        });
      const approvedEvents = (id: string) =>
        db
          .select()
          .from(p.proposalEvents)
          .where(
            and(
              eq(p.proposalEvents.proposalId, id),
              eq(p.proposalEvents.eventType, "approved"),
            ),
          );

      it("never lets a manager approve a version they authored or submitted", async () => {
        const created = await draftFor(manager);
        await expect(approve(manager, created)).rejects.toMatchObject({
          status: 403,
        });
        await expect(
          approve(manager, created, { selfApproval: true }),
        ).rejects.toMatchObject({ status: 403 });
        expect(await approvedEvents(created.id)).toHaveLength(0);
        // A different person approves; no exception is recorded.
        await expect(approve(admin, created)).resolves.toMatchObject({
          status: "approved",
        });
        const [event] = await approvedEvents(created.id);
        expect(event.actorId).toBe(adminId);
        expect(event.payload.selfApproved).toBeUndefined();
      });

      it("lets an administrator approve only their own version, as a recorded owner exception", async () => {
        const created = await draftFor(admin);
        await expect(approve(admin, created)).rejects.toMatchObject({
          status: 403,
          message: expect.stringMatching(/owner exception/),
        });
        await expect(
          approve(admin, created, { selfApproval: true }),
        ).resolves.toMatchObject({ status: "approved" });
        const [event] = await approvedEvents(created.id);
        expect(event.payload.selfApproved).toBe(true);
        // The exception cannot be claimed on someone else's version.
        const others = await draftFor(manager);
        await expect(
          approve(admin, others, { selfApproval: true }),
        ).rejects.toMatchObject({ status: 400 });
      });

      it("also blocks the submitter when someone else authored the version", async () => {
        const created = await generateProposal(db, manager, {
          opportunityId: await newLead(),
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          manual: verifiedManual(),
        });
        await proposalAction(db, admin, created.id, {
          action: "submit",
          versionId: created.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        await expect(approve(admin, created)).rejects.toMatchObject({
          status: 403,
        });
        await expect(approve(manager, created)).rejects.toMatchObject({
          status: 403,
        });
        await expect(
          approve(admin, created, { selfApproval: true }),
        ).resolves.toMatchObject({ status: "approved" });
      });

      it("is enforced by the database for every writer", async () => {
        const created = await draftFor(manager);
        const event = (actorId: string, payload: Record<string, unknown>) =>
          db.insert(p.proposalEvents).values({
            id: crypto.randomUUID(),
            tenantId,
            proposalId: created.id,
            versionId: created.versionId,
            actorId,
            eventType: "approved",
            fromState: "internal-review",
            toState: "approved",
            payload,
            idempotencyKey: crypto.randomUUID(),
            requestHash: "b".repeat(64),
          });
        await rejects(event(managerId, {}), /own author or submitter/);
        await rejects(
          event(managerId, { selfApproved: true }),
          /own author or submitter/,
        );
        await rejects(
          event(adminId, { selfApproved: true }),
          /applies only to an approval of the approver's own/,
        );
        expect(await approvedEvents(created.id)).toHaveLength(0);
      });
    });

    describe("database-enforced evidence", () => {
      let target: Approved;
      let done: Awaited<ReturnType<typeof accept>>;
      beforeAll(async () => {
        target = await approvedProposal();
        done = await accept(target);
      });
      const contractId = () => done.contract.id;

      it("rejects UPDATE, DELETE and TRUNCATE of accepted contract evidence", async () => {
        await rejects(
          db.execute(
            sql`update contract_acceptances set signer_name = 'Forged' where contract_id = ${contractId()}`,
          ),
          /immutable/i,
        );
        await rejects(
          db.execute(
            sql`delete from contract_acceptances where contract_id = ${contractId()}`,
          ),
          /immutable/i,
        );
        await rejects(
          db.execute(sql`truncate contract_acceptances cascade`),
          /immutable/i,
        );
        await rejects(
          db.execute(sql`delete from contracts where id = ${contractId()}`),
          /immutable/i,
        );
        await rejects(
          db.execute(sql`truncate contracts cascade`),
          /immutable/i,
        );
        await rejects(
          db.execute(sql`delete from jobs where id = ${done.job!.id}`),
          /immutable/i,
        );
        await rejects(db.execute(sql`truncate jobs cascade`), /immutable/i);
        for (const change of [
          sql`total_minor = 1`,
          sql`proposal_content_hash = ${"9".repeat(64)}`,
          sql`contract_number = 'CT-FORGED'`,
          sql`customer_id = gen_random_uuid()`,
          sql`proposal_version_id = gen_random_uuid()`,
        ])
          await rejects(
            db.execute(
              sql`update contracts set ${change}, lock_version = lock_version + 1 where id = ${contractId()}`,
            ),
            /immutable|foreign key|violates/i,
          );
        // The pinned proposal version stays immutable (existing control).
        await rejects(
          db.execute(
            sql`update proposal_versions set content_hash = ${"8".repeat(64)} where id = ${target.versionId}`,
          ),
          /immutable/i,
        );
      });

      it("allows only a legal contract and job lifecycle, with the lock", async () => {
        await rejects(
          db.execute(
            sql`update contracts set status = 'completed' where id = ${contractId()}`,
          ),
          /immutable|lock/i,
        );
        await rejects(
          db.execute(
            sql`update jobs set status = 'completed', lock_version = lock_version + 1 where id = ${done.job!.id}`,
          ),
          /Illegal job status transition/,
        );
        await rejects(
          db.execute(
            sql`update jobs set job_number = 'JB-FORGED', lock_version = lock_version + 1 where id = ${done.job!.id}`,
          ),
          /immutable/i,
        );
        await rejects(
          db.execute(
            sql`update proposals set status = 'approved', lock_version = lock_version + 1 where id = ${target.proposalId}`,
          ),
          /terminal/i,
        );
        await rejects(
          db.execute(
            sql`update proposals set current_version = current_version + 1, status = 'draft', lock_version = lock_version + 1 where id = ${target.proposalId}`,
          ),
          /terminal|retained/i,
        );
      });

      it("makes a second job, contract or project for the same origin impossible", async () => {
        const ids = { second: crypto.randomUUID() };
        await rejects(
          db.insert(c.jobs).values({
            id: ids.second,
            tenantId,
            contractId: contractId(),
            projectId: done.project!.id,
            jobNumber: "JB-DUP-CONTRACT",
            createdBy: managerId,
          }),
          /duplicate key|unique/i,
        );
        const [spare] = await db
          .insert(s.projects)
          .values({
            id: crypto.randomUUID(),
            tenantId,
            name: "Spare project",
            customerId,
          })
          .returning();
        await rejects(
          db.insert(c.jobs).values({
            id: ids.second,
            tenantId,
            contractId: contractId(),
            projectId: spare.id,
            jobNumber: "JB-DUP-CONTRACT-2",
            createdBy: managerId,
          }),
          /duplicate key|unique/i,
        );
        await rejects(
          db.insert(c.contracts).values({
            id: crypto.randomUUID(),
            tenantId,
            contractNumber: "CT-DUPLICATE",
            proposalId: target.proposalId,
            proposalVersionId: target.versionId,
            proposalContentHash: target.contentHash,
            proposalReadiness: "ready",
            opportunityId: target.opportunityId,
            customerId,
            currency: "USD",
            totalMinor: 143000,
            createdBy: managerId,
          }),
          /duplicate key|unique|contracted/i,
        );
      });

      it("rejects a contract that does not match the pinned version, a mismatched project customer and cross-tenant links", async () => {
        const other = await approvedProposal();
        const base = {
          tenantId,
          proposalId: other.proposalId,
          proposalVersionId: other.versionId,
          proposalContentHash: other.contentHash,
          proposalReadiness: "ready",
          opportunityId: other.opportunityId,
          customerId,
          currency: "USD",
          totalMinor: 143000,
          createdBy: managerId,
        };
        await rejects(
          db.insert(c.contracts).values({
            ...base,
            id: crypto.randomUUID(),
            contractNumber: "CT-WRONG-TOTAL",
            totalMinor: 1,
          }),
          /priced total/,
        );
        await rejects(
          db.insert(c.contracts).values({
            ...base,
            id: crypto.randomUUID(),
            contractNumber: "CT-WRONG-HASH",
            proposalContentHash: "7".repeat(64),
          }),
          /exact content hash/,
        );
        await rejects(
          db.insert(c.contracts).values({
            ...base,
            id: crypto.randomUUID(),
            contractNumber: "CT-OTHER-CUSTOMER",
            customerId: otherCustomerId,
          }),
          /must match the proposal|foreign key|violates/i,
        );
        // A proposal that was never approved cannot be contracted by the database either.
        const draft = await generateProposal(db, manager, {
          opportunityId: await newLead(),
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          manual: verifiedManual(),
        });
        await rejects(
          db.insert(c.contracts).values({
            ...base,
            id: crypto.randomUUID(),
            contractNumber: "CT-DRAFT",
            proposalId: draft.id,
            proposalVersionId: draft.versionId,
            proposalContentHash: draft.contentHash,
            opportunityId: (
              await db
                .select()
                .from(p.proposals)
                .where(eq(p.proposals.id, draft.id))
            )[0].opportunityId,
          }),
          /draft proposal cannot be contracted/,
        );
        // A job must not take a project that belongs to a different customer than its contract.
        const [stranger] = await db
          .insert(s.customers)
          .values({ id: crypto.randomUUID(), tenantId, name: "Stranger" })
          .returning();
        const [foreignProject] = await db
          .insert(s.projects)
          .values({
            id: crypto.randomUUID(),
            tenantId,
            name: "Different customer's project",
            customerId: stranger.id,
          })
          .returning();
        // Create the real contract for `other` first so a job insert can be attempted.
        const real = await accept(other);
        await rejects(
          db.insert(c.jobs).values({
            id: crypto.randomUUID(),
            tenantId,
            contractId: real.contract.id,
            projectId: foreignProject.id,
            jobNumber: "JB-WRONG-CUSTOMER",
            createdBy: managerId,
          }),
          /duplicate key|unique|belong to the contract customer/i,
        );
        // Tenant-scoped composite keys: another tenant cannot reference this contract or project.
        await rejects(
          db.insert(c.jobs).values({
            id: crypto.randomUUID(),
            tenantId: otherTenant,
            contractId: real.contract.id,
            projectId: foreignProject.id,
            jobNumber: "JB-CROSS-TENANT",
            createdBy: otherManagerId,
          }),
          /requires an executed contract|foreign key|violates/i,
        );
      });
    });

    describe("change orders", () => {
      let jobId: string;
      let contractId: string;
      let projectId: string;
      beforeAll(async () => {
        const done = await accept(await approvedProposal());
        jobId = done.job!.id;
        contractId = done.contract.id;
        projectId = done.project!.id;
      });
      const proposal = (over: Record<string, unknown> = {}) => ({
        title: "Add an attached spa",
        description: "Customer requested an attached spa with its own heater.",
        priceDeltaMinor: 1250000,
        sourceReference: "Signed change request CR-1",
        idempotencyKey: crypto.randomUUID(),
        ...over,
      });

      it("proposes, replays idempotently, approves once and adjusts the value without touching the contract", async () => {
        const request = proposal();
        const first = await createChangeOrder(db, manager, jobId, request);
        expect(first).toMatchObject({ sequence: 1, replayed: false });
        const replay = await createChangeOrder(db, manager, jobId, request);
        expect(replay).toMatchObject({ id: first.id, replayed: true });
        await expect(
          createChangeOrder(db, manager, jobId, {
            ...request,
            priceDeltaMinor: 5,
          }),
        ).rejects.toMatchObject({ status: 409 });
        const second = await createChangeOrder(
          db,
          admin,
          jobId,
          proposal({
            title: "Credit for deleted lighting",
            priceDeltaMinor: -30000,
          }),
        );
        expect(second.sequence).toBe(2);
        // Drafts do not change the contract value.
        let detail = await getContract(db, manager, contractId);
        expect(detail.contract.adjustedTotalMinor).toBe(143000);
        expect(
          await decideChangeOrder(db, admin, jobId, first.id, {
            decision: "approve",
            note: "Approved by phone, signed copy filed",
          }),
        ).toMatchObject({ status: "approved", replayed: false });
        expect(
          await decideChangeOrder(db, admin, jobId, first.id, {
            decision: "approve",
          }),
        ).toMatchObject({ status: "approved", replayed: true });
        await expect(
          decideChangeOrder(db, manager, jobId, first.id, {
            decision: "reject",
          }),
        ).rejects.toMatchObject({ status: 409 });
        await decideChangeOrder(db, manager, jobId, second.id, {
          decision: "reject",
        });
        detail = await getContract(db, manager, contractId);
        expect(detail.contract.totalMinor).toBe(143000);
        expect(detail.contract.adjustedTotalMinor).toBe(143000 + 1250000);
        expect(detail.changeOrders.map((co) => co.status)).toEqual([
          "approved",
          "rejected",
        ]);
        expect(detail.changeOrders[0]).toMatchObject({
          decidedByName: "Contract Admin",
          decisionNote: "Approved by phone, signed copy filed",
        });
        const activity = await db
          .select()
          .from(s.activity)
          .where(eq(s.activity.projectId, projectId));
        expect(activity.map((a) => a.eventType)).toEqual(
          expect.arrayContaining([
            "change_order.proposed",
            "change_order.approved",
            "change_order.rejected",
          ]),
        );
      });

      it("applies separation of duties to change-order approval, with an admin-only recorded exception", async () => {
        const mine = await createChangeOrder(db, manager, jobId, proposal());
        await expect(
          decideChangeOrder(db, manager, jobId, mine.id, {
            decision: "approve",
          }),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          decideChangeOrder(db, manager, jobId, mine.id, {
            decision: "approve",
            selfApproval: true,
          }),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          decideChangeOrder(db, admin, jobId, mine.id, {
            decision: "approve",
            selfApproval: true,
          }),
        ).rejects.toMatchObject({ status: 400 });
        // The proposer may withdraw it; another person approves a different one.
        await expect(
          decideChangeOrder(db, manager, jobId, mine.id, {
            decision: "reject",
          }),
        ).resolves.toMatchObject({ status: "rejected" });
        const adminsOwn = await createChangeOrder(db, admin, jobId, proposal());
        await expect(
          decideChangeOrder(db, admin, jobId, adminsOwn.id, {
            decision: "approve",
          }),
        ).rejects.toMatchObject({
          status: 403,
          message: expect.stringMatching(/owner exception/),
        });
        await expect(
          decideChangeOrder(db, admin, jobId, adminsOwn.id, {
            decision: "approve",
            selfApproval: true,
          }),
        ).resolves.toMatchObject({ status: "approved" });
        const [row] = await db
          .select()
          .from(c.changeOrders)
          .where(eq(c.changeOrders.id, adminsOwn.id));
        expect(row.selfApproved).toBe(true);
        const byOther = await createChangeOrder(db, admin, jobId, proposal());
        await decideChangeOrder(db, manager, jobId, byOther.id, {
          decision: "approve",
        });
        const [other] = await db
          .select()
          .from(c.changeOrders)
          .where(eq(c.changeOrders.id, byOther.id));
        expect(other.selfApproved).toBe(false);
        // The database enforces the same rule for every writer.
        const draft = await createChangeOrder(db, manager, jobId, proposal());
        await rejects(
          db.execute(
            sql`update change_orders set status = 'approved', decided_by = created_by, decided_at = now() where id = ${draft.id}`,
          ),
          /cannot be approved by the person who proposed it/,
        );
        await rejects(
          db.execute(
            sql`update change_orders set status = 'approved', decided_by = created_by, decided_at = now(), self_approved = true where id = ${draft.id}`,
          ),
          /cannot be approved by the person who proposed it/,
        );
        await rejects(
          db.execute(
            sql`update change_orders set status = 'approved', decided_by = ${adminId}, decided_at = now(), self_approved = true where id = ${draft.id}`,
          ),
          /applies only to an approval of the approver's own/,
        );
      });

      it("moves a job through its lifecycle only with the current lock and a legal step", async () => {
        const done = await accept(await approvedProposal());
        const job = done.job!;
        await expect(
          transitionJob(db, member, job.id, {
            to: "in-progress",
            expectedLockVersion: 1,
          }),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          transitionJob(db, outsider, job.id, {
            to: "in-progress",
            expectedLockVersion: 1,
          }),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
          transitionJob(db, manager, job.id, {
            to: "completed",
            expectedLockVersion: 1,
          }),
        ).rejects.toMatchObject({ status: 409 });
        const started = await transitionJob(db, manager, job.id, {
          to: "in-progress",
          expectedLockVersion: 1,
        });
        expect(started).toMatchObject({
          status: "in-progress",
          lockVersion: 2,
          replayed: false,
        });
        // A retry of the same step is a no-op; a different step with a stale lock is a conflict.
        await expect(
          transitionJob(db, manager, job.id, {
            to: "in-progress",
            expectedLockVersion: 1,
          }),
        ).resolves.toMatchObject({ status: "in-progress", replayed: true });
        await expect(
          transitionJob(db, manager, job.id, {
            to: "on-hold",
            expectedLockVersion: 1,
          }),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
          transitionJob(db, admin, job.id, {
            to: "completed",
            expectedLockVersion: 2,
          }),
        ).resolves.toMatchObject({ status: "completed", lockVersion: 3 });
        await expect(
          transitionJob(db, manager, job.id, {
            to: "in-progress",
            expectedLockVersion: 3,
          }),
        ).rejects.toMatchObject({ status: 409 });
        const activity = await db
          .select()
          .from(s.activity)
          .where(eq(s.activity.projectId, done.project!.id));
        expect(
          activity.filter((a) => a.eventType === "job.status_changed"),
        ).toHaveLength(2);
      });

      it("denies members and other tenants, and validates the documented amount", async () => {
        await expect(
          createChangeOrder(db, member, jobId, proposal()),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          createChangeOrder(db, outsider, jobId, proposal()),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
          decideChangeOrder(db, member, jobId, crypto.randomUUID(), {
            decision: "approve",
          }),
        ).rejects.toMatchObject({ status: 403 });
        for (const bad of [
          { priceDeltaMinor: 12.5 },
          { sourceReference: "  " },
          { title: "" },
        ])
          await expect(
            createChangeOrder(db, manager, jobId, proposal(bad)),
          ).rejects.toMatchObject({ status: 422 });
      });

      it("keeps decided change-order content immutable in the database", async () => {
        const [approved] = await db
          .select()
          .from(c.changeOrders)
          .where(
            and(
              eq(c.changeOrders.jobId, jobId),
              eq(c.changeOrders.status, "approved"),
            ),
          );
        await rejects(
          db.execute(
            sql`update change_orders set price_delta_minor = 1 where id = ${approved.id}`,
          ),
          /immutable|decided exactly once/i,
        );
        await rejects(
          db.execute(
            sql`update change_orders set status = 'rejected' where id = ${approved.id}`,
          ),
          /decided exactly once|decision/i,
        );
        await rejects(
          db.execute(sql`delete from change_orders where id = ${approved.id}`),
          /immutable/i,
        );
        await rejects(
          db.insert(c.changeOrders).values({
            id: crypto.randomUUID(),
            tenantId,
            jobId,
            sequence: 9,
            title: "Skipped sequence",
            description: "x",
            priceDeltaMinor: 1,
            currency: "USD",
            sourceReference: "x",
            createdBy: managerId,
            idempotencyKey: crypto.randomUUID(),
            requestHash: "a".repeat(64),
          }),
          /next number/,
        );
        await rejects(
          db.insert(c.changeOrders).values({
            id: crypto.randomUUID(),
            tenantId,
            jobId,
            sequence: 3,
            title: "Wrong currency",
            description: "x",
            priceDeltaMinor: 1,
            currency: "EUR",
            sourceReference: "x",
            createdBy: managerId,
            idempotencyKey: crypto.randomUUID(),
            requestHash: "a".repeat(64),
          }),
          /contract currency/,
        );
      });

      it("refuses change orders for a cancelled job", async () => {
        await db.execute(
          sql`update jobs set status = 'cancelled', lock_version = lock_version + 1 where id = ${jobId}`,
        );
        await expect(
          createChangeOrder(db, manager, jobId, proposal()),
        ).rejects.toMatchObject({ status: 409 });
      });
    });
    describe("repairs from the independent audit", () => {
      let done: Awaited<ReturnType<typeof accept>>;
      let target: Approved;
      beforeAll(async () => {
        target = await approvedProposal();
        done = await accept(target);
      });
      const credit = (jobId: string, amount: number) =>
        createChangeOrder(db, manager, jobId, {
          title: "Credit",
          description: "A documented credit",
          priceDeltaMinor: amount,
          sourceReference: "Signed credit memo",
          idempotencyKey: crypto.randomUUID(),
        });

      it("refuses to approve a credit that would take the contract value below zero, and still renders a pre-existing bad state", async () => {
        const job = done.job!;
        const tooBig = await credit(job.id, -(143000 + 1));
        await expect(
          decideChangeOrder(db, admin, job.id, tooBig.id, {
            decision: "approve",
          }),
        ).rejects.toMatchObject({
          status: 422,
          message: expect.stringMatching(/below zero/),
        });
        const [stillDraft] = await db
          .select()
          .from(c.changeOrders)
          .where(eq(c.changeOrders.id, tooBig.id));
        expect(stillDraft.status).toBe("draft");
        // A credit equal to the value is allowed (zero); cumulative credits are checked together.
        const exact = await credit(job.id, -143000);
        await expect(
          decideChangeOrder(db, admin, job.id, exact.id, {
            decision: "approve",
          }),
        ).resolves.toMatchObject({ status: "approved" });
        const another = await credit(job.id, -1);
        await expect(
          decideChangeOrder(db, admin, job.id, another.id, {
            decision: "approve",
          }),
        ).rejects.toMatchObject({ status: 422 });
        expect(
          (await getContract(db, manager, done.contract.id)).contract,
        ).toMatchObject({ adjustedTotalMinor: 0, adjustedTotalFlag: null });

        // A state that predates the check (an approved credit larger than the value) never breaks reads.
        await db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.insert(c.changeOrders).values({
            id: crypto.randomUUID(),
            tenantId,
            jobId: job.id,
            sequence: 99,
            title: "Legacy oversize credit",
            description: "Inserted by SQL",
            priceDeltaMinor: -9000000,
            currency: "USD",
            sourceReference: "Fixture",
            status: "approved",
            createdBy: managerId,
            decidedBy: adminId,
            decidedAt: new Date(),
            idempotencyKey: crypto.randomUUID(),
            requestHash: "a".repeat(64),
          });
        });
        const detail = await getContract(db, manager, done.contract.id);
        expect(detail.contract).toMatchObject({
          adjustedTotalMinor: null,
          adjustedTotalFlag: "out-of-range",
          totalMinor: 143000,
        });
        for (const lookup of [
          { proposalId: target.proposalId },
          { projectId: done.project!.id },
          { opportunityId: target.opportunityId },
        ])
          expect(
            (await findContract(db, manager, lookup)).contract?.contract
              .adjustedTotalFlag,
          ).toBe("out-of-range");
        const replay = await accept(target);
        expect(replay.replayed).toBe(true);
        expect(replay.contract.adjustedTotalFlag).toBe("out-of-range");
      });

      it("keeps the recorded readiness label immutable", async () => {
        await rejects(
          db.execute(
            sql`update contracts set proposal_readiness = 'preliminary', lock_version = lock_version + 1 where id = ${done.contract.id}`,
          ),
          /immutable/i,
        );
      });

      it("keeps a contract project's customer, and does not cancel it while its job is live", async () => {
        const [stranger] = await db
          .insert(s.customers)
          .values({
            id: crypto.randomUUID(),
            tenantId,
            name: "Another homeowner",
          })
          .returning();
        const projectId = done.project!.id;
        await expect(
          mutate(
            db,
            manager,
            "projects",
            { customerId: stranger.id },
            projectId,
          ),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
          mutate(db, manager, "projects", { status: "cancelled" }, projectId),
        ).rejects.toMatchObject({
          status: 409,
          message: expect.stringMatching(/Cancel the job first/),
        });
        // Ordinary edits still work.
        await expect(
          mutate(
            db,
            manager,
            "projects",
            { address: "12 Test Lane" },
            projectId,
          ),
        ).resolves.toMatchObject({ id: projectId });
        // The database refuses the same for every writer.
        await rejects(
          db.execute(
            sql`update projects set customer_id = ${stranger.id} where id = ${projectId}`,
          ),
          /customer of a project created from a contract/,
        );
        await rejects(
          db.execute(
            sql`update projects set status = 'cancelled' where id = ${projectId}`,
          ),
          /cancel the job instead/,
        );
        // Through the job: cancel it, then the project may be cancelled.
        const job = (await getContract(db, manager, done.contract.id)).job!;
        await transitionJob(db, manager, job.id, {
          to: "cancelled",
          expectedLockVersion: (
            await db.select().from(c.jobs).where(eq(c.jobs.id, job.id))
          )[0].lockVersion,
        });
        await expect(
          mutate(db, manager, "projects", { status: "cancelled" }, projectId),
        ).resolves.toMatchObject({ id: projectId });
      });

      it("keeps a contracted opportunity won with its customer", async () => {
        const second = await accept(await approvedProposal());
        const [lead] = await db
          .select()
          .from(s.leads)
          .where(eq(s.leads.id, second.opportunity!.id));
        expect(lead.stage).toBe("won");
        const [stranger] = await db
          .insert(s.customers)
          .values({ id: crypto.randomUUID(), tenantId, name: "Moved customer" })
          .returning();
        await expect(
          mutateLead(
            db,
            manager,
            { version: lead.version, stage: "lost" },
            lead.id,
          ),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
          mutateLead(
            db,
            manager,
            { version: lead.version, customerId: stranger.id },
            lead.id,
          ),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
          mutateLead(
            db,
            manager,
            { version: lead.version, nextFollowUp: "2030-01-02" },
            lead.id,
          ),
        ).resolves.toMatchObject({ id: lead.id });
        await rejects(
          db.execute(
            sql`update leads set stage = 'lost' where id = ${lead.id}`,
          ),
          /live contract/,
        );
        await rejects(
          db.execute(
            sql`update leads set customer_id = ${stranger.id} where id = ${lead.id}`,
          ),
          /live contract/,
        );
      });
    });
  },
);
