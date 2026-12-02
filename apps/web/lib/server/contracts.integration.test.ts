import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as c from "../../../../packages/database/src/schema-contracts";
import { ContractError } from "../../../../packages/domain/src/contract";
import { closeDatabase, getDatabase, type Database } from "./db";
import {
  acceptanceRecordedFromIp,
  contractAction,
  contractsErrorResponse,
  createContract,
  getContract,
  listContracts,
} from "./contracts";
import { mutateLead } from "./crm";
import { redactCrmPersonalData } from "./crm-redaction";
import { JobError } from "../../../../packages/domain/src/job";
import { OperationError, type Context } from "./operations";

/**
 * The recorded acceptance IP is evidence, so it must come only from the edge
 * header the runtime writes. Client-set forwarding headers are forgeable.
 */
describe("Contract acceptance IP evidence", () => {
  function requestWith(headers: Record<string, string>) {
    return new Request("https://apex.test/api/contracts/action", {
      method: "POST",
      headers,
    });
  }

  it("reads the cloudflare edge address", () => {
    expect(
      acceptanceRecordedFromIp(
        requestWith({ "cf-connecting-ip": "203.0.113.7" }),
      ),
    ).toBe("203.0.113.7");
  });

  it("trims surrounding whitespace from the edge address", () => {
    expect(
      acceptanceRecordedFromIp(
        requestWith({ "cf-connecting-ip": "  203.0.113.7  " }),
      ),
    ).toBe("203.0.113.7");
  });

  it("ignores a client-supplied x-forwarded-for header", () => {
    expect(
      acceptanceRecordedFromIp(
        requestWith({ "x-forwarded-for": "198.51.100.9, 10.0.0.1" }),
      ),
    ).toBeNull();
  });

  it("prefers the edge address over any forwarding header", () => {
    expect(
      acceptanceRecordedFromIp(
        requestWith({
          "cf-connecting-ip": "203.0.113.7",
          "x-forwarded-for": "198.51.100.9",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  it("returns null when the edge header is blank", () => {
    expect(
      acceptanceRecordedFromIp(
        requestWith({
          "cf-connecting-ip": "   ",
          "x-forwarded-for": "198.51.100.9",
        }),
      ),
    ).toBeNull();
  });

  it("returns null when no address header is present", () => {
    expect(acceptanceRecordedFromIp(requestWith({}))).toBeNull();
  });
});

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_OTHER = "d".repeat(64);
const ACCEPTED_AT = "2026-01-01T00:00:00Z";
const SIGNER_IP = "203.0.113.7";

/** A frozen snapshot shaped exactly as proposal generation writes it. */
function snapshotFixture(
  customerId: string,
  opportunityId: string,
  propertyId: string,
  totalMinor: number,
) {
  return {
    source: {
      schemaVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
      customer: { id: customerId, name: "Fictional contract homeowner" },
      opportunity: { id: opportunityId, title: "Fictional pool build" },
      site: {
        propertyId,
        label: "Home",
        address: "1 Fictional Way, Lubbock, TX 79401",
      },
      design: { status: "unavailable", reason: "fixture" },
      takeoff: { status: "unavailable", reason: "fixture" },
      bom: { status: "unavailable", reason: "fixture" },
      materials: { status: "unavailable", reason: "fixture" },
      pricing: { status: "unavailable", reason: "fixture" },
      financial: {
        status: "available",
        reference: { kind: "manual", reference: "fixture" },
        verified: true,
        value: {
          currency: "USD",
          lines: [
            {
              id: "line-1",
              scopeId: "scope-1",
              description: "Pool excavation",
              kind: "direct",
              amount: { currency: "USD", amountMinor: totalMinor - 50000 },
              reimbursable: true,
              source: {
                module: "estimating",
                recordId: "quote-1",
                revision: "1",
                provenance: "Fictional verified subcontractor quote",
              },
            },
          ],
          terms: {
            id: "terms-1",
            revision: "2026-01",
            sourceReference: "owner-approved",
            fee: {
              kind: "fixed",
              amount: { currency: "USD", amountMinor: 50000 },
            },
            disclosure: "total-only",
          },
          committed: null,
          actual: null,
          forecast: null,
        },
      },
      scope: { inclusions: [], exclusions: [], allowances: [] },
      assets: {
        rendererVersion: "fixture-v1",
        logo: { path: "logo.svg", sha256: HASH_A },
        fonts: [],
      },
      expiresAt: null,
    },
    validationReceipt: {
      state: "Ready",
      requested: "contract-ready",
      issues: [],
    },
  };
}

/**
 * A snapshot as issued before allowances were checked: Ready, yet an allowance note is
 * still the placeholder and its (extra) allowance line is not counted in the total.
 */
function withOpenAllowance(fixture: ReturnType<typeof snapshotFixture>) {
  const snapshot = structuredClone(fixture) as unknown as {
    source: {
      scope: { allowances: Record<string, unknown>[] };
      financial: { value: { lines: Record<string, unknown>[] } };
    };
  };
  snapshot.source.financial.value.lines.push({
    id: "allowance-1",
    scopeId: "scope-2",
    description: "Open allowance",
    kind: "allowance",
    amount: { currency: "USD", amountMinor: 30000 },
    reimbursable: false,
    source: {
      module: "estimating",
      recordId: "quote-2",
      revision: "1",
      provenance: "Fictional verified subcontractor quote",
    },
  });
  snapshot.source.scope.allowances.push({
    id: "open-allowance",
    description: "Open allowance",
    financialLineId: "allowance-1",
    qualification:
      "The qualification for this allowance has not been entered yet.",
  });
  return snapshot;
}

describe.skipIf(!process.env.DATABASE_URL)(
  "Contract PostgreSQL lifecycle security and evidence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      otherManagerId = crypto.randomUUID();
    const customerId = crypto.randomUUID(),
      propertyId = crypto.randomUUID(),
      opportunityId = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const member: Context = { tenantId, userId: memberId, role: "member" };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };
    const proposalA = crypto.randomUUID(),
      versionA = crypto.randomUUID();
    const proposalB = crypto.randomUUID(),
      versionB = crypto.randomUUID();
    const proposalC = crypto.randomUUID(),
      versionC = crypto.randomUUID();
    const proposalD = crypto.randomUUID(),
      versionD = crypto.randomUUID();
    const proposalE = crypto.randomUUID(),
      versionE = crypto.randomUUID();
    // A customer document exactly as the previous renderer's generation stored it.
    const storedByPreviousRenderer = {
      schemaVersion: 1,
      id: proposalE,
      version: 1,
      readiness: "ready",
      disclosures: [
        "Link the project property so the proposal names the site.",
      ],
      investment: {
        currency: "USD",
        rows: [
          { label: "Customer reimbursable cost", amountMinor: 100000 },
          { label: "Builder fee", amountMinor: 20000 },
        ],
        totalMinor: 120000,
      },
      contentHash: "d".repeat(64),
    };

    async function seedAcceptedProposal(
      proposalId: string,
      versionId: string,
      contentHash: string,
      totalMinor: number,
      customerDocument: Record<string, unknown> = {},
      openAllowance = false,
      forOpportunity = opportunityId,
      forProperty = propertyId,
    ) {
      await db.insert(p.proposals).values({
        id: proposalId,
        tenantId,
        opportunityId: forOpportunity,
        customerId,
        currentVersion: 1,
        status: "accepted",
        createdBy: managerId,
      });
      await db.insert(p.proposalVersions).values({
        id: versionId,
        tenantId,
        proposalId,
        version: 1,
        snapshot: openAllowance
          ? withOpenAllowance(
              snapshotFixture(
                customerId,
                opportunityId,
                propertyId,
                totalMinor,
              ),
            )
          : snapshotFixture(
              customerId,
              forOpportunity,
              forProperty,
              totalMinor,
            ),
        customerDocument,
        contentHash,
        readiness: "ready",
        createdBy: managerId,
      });
      await db.insert(p.proposalEvents).values({
        id: crypto.randomUUID(),
        tenantId,
        proposalId,
        versionId,
        actorId: managerId,
        eventType: "approved",
        fromState: "internal-review",
        toState: "approved",
        payload: { contentHash },
        idempotencyKey: `approved:${versionId}`,
        requestHash: HASH_C,
      });
    }

    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Contract acceptance" },
        { id: otherTenant, name: "Other contract acceptance" },
      ]);
      await db.insert(s.user).values([
        {
          id: managerId,
          name: "Contract Manager",
          email: `${managerId}@example.test`,
        },
        {
          id: memberId,
          name: "Contract Member",
          email: `${memberId}@example.test`,
        },
        {
          id: otherManagerId,
          name: "Other Contract Manager",
          email: `${otherManagerId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId: managerId, role: "manager" },
        { tenantId, userId: memberId, role: "member" },
        { tenantId: otherTenant, userId: otherManagerId, role: "manager" },
      ]);
      await db.insert(s.customers).values({
        id: customerId,
        tenantId,
        name: "Fictional contract homeowner",
      });
      await db.insert(s.properties).values({
        id: propertyId,
        tenantId,
        customerId,
        street: "1 Fictional Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
        normalizedKey: "1 fictional way|79401",
      });
      await db.insert(s.leads).values({
        id: opportunityId,
        customerId,
        propertyId,
        tenantId,
        name: "Fictional contracted pool",
        email: "contract@example.test",
        division: "designer-pools",
        details: "Independent contract fixture",
        source: "test",
      });
      await seedAcceptedProposal(proposalA, versionA, HASH_A, 250000);
      await seedAcceptedProposal(proposalB, versionB, HASH_B, 275000);
      await seedAcceptedProposal(proposalC, versionC, HASH_C, 300000);
      await seedAcceptedProposal(proposalD, versionD, HASH_OTHER, 325000);
      await seedAcceptedProposal(
        proposalE,
        versionE,
        "d".repeat(64),
        120000,
        storedByPreviousRenderer,
        true,
      );
    });

    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          c.jobs,
          s.projects,
          s.leadActivities,
          c.contractAcceptances,
          c.contracts,
          p.proposalEvents,
          p.proposalVersions,
          p.proposals,
        ])
          await tx
            .delete(table)
            .where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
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

    it("creates a contract from a version issued by the previous renderer, with an open uncounted allowance, and leaves its document untouched", async () => {
      const contract = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalE,
        versionId: versionE,
        termsRevision: "2026-01",
      });
      expect(contract).toMatchObject({
        versionId: versionE,
        contentHash: "d".repeat(64),
        total: { currency: "USD", amountMinor: 120000 },
      });
      const [row] = await db
        .select()
        .from(p.proposalVersions)
        .where(sql`${p.proposalVersions.id} = ${versionE}`);
      expect(row.customerDocument).toEqual(storedByPreviousRenderer);
    });

    it("freezes an accepted, approved proposal version into a pending contract", async () => {
      const contract = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalA,
        versionId: versionA,
        termsRevision: "2026-01",
      });
      expect(contract).toMatchObject({
        proposalId: proposalA,
        versionId: versionA,
        contentHash: HASH_A,
        termsRevision: "2026-01",
        state: "pending-signature",
        executedAt: null,
        voidedAt: null,
        total: { currency: "USD", amountMinor: 250000 },
      });
      const live = await listContracts(db, manager, proposalA);
      expect(live).toMatchObject({ id: contract.id });
    });

    it("is idempotent for a replayed key and for the same proposal version", async () => {
      const key = crypto.randomUUID();
      const first = await createContract(db, manager, {
        idempotencyKey: key,
        proposalId: proposalA,
        versionId: versionA,
        termsRevision: "2026-01",
      });
      const replayed = await createContract(db, manager, {
        idempotencyKey: key,
        proposalId: proposalA,
        versionId: versionA,
        termsRevision: "2026-01",
      });
      const freshKey = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalA,
        versionId: versionA,
        termsRevision: "2026-01",
      });
      expect(replayed.id).toBe(first.id);
      expect(freshKey.id).toBe(first.id);
    });

    it("refuses a fresh key for a contracted version under different terms", async () => {
      const first = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalD,
        versionId: versionD,
        termsRevision: "2026-01",
      });
      const sameTerms = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalD,
        versionId: versionD,
        termsRevision: "2026-01",
      });
      expect(sameTerms.id).toBe(first.id);

      const differentTerms = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalD,
        versionId: versionD,
        termsRevision: "2026-02",
      }).catch((error: unknown) => error);
      expect(differentTerms).toBeInstanceOf(OperationError);
      expect((differentTerms as OperationError).status).toBe(409);
      expect((differentTerms as OperationError).message).toBe(
        "This proposal version is already contracted under different terms",
      );
      const live = await listContracts(db, manager, proposalD);
      expect(live).toMatchObject({ id: first.id, termsRevision: "2026-01" });
    });

    it("executes a contract and stores the signer's acceptance evidence", async () => {
      const contract = (await listContracts(db, manager, proposalA)) as {
        id: string;
      };
      const executed = await contractAction(
        db,
        manager,
        contract.id,
        {
          action: "execute",
          idempotencyKey: crypto.randomUUID(),
          signerName: "Fictional Homeowner",
          signerEmail: "homeowner@example.test",
          method: "click-accept",
          acceptedAt: ACCEPTED_AT,
          contentHash: HASH_A,
          evidenceSha256: null,
        },
        SIGNER_IP,
      );
      expect(executed.state).toBe("executed");
      expect(executed.executedAt).not.toBeNull();
      const detail = await getContract(db, manager, contract.id);
      expect(detail.acceptance).toMatchObject({
        signerName: "Fictional Homeowner",
        signerEmail: "homeowner@example.test",
        method: "click-accept",
        contentHash: HASH_A,
        ipAddress: SIGNER_IP,
        recordedBy: managerId,
      });
      // Execution creates exactly one job and project in the same transaction.
      const jobs = await db
        .select()
        .from(c.jobs)
        .where(sql`${c.jobs.contractId} = ${contract.id}`);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].status).toBe("pending-schedule");
      // The job carries the contract's frozen property and a readable project.
      expect(jobs[0].propertyId).toBe(propertyId);
      expect(jobs[0].customerId).toBe(customerId);
      const projects = await db
        .select()
        .from(s.projects)
        .where(sql`${s.projects.id} = ${jobs[0].projectId}`);
      expect(projects).toHaveLength(1);
      expect(projects[0].address).toBe("1 Fictional Way, Lubbock, TX 79401");
      expect(projects[0].name).toBe("Home — Fictional contract homeowner");
    });

    it("rejects a signature for a different content hash with 422", async () => {
      const contract = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalB,
        versionId: versionB,
        termsRevision: "2026-01",
      });
      const failure = await contractAction(
        db,
        manager,
        contract.id,
        {
          action: "execute",
          idempotencyKey: crypto.randomUUID(),
          signerName: "Fictional Homeowner",
          signerEmail: null,
          method: "click-accept",
          acceptedAt: ACCEPTED_AT,
          contentHash: HASH_OTHER,
          evidenceSha256: null,
        },
        SIGNER_IP,
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ContractError);
      expect(contractsErrorResponse(failure).status).toBe(422);
    });

    it("requires a manager and hides other tenants' contracts", async () => {
      const denied = await createContract(db, member, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalB,
        versionId: versionB,
        termsRevision: "2026-01",
      }).catch((error: unknown) => error);
      expect(denied).toBeInstanceOf(OperationError);
      expect((denied as OperationError).status).toBe(403);

      const hidden = await createContract(db, outsider, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalB,
        versionId: versionB,
        termsRevision: "2026-01",
      }).catch((error: unknown) => error);
      expect(hidden).toBeInstanceOf(OperationError);
      expect((hidden as OperationError).status).toBe(404);

      const contract = await createContract(db, manager, {
        idempotencyKey: crypto.randomUUID(),
        proposalId: proposalC,
        versionId: versionC,
        termsRevision: "2026-01",
      });
      const crossTenant = await getContract(db, outsider, contract.id).catch(
        (error: unknown) => error,
      );
      expect(crossTenant).toBeInstanceOf(OperationError);
      expect((crossTenant as OperationError).status).toBe(404);
    });

    it("voids only with a documented reason of sufficient length", async () => {
      const contract = (await listContracts(db, manager, proposalC)) as {
        id: string;
      };
      const target = (await getContract(db, manager, contract.id)).id;
      const short = await contractAction(
        db,
        manager,
        target,
        {
          action: "void",
          idempotencyKey: crypto.randomUUID(),
          reason: "too short",
        },
        null,
      ).catch((error: unknown) => error);
      expect(short).toBeInstanceOf(ZodError);
      expect(contractsErrorResponse(short).status).toBe(422);

      const voided = await contractAction(
        db,
        manager,
        target,
        {
          action: "void",
          idempotencyKey: crypto.randomUUID(),
          reason: "Customer cancelled before mobilization",
        },
        null,
      );
      expect(voided.state).toBe("voided");
      expect(voided.voidReason).toBe("Customer cancelled before mobilization");
      expect(voided.voidedAt).not.toBeNull();
    });

    describe("an executed contract wins its opportunity", () => {
      const executeBody = (hash: string, key = crypto.randomUUID()) => ({
        action: "execute",
        idempotencyKey: key,
        signerName: "Fictional Homeowner",
        signerEmail: "homeowner@example.test",
        method: "click-accept",
        acceptedAt: ACCEPTED_AT,
        contentHash: hash,
        evidenceSha256: null,
      });

      /** A fresh opportunity at `stage` with a pending contract for its accepted proposal. */
      async function seedPending(
        stage: string,
        redacted = false,
        frozenProperty = propertyId,
      ) {
        const leadId = crypto.randomUUID();
        await db.insert(s.leads).values({
          id: leadId,
          customerId,
          propertyId,
          tenantId,
          name: "Fictional stage opportunity",
          email: `${leadId}@example.test`,
          division: "designer-pools",
          details: "Stage fixture",
          source: "test",
          stage,
        });
        if (redacted)
          await db.transaction(async (tx) => {
            await tx.execute(sql`set local session_replication_role = replica`);
            await tx
              .update(s.leads)
              .set({ redactedAt: new Date() })
              .where(sql`${s.leads.id} = ${leadId}`);
          });
        const proposal = crypto.randomUUID();
        const version = crypto.randomUUID();
        const hash = crypto.randomUUID().replaceAll("-", "").repeat(2);
        await seedAcceptedProposal(
          proposal,
          version,
          hash,
          200000,
          {},
          false,
          leadId,
          frozenProperty,
        );
        const contract = await createContract(db, manager, {
          idempotencyKey: crypto.randomUUID(),
          proposalId: proposal,
          versionId: version,
          termsRevision: "2026-01",
        });
        return { leadId, contractId: contract.id, hash };
      }
      const leadRow = async (leadId: string) =>
        (
          await db
            .select()
            .from(s.leads)
            .where(sql`${s.leads.id} = ${leadId}`)
        )[0];
      const activities = (leadId: string) =>
        db
          .select()
          .from(s.leadActivities)
          .where(sql`${s.leadActivities.leadId} = ${leadId}`);

      it("moves the opportunity to won once, as the acting user, and a retry changes nothing", async () => {
        const seed = await seedPending("qualified");
        const before = await leadRow(seed.leadId);
        const key = crypto.randomUUID();
        await contractAction(
          db,
          manager,
          seed.contractId,
          executeBody(seed.hash, key),
          SIGNER_IP,
        );
        const won = await leadRow(seed.leadId);
        expect(won.stage).toBe("won");
        expect(won.version).toBe(before.version + 1);
        const [entry, ...rest] = await activities(seed.leadId);
        expect(rest).toHaveLength(0);
        expect(entry).toMatchObject({
          actorId: managerId,
          eventType: "lead.updated",
          summary: "Marked won: the customer's contract was executed",
        });
        expect(entry.before).toMatchObject({ stage: "qualified" });
        expect(entry.after).toMatchObject({ stage: "won" });

        // The same key replays the stored answer: no second stage change or activity.
        await contractAction(
          db,
          manager,
          seed.contractId,
          executeBody(seed.hash, key),
          SIGNER_IP,
        );
        expect((await leadRow(seed.leadId)).version).toBe(won.version);
        expect(await activities(seed.leadId)).toHaveLength(1);
      });

      it("leaves an opportunity that is already won, lost or redacted exactly as it was", async () => {
        for (const [stage, redacted] of [
          ["won", false],
          ["lost", false],
          ["proposal", true],
        ] as const) {
          const seed = await seedPending(stage, redacted);
          const before = await leadRow(seed.leadId);
          const executed = await contractAction(
            db,
            manager,
            seed.contractId,
            executeBody(seed.hash),
            SIGNER_IP,
          );
          expect(executed.state).toBe("executed");
          const after = await leadRow(seed.leadId);
          expect(after.stage).toBe(stage);
          expect(after.version).toBe(before.version);
          expect(await activities(seed.leadId)).toHaveLength(0);
        }
      });

      it("never changes the stage when a contract is voided", async () => {
        const pending = await seedPending("proposal");
        await contractAction(
          db,
          manager,
          pending.contractId,
          {
            action: "void",
            idempotencyKey: crypto.randomUUID(),
            reason: "Customer cancelled before signing",
          },
          null,
        );
        expect((await leadRow(pending.leadId)).stage).toBe("proposal");

        const executed = await seedPending("proposal");
        await contractAction(
          db,
          manager,
          executed.contractId,
          executeBody(executed.hash),
          SIGNER_IP,
        );
        await contractAction(
          db,
          manager,
          executed.contractId,
          {
            action: "void",
            idempotencyKey: crypto.randomUUID(),
            reason: "Customer cancelled after signing",
          },
          null,
        );
        expect((await leadRow(executed.leadId)).stage).toBe("won");
        expect(await activities(executed.leadId)).toHaveLength(1);
      });

      it("executes once under a race, with or without the same key", async () => {
        const seed = await seedPending("consultation");
        const sameKey = crypto.randomUUID();
        const settled = await Promise.allSettled([
          contractAction(
            db,
            manager,
            seed.contractId,
            executeBody(seed.hash, sameKey),
            SIGNER_IP,
          ),
          contractAction(
            db,
            manager,
            seed.contractId,
            executeBody(seed.hash, sameKey),
            SIGNER_IP,
          ),
          contractAction(
            db,
            manager,
            seed.contractId,
            executeBody(seed.hash),
            SIGNER_IP,
          ),
        ]);
        // Whichever request gets there first executes; a replay of its key answers
        // with the same contract, and the other key is refused as already executed.
        expect(
          settled.filter((r) => r.status === "fulfilled").length,
        ).toBeGreaterThanOrEqual(1);
        for (const result of settled)
          if (result.status === "rejected")
            expect(result.reason).toBeInstanceOf(ContractError);
        expect(
          await db
            .select()
            .from(p.proposalEvents)
            .where(
              sql`${p.proposalEvents.eventType} = 'contract-executed' and ${p.proposalEvents.payload}->>'contractId' = ${seed.contractId}`,
            ),
        ).toHaveLength(1);
        const lead = await leadRow(seed.leadId);
        expect(lead.stage).toBe("won");
        expect(await activities(seed.leadId)).toHaveLength(1);
        expect(
          await db
            .select()
            .from(c.jobs)
            .where(sql`${c.jobs.contractId} = ${seed.contractId}`),
        ).toHaveLength(1);
      }, 30_000);

      it("refuses a frozen property of another customer: nothing executes, nothing is recorded", async () => {
        const otherCustomer = crypto.randomUUID();
        const otherProperty = crypto.randomUUID();
        await db.insert(s.customers).values({
          id: otherCustomer,
          tenantId,
          name: "Fictional neighbouring homeowner",
        });
        await db.insert(s.properties).values({
          id: otherProperty,
          tenantId,
          customerId: otherCustomer,
          street: "9 Other Way",
          city: "Lubbock",
          state: "TX",
          postalCode: "79401",
          normalizedKey: "9 other way|79401|mismatch",
        });
        const seed = await seedPending("qualified", false, otherProperty);
        const before = await leadRow(seed.leadId);
        const failure = await contractAction(
          db,
          manager,
          seed.contractId,
          executeBody(seed.hash),
          SIGNER_IP,
        ).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(JobError);
        expect(contractsErrorResponse(failure).status).toBe(422);
        const [contract] = await db
          .select()
          .from(c.contracts)
          .where(sql`${c.contracts.id} = ${seed.contractId}`);
        expect(contract.state).toBe("pending-signature");
        expect(
          await db
            .select()
            .from(c.contractAcceptances)
            .where(
              sql`${c.contractAcceptances.contractId} = ${seed.contractId}`,
            ),
        ).toHaveLength(0);
        expect(
          await db
            .select()
            .from(p.proposalEvents)
            .where(
              sql`${p.proposalEvents.eventType} = 'contract-executed' and ${p.proposalEvents.payload}->>'contractId' = ${seed.contractId}`,
            ),
        ).toHaveLength(0);
        expect(
          await db
            .select()
            .from(c.jobs)
            .where(sql`${c.jobs.contractId} = ${seed.contractId}`),
        ).toHaveLength(0);
        const after = await leadRow(seed.leadId);
        expect(after.stage).toBe("qualified");
        expect(after.version).toBe(before.version);
        expect(await activities(seed.leadId)).toHaveLength(0);
      });

      it("does not deadlock with a redaction made at the same moment", async () => {
        const seed = await seedPending("consultation");
        const settled = await Promise.allSettled([
          contractAction(
            db,
            manager,
            seed.contractId,
            executeBody(seed.hash),
            SIGNER_IP,
          ),
          redactCrmPersonalData(
            db,
            { tenantId, leadId: seed.leadId, reference: "DSR-race" },
            { apply: true },
          ),
        ]);
        for (const result of settled)
          if (result.status === "rejected")
            expect(String(result.reason)).not.toMatch(/deadlock/i);
        expect(settled.map((r) => r.status)).toEqual([
          "fulfilled",
          "fulfilled",
        ]);
        const lead = await leadRow(seed.leadId);
        expect(lead.redactedAt).not.toBeNull();
        // Whichever got there first, the win is recorded at most once and the contract executed.
        const won = (await activities(seed.leadId)).filter(
          (entry) =>
            entry.summary ===
            "Marked won: the customer's contract was executed",
        );
        expect(won.length).toBeLessThanOrEqual(1);
        expect(lead.stage).toBe(won.length ? "won" : "consultation");
      }, 30_000);

      it("does not deadlock with a lead edit made at the same moment", async () => {
        const seed = await seedPending("consultation");
        const before = await leadRow(seed.leadId);
        const settled = await Promise.allSettled([
          contractAction(
            db,
            manager,
            seed.contractId,
            executeBody(seed.hash),
            SIGNER_IP,
          ),
          mutateLead(
            db,
            manager,
            { version: before.version, nextFollowUp: "2027-01-15" },
            seed.leadId,
          ),
        ]);
        // The execution always lands. The edit either lands first (and the win
        // follows it) or loses on its stale version; neither waits forever.
        expect(settled[0].status).toBe("fulfilled");
        const lead = await leadRow(seed.leadId);
        expect(lead.stage).toBe("won");
        const won = (await activities(seed.leadId)).filter(
          (entry) =>
            entry.summary ===
            "Marked won: the customer's contract was executed",
        );
        expect(won).toHaveLength(1);
        if (settled[1].status === "rejected")
          expect(lead.version).toBe(before.version + 1);
        else expect(lead.version).toBe(before.version + 2);
      }, 30_000);
    });
  },
);
