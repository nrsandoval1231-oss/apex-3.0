import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as c from "../../../../packages/database/src/schema-contracts";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import { getDatabase, closeDatabase, type Database } from "./db";
import {
  ensureJobForContract,
  getJob,
  jobErrorResponse,
  listJobs,
  transitionJob,
} from "./jobs";
import { OperationError, type Context } from "./operations";
import { JobError } from "../../../../packages/domain/src/job";

const CONTENT_HASH = "b".repeat(64);

function first<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (!row) throw new Error("Expected at least one row");
  return row;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the promise to reject");
}

describe.skipIf(!process.env.DATABASE_URL)(
  "Jobs from executed contracts (PostgreSQL)",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      otherManagerId = crypto.randomUUID();
    const customerId = crypto.randomUUID(),
      otherCustomerId = crypto.randomUUID();
    const propertyId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const member: Context = { tenantId, userId: memberId, role: "member" };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };

    interface Seed {
      readonly contractId: string;
      readonly proposalId: string;
      readonly versionId: string;
    }

    /**
     * Seeds one proposal + frozen version + contract. `pending-signature` is the
     * only alternative state a job may be refused for.
     */
    async function seedContract({
      state = "executed",
      tenant = tenantId,
      customer = customerId,
      creator = managerId,
      site = {
        propertyId,
        label: "Backyard remodel",
        address: "1 Fictional Way, Lubbock, TX 79401",
      },
      customerName = "Fictional job homeowner",
    }: {
      state?: "executed" | "pending-signature" | "voided";
      tenant?: string;
      customer?: string;
      creator?: string;
      site?: {
        propertyId: string | null;
        label: string;
        address: string;
      } | null;
      customerName?: string;
    } = {}): Promise<Seed> {
      const proposalId = crypto.randomUUID();
      const versionId = crypto.randomUUID();
      const contractId = crypto.randomUUID();
      const opportunityId = crypto.randomUUID();
      await db.insert(s.leads).values({
        id: opportunityId,
        tenantId: tenant,
        customerId: customer,
        name: "Fictional job opportunity",
        email: `${opportunityId}@example.test`,
        division: "designer-pools",
        details: "Job creation fixture",
        source: "test",
      });
      await db.insert(p.proposals).values({
        id: proposalId,
        tenantId: tenant,
        opportunityId,
        customerId: customer,
        currentVersion: 1,
        status: "accepted",
        createdBy: creator,
      });
      await db.insert(p.proposalVersions).values({
        id: versionId,
        tenantId: tenant,
        proposalId,
        version: 1,
        snapshot: {
          schemaVersion: 1,
          createdAt: "2026-11-20T10:00:00.000Z",
          customer: { id: customer, name: customerName },
          opportunity: {
            id: opportunityId,
            title: "Fictional job opportunity",
          },
          site,
        },
        customerDocument: {},
        contentHash: CONTENT_HASH,
        readiness: "ready",
        createdBy: creator,
      });
      await db.insert(c.contracts).values({
        id: contractId,
        tenantId: tenant,
        proposalId,
        versionId,
        contentHash: CONTENT_HASH,
        totalMinor: 4_500_000,
        currency: "USD",
        termsRevision: "2026-11",
        state,
        executedAt: state === "executed" ? new Date() : null,
        createdBy: creator,
      });
      return { contractId, proposalId, versionId };
    }

    async function ensure(contractId: string, context = manager) {
      return db.transaction((tx) =>
        ensureJobForContract(tx, context, contractId),
      );
    }

    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Job acceptance" },
        { id: otherTenant, name: "Other job acceptance" },
      ]);
      await db.insert(s.user).values([
        {
          id: managerId,
          name: "Job Manager",
          email: `${managerId}@example.test`,
        },
        {
          id: memberId,
          name: "Job Member",
          email: `${memberId}@example.test`,
        },
        {
          id: otherManagerId,
          name: "Other Job Manager",
          email: `${otherManagerId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: memberId, role: "member" },
        { tenantId: otherTenant, userId: otherManagerId, role: "manager" },
      ]);
      await db.insert(s.customers).values([
        { id: customerId, tenantId, name: "Fictional job homeowner" },
        {
          id: otherCustomerId,
          tenantId: otherTenant,
          name: "Other fictional homeowner",
        },
      ]);
      await db.insert(s.properties).values({
        id: propertyId,
        tenantId,
        customerId,
        label: "Backyard remodel",
        street: "1 Fictional Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
        normalizedKey: "1 fictional way|79401",
      });
    });

    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [c.jobs])
          await tx
            .delete(table)
            .where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.projects)
          .where(sql`${s.projects.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(c.contracts)
          .where(sql`${c.contracts.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(p.proposalVersions)
          .where(
            sql`${p.proposalVersions.tenantId} in (${tenantId},${otherTenant})`,
          );
        await tx
          .delete(p.proposals)
          .where(sql`${p.proposals.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.leads)
          .where(sql`${s.leads.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.properties)
          .where(sql`${s.properties.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.customers)
          .where(sql`${s.customers.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.memberships)
          .where(
            sql`${s.memberships.tenantId} in (${tenantId},${otherTenant})`,
          );
        await tx
          .delete(s.user)
          .where(
            sql`${s.user.id} in (${managerId},${memberId},${otherManagerId})`,
          );
        await tx
          .delete(s.tenants)
          .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
      });
      await closeDatabase();
    });

    it("creates exactly one job and one active project for an executed contract", async () => {
      const seed = await seedContract();
      const result = await ensure(seed.contractId);
      expect(result.created).toBe(true);

      const [job] = await db
        .select()
        .from(c.jobs)
        .where(
          and(
            eq(c.jobs.tenantId, tenantId),
            eq(c.jobs.contractId, seed.contractId),
          ),
        );
      expect(job).toBeDefined();
      expect(job?.id).toBe(result.jobId);
      expect(job?.projectId).toBe(result.projectId);
      expect(job?.status).toBe("pending-schedule");
      expect(job?.contractTotalMinor).toBe(4_500_000);
      expect(job?.currency).toBe("USD");
      expect(job?.idempotencyKey).toBe(`job:${tenantId}:${seed.contractId}`);

      const project = first(
        await db
          .select()
          .from(s.projects)
          .where(
            and(
              eq(s.projects.tenantId, tenantId),
              eq(s.projects.id, result.projectId),
            ),
          ),
      );
      expect(project.name).toBe("Backyard remodel — Fictional job homeowner");
      expect(project.status).toBe("active");
      expect(project.customerId).toBe(customerId);
      expect(project.address).toBe("1 Fictional Way, Lubbock, TX 79401");

      const view = await getJob(db, manager, result.jobId);
      expect(view.contract.state).toBe("executed");
      expect(view.contract.totalMinor).toBe(4_500_000);
      expect(view.contract.currency).toBe("USD");
      expect(view.project).toEqual({
        id: result.projectId,
        name: "Backyard remodel — Fictional job homeowner",
      });
    });

    it("returns the same job when called twice and never creates a second project", async () => {
      const seed = await seedContract();
      const firstCall = await ensure(seed.contractId);
      const secondCall = await ensure(seed.contractId);
      expect(secondCall.jobId).toBe(firstCall.jobId);
      expect(secondCall.projectId).toBe(firstCall.projectId);
      expect(secondCall.created).toBe(false);
      expect(
        await db
          .select()
          .from(c.jobs)
          .where(eq(c.jobs.contractId, seed.contractId)),
      ).toHaveLength(1);
      expect(
        await db
          .select()
          .from(s.projects)
          .where(eq(s.projects.id, firstCall.projectId)),
      ).toHaveLength(1);
    });

    it("serializes concurrent calls for one contract into a single job", async () => {
      const seed = await seedContract();
      const results = await Promise.all([
        ensure(seed.contractId),
        ensure(seed.contractId),
      ]);
      expect(results[0].jobId).toBe(results[1].jobId);
      expect(results.filter((result) => result.created)).toHaveLength(1);
      const jobs = await db
        .select()
        .from(c.jobs)
        .where(eq(c.jobs.contractId, seed.contractId));
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.projectId).toBe(results[0].projectId);
    });

    it("refuses a contract that has not been executed with a 422", async () => {
      const seed = await seedContract({ state: "pending-signature" });
      const error = await rejection(ensure(seed.contractId));
      expect(error).toBeInstanceOf(JobError);
      expect(jobErrorResponse(error).status).toBe(422);
      expect(
        await db
          .select()
          .from(c.jobs)
          .where(eq(c.jobs.contractId, seed.contractId)),
      ).toHaveLength(0);
    });

    it("scopes reads to the tenant and answers 404 for another tenant's job", async () => {
      const seed = await seedContract();
      const created = await ensure(seed.contractId);
      const error = await rejection(getJob(db, outsider, created.jobId));
      expect(error).toBeInstanceOf(OperationError);
      expect((error as OperationError).status).toBe(404);
      expect(await listJobs(db, outsider)).toEqual([]);
      const visible = await listJobs(db, manager, seed.contractId);
      expect(visible.map((job) => job.id)).toEqual([created.jobId]);
      // The project billing panel finds the job from its project.
      const byProject = await listJobs(
        db,
        manager,
        undefined,
        created.projectId,
      );
      expect(byProject.map((job) => job.id)).toEqual([created.jobId]);
      expect(
        await listJobs(db, outsider, undefined, created.projectId),
      ).toEqual([]);
    });

    it("moves a job through the domain transition table idempotently", async () => {
      const seed = await seedContract();
      const created = await ensure(seed.contractId);
      const request = {
        action: "transition" as const,
        to: "scheduled" as const,
        idempotencyKey: crypto.randomUUID(),
      };
      const moved = await transitionJob(db, manager, created.jobId, request);
      expect(moved.status).toBe("scheduled");
      expect(moved.lockVersion).toBe(2);
      const replay = await transitionJob(db, manager, created.jobId, request);
      expect(replay.status).toBe("scheduled");
      expect(replay.lockVersion).toBe(2);
    });

    it("treats a repeated transition under a fresh idempotency key as a no-op", async () => {
      const seed = await seedContract();
      const created = await ensure(seed.contractId);
      const moved = await transitionJob(db, manager, created.jobId, {
        action: "transition",
        to: "scheduled",
        idempotencyKey: crypto.randomUUID(),
      });
      expect(moved.lockVersion).toBe(2);
      const replay = await transitionJob(db, manager, created.jobId, {
        action: "transition",
        to: "scheduled",
        idempotencyKey: crypto.randomUUID(),
      });
      expect(replay).toEqual(moved);
      const [stored] = await db
        .select()
        .from(c.jobs)
        .where(eq(c.jobs.id, created.jobId));
      expect(stored?.status).toBe("scheduled");
      expect(stored?.lockVersion).toBe(2);
    });

    it("rejects an illegal transition, a member mutation and a malformed body", async () => {
      const seed = await seedContract();
      const created = await ensure(seed.contractId);
      const illegal = await rejection(
        transitionJob(db, manager, created.jobId, {
          action: "transition",
          to: "closed",
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(illegal).toBeInstanceOf(JobError);
      expect(jobErrorResponse(illegal).status).toBe(422);

      const forbidden = await rejection(
        transitionJob(db, member, created.jobId, {
          action: "transition",
          to: "scheduled",
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(forbidden).toBeInstanceOf(OperationError);
      expect((forbidden as OperationError).status).toBe(403);

      const malformed = await rejection(
        transitionJob(db, manager, created.jobId, {
          action: "transition",
          to: "teleported",
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(jobErrorResponse(malformed).status).toBe(422);
      const missing = await rejection(
        transitionJob(db, manager, crypto.randomUUID(), {
          action: "transition",
          to: "scheduled",
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(missing).toBeInstanceOf(OperationError);
      expect((missing as OperationError).status).toBe(404);

      // Terminal states accept no further move, even one legal elsewhere.
      const cancelled = await transitionJob(db, manager, created.jobId, {
        action: "transition",
        to: "cancelled",
        idempotencyKey: crypto.randomUUID(),
      });
      expect(cancelled.status).toBe("cancelled");
      const terminal = await rejection(
        transitionJob(db, manager, created.jobId, {
          action: "transition",
          to: "scheduled",
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(terminal).toBeInstanceOf(JobError);
      expect(jobErrorResponse(terminal).status).toBe(422);
    });

    it("rejects a contract from another tenant with a 404", async () => {
      const seed = await seedContract({
        tenant: otherTenant,
        customer: otherCustomerId,
        creator: otherManagerId,
        site: null,
      });
      const error = await rejection(ensure(seed.contractId));
      expect(error).toBeInstanceOf(OperationError);
      expect((error as OperationError).status).toBe(404);
    });
  },
);
