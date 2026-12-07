import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as c from "../../../../packages/database/src/schema-contracts";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import { getDatabase, closeDatabase, type Database } from "./db";
import {
  ensureJobForContract,
  getJob,
  jobProjectName,
  type FrozenJobSite,
  jobErrorResponse,
  listJobs,
  transitionJob,
} from "./jobs";
import { OperationError, type Context } from "./operations";
import { validSnapshot } from "../proposal-test-support";
import { JobError } from "../../../../packages/domain/src/job";

const CONTENT_HASH = "b".repeat(64);

/**
 * A proposal version's stored snapshot, exactly as generation writes it:
 * `{ source: ProposalSnapshot, validationReceipt }`.
 */
function storedSnapshot(input: {
  customerId: string;
  customerName: string;
  opportunityId: string;
  opportunityTitle: string;
  site: { propertyId: string; label: string; address: string } | null;
  designTitle: string | null;
}) {
  const base = validSnapshot();
  const design =
    input.designTitle !== null && base.design.status === "available"
      ? {
          ...base.design,
          value: { ...base.design.value, title: input.designTitle },
        }
      : ({ status: "unavailable", reason: "fixture" } as const);
  return {
    source: {
      ...base,
      createdAt: "2026-11-20T10:00:00.000Z",
      customer: { id: input.customerId, name: input.customerName },
      opportunity: { id: input.opportunityId, title: input.opportunityTitle },
      site: input.site,
      design,
    },
    validationReceipt: {
      state: "Ready",
      requested: "contract-ready",
      issues: [],
    },
  };
}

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

describe("jobProjectName", () => {
  const site = (over: Partial<FrozenJobSite>): FrozenJobSite => ({
    propertyId: null,
    label: "",
    address: "",
    customerId: null,
    customerName: "Rivera Family",
    designTitle: "",
    opportunityTitle: "",
    ...over,
  });
  it("clips the long title, never the customer's name", () => {
    const name = jobProjectName(
      site({ designTitle: "Long design ".repeat(40) }),
      "c".repeat(36),
    );
    expect(name.length).toBeLessThanOrEqual(200);
    expect(name.endsWith(" — Rivera Family")).toBe(true);
    expect(name).toMatch(/^Long design /);
  });
  it("never splits a surrogate pair at the cut", () => {
    for (let pad = 0; pad < 4; pad++) {
      const name = jobProjectName(
        site({ designTitle: `${"a".repeat(170 + pad)}${"😀".repeat(40)}` }),
        "c".repeat(36),
      );
      expect(name.length).toBeLessThanOrEqual(200);
      expect(name).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
      expect(name).not.toMatch(/(?<![\ud800-\udbff])[\udc00-\udfff]/);
    }
  });
  it("falls back through label, opportunity, customer and a short id", () => {
    expect(jobProjectName(site({ label: "Home" }), "x")).toBe(
      "Home — Rivera Family",
    );
    expect(jobProjectName(site({ opportunityTitle: "Pool" }), "x")).toBe(
      "Pool — Rivera Family",
    );
    expect(jobProjectName(site({}), "x")).toBe("Rivera Family pool project");
    expect(jobProjectName(site({ customerName: "" }), "abcdef0123456")).toBe(
      "Contract abcdef01",
    );
  });
});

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
    const neighbourId = crypto.randomUUID();
    const otherProperty = crypto.randomUUID();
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
      designTitle = "Modern pool and spa",
      opportunityTitle = "Fictional job opportunity",
      customerRef,
      rawSnapshot,
      division = "designer-pools",
    }: {
      /** The opportunity's division, carried onto the project. */
      division?: string;
      /** Replaces the stored snapshot wholesale (an unreadable shape). */
      rawSnapshot?: Record<string, unknown>;
      state?: "executed" | "pending-signature" | "voided";
      tenant?: string;
      customer?: string;
      /** The customer id frozen into the snapshot, when it differs from the proposal's. */
      customerRef?: string;
      designTitle?: string | null;
      opportunityTitle?: string;
      creator?: string;
      site?: {
        propertyId: string;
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
        division,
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
        // The exact stored shape: the frozen source document plus its receipt.
        snapshot:
          rawSnapshot ??
          storedSnapshot({
            customerId: customerRef ?? customer,
            customerName,
            opportunityId,
            site,
            designTitle,
            opportunityTitle,
          }),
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
        { id: neighbourId, tenantId, name: "Fictional job neighbour" },
        {
          id: otherCustomerId,
          tenantId: otherTenant,
          name: "Other fictional homeowner",
        },
      ]);
      await db.insert(s.properties).values([
        {
          id: propertyId,
          tenantId,
          customerId,
          label: "Backyard remodel",
          street: "1 Fictional Way",
          city: "Lubbock",
          state: "TX",
          postalCode: "79401",
          normalizedKey: "1 fictional way|79401",
        },
        {
          id: otherProperty,
          tenantId,
          customerId: neighbourId,
          label: "Somebody else's yard",
          street: "9 Other Way",
          city: "Lubbock",
          state: "TX",
          postalCode: "79401",
          normalizedKey: "9 other way|79401",
        },
      ]);
    });

    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [c.jobs])
          await tx
            .delete(table)
            .where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(s.activity)
          .where(sql`${s.activity.tenantId} in (${tenantId},${otherTenant})`);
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
      expect(job?.propertyId).toBe(propertyId);
      expect(job?.customerId).toBe(customerId);
      expect(project.name).toBe(
        "Modern pool and spa — Fictional job homeowner",
      );
      expect(project.status).toBe("active");
      expect(project.customerId).toBe(customerId);
      expect(project.address).toBe("1 Fictional Way, Lubbock, TX 79401");

      const view = await getJob(db, manager, result.jobId);
      expect(view.contract.state).toBe("executed");
      expect(view.contract.totalMinor).toBe(4_500_000);
      expect(view.contract.currency).toBe("USD");
      expect(view.project).toEqual({
        id: result.projectId,
        name: "Modern pool and spa — Fictional job homeowner",
      });
      expect(view.propertyId).toBe(propertyId);
    });

    it("names the project from the site label, then the customer, never a bare id", async () => {
      const noDesign = await ensure(
        (await seedContract({ designTitle: null })).contractId,
      );
      const [labelled] = await db
        .select()
        .from(s.projects)
        .where(eq(s.projects.id, noDesign.projectId));
      expect(labelled?.name).toBe("Backyard remodel — Fictional job homeowner");

      const noSite = await ensure(
        (await seedContract({ designTitle: null, site: null })).contractId,
      );
      const [customerOnly] = await db
        .select()
        .from(s.projects)
        .where(eq(s.projects.id, noSite.projectId));
      expect(customerOnly?.name).toBe(
        "Fictional job opportunity — Fictional job homeowner",
      );
      expect(customerOnly?.address).toBe("");

      const long = await ensure(
        (await seedContract({ designTitle: "Long design ".repeat(40) }))
          .contractId,
      );
      const [clipped] = await db
        .select()
        .from(s.projects)
        .where(eq(s.projects.id, long.projectId));
      expect((clipped?.name ?? "").length).toBeLessThanOrEqual(200);
      expect(clipped?.name).toMatch(/^Long design /);
    });

    it("refuses a job whose frozen customer or property disagrees with the contract", async () => {
      const otherCustomerRef = crypto.randomUUID();
      const wrongCustomer = await seedContract({
        customerRef: otherCustomerRef,
      });
      const customerError = await rejection(ensure(wrongCustomer.contractId));
      expect(customerError).toBeInstanceOf(JobError);
      expect(jobErrorResponse(customerError).status).toBe(422);

      const foreignProperty = await seedContract({
        site: {
          propertyId: otherProperty,
          label: "Somebody else's yard",
          address: "9 Other Way, Lubbock, TX 79401",
        },
      });
      const propertyError = await rejection(ensure(foreignProperty.contractId));
      expect(propertyError).toBeInstanceOf(JobError);
      expect(jobErrorResponse(propertyError).status).toBe(422);
      expect(
        await db
          .select()
          .from(c.jobs)
          .where(eq(c.jobs.contractId, foreignProperty.contractId)),
      ).toHaveLength(0);

      const missingProperty = await seedContract({
        site: {
          propertyId: crypto.randomUUID(),
          label: "Gone",
          address: "2 Gone Way",
        },
      });
      expect(
        await rejection(ensure(missingProperty.contractId)),
      ).toBeInstanceOf(JobError);
    });

    it("refuses a version that has no frozen source document", async () => {
      const seed = await seedContract({
        rawSnapshot: { schemaVersion: 1, site: null },
      });
      const error = await rejection(ensure(seed.contractId));
      expect(error).toBeInstanceOf(JobError);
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

    it("files the project under the opportunity's division and records one creation activity", async () => {
      const seed = await seedContract({ division: "concrete-coating" });
      const created = await ensure(seed.contractId);
      await ensure(seed.contractId);
      const project = first(
        await db
          .select()
          .from(s.projects)
          .where(
            and(
              eq(s.projects.tenantId, tenantId),
              eq(s.projects.id, created.projectId),
            ),
          ),
      );
      expect(project.division).toBe("concrete-coating");
      const rows = await db
        .select()
        .from(s.activity)
        .where(
          and(
            eq(s.activity.tenantId, tenantId),
            eq(s.activity.projectId, created.projectId),
          ),
        );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.eventType).toBe("projects.created");
      expect(rows[0]?.actorId).toBe(managerId);
      expect(rows[0]?.summary).toContain("Project created from contract");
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
