import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import * as de from "../../../../packages/database/src/schema-designer-estimates";
import * as est from "../../../../packages/database/src/schema-estimates";
import * as p from "../../../../packages/database/src/schema-proposals";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import { serializeJob } from "../../../../packages/designer-engine/src/jobFile";
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import { appendDesignRevision, createDesign } from "./design";
import { createDesignerEstimate } from "./designer-estimates";
import {
  createEstimate,
  editEstimate,
  estimateAction,
  getEstimate,
  listEstimates,
} from "./estimates";
import { generateProposal, getProposal, proposalAction } from "./proposals";
import { memoryArtifactStorage } from "./artifact-storage";
import { setArtifactStorageForTests } from "./artifact-storage-runtime";
import { getDatabase, closeDatabase, type Database } from "./db";
import type { Context } from "./operations";
import { estimateQuantityFromNumber } from "../../../../packages/domain/src/estimate";
import { calculateProposalFinancials } from "../../../../packages/domain/src/proposal";

type View = Awaited<ReturnType<typeof getEstimate>>;
const uuid = () => crypto.randomUUID();
const envelope = (jobFile: string) => ({
  schemaVersion: 1 as const,
  engineVersion: DESIGNER_ENGINE_VERSION,
  quantityModelVersion: QUANTITY_MODEL_VERSION,
  jobFile,
});
const basis = (reference = "Fictional supplier quote Q-7") => ({
  reference,
  recordedOn: "2026-01-02",
  validThrough: "2099-12-31",
});

describe.skipIf(!process.env.DATABASE_URL)(
  "estimates: pricing, approval evidence and Proposal Studio hook",
  () => {
    let db: Database;
    const tenantId = uuid(),
      otherTenant = uuid();
    const ids = {
      admin: uuid(),
      authorA: uuid(),
      managerB: uuid(),
      member: uuid(),
      outsider: uuid(),
    };
    const opportunityId = uuid(),
      otherOpportunityId = uuid(),
      customerId = uuid(),
      outsiderOpportunityId = uuid();
    const ctx = (
      userId: string,
      role: Context["role"],
      tenant = tenantId,
    ): Context => ({
      tenantId: tenant,
      userId,
      role,
    });
    const admin = ctx(ids.admin, "admin");
    const authorA = ctx(ids.authorA, "manager");
    const managerB = ctx(ids.managerB, "manager");
    const member = ctx(ids.member, "member");
    const outsider = ctx(ids.outsider, "manager", otherTenant);
    const shareSecret = "estimate-share-test-secret-0123456789ab";
    const saved = {
      share: process.env.PROPOSAL_SHARE_SECRET,
      auth: process.env.BETTER_AUTH_SECRET,
    };
    beforeAll(async () => {
      process.env.PROPOSAL_SHARE_SECRET = shareSecret;
      process.env.BETTER_AUTH_SECRET =
        "session-secret-session-secret-0123456789";
      setArtifactStorageForTests(memoryArtifactStorage());
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Estimate acceptance" },
        { id: otherTenant, name: "Other estimate acceptance" },
      ]);
      await db.insert(s.user).values(
        Object.entries(ids).map(([name, id]) => ({
          id,
          name: `Estimate ${name}`,
          email: `${id}@example.test`,
        })),
      );
      await db.insert(s.memberships).values([
        { tenantId, userId: ids.admin, role: "admin" },
        { tenantId, userId: ids.authorA, role: "manager" },
        { tenantId, userId: ids.managerB, role: "manager" },
        { tenantId, userId: ids.member, role: "member" },
        { tenantId: otherTenant, userId: ids.outsider, role: "manager" },
      ]);
      await db.insert(s.customers).values({
        id: customerId,
        tenantId,
        name: "Fictional estimate homeowner",
      });
      await db.insert(s.leads).values([
        {
          id: opportunityId,
          customerId,
          tenantId,
          name: "Fictional estimated pool",
          email: "estimate@example.test",
          division: "designer-pools",
          details: "Estimate fixture",
          source: "test",
        },
        {
          id: otherOpportunityId,
          customerId,
          tenantId,
          name: "Second estimated pool",
          email: "estimate-2@example.test",
          division: "designer-pools",
          details: "Second estimate fixture",
          source: "test",
        },
        {
          id: outsiderOpportunityId,
          tenantId: otherTenant,
          name: "Other tenant pool",
          email: "estimate-3@example.test",
          division: "designer-pools",
          details: "Other tenant fixture",
          source: "test",
        },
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
      const both = sql`${tenantId},${otherTenant}`;
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          p.proposalEvents,
          p.proposalArtifacts,
          p.proposalGenerationRequests,
          p.proposalShareGrants,
          p.proposalVersions,
          p.proposals,
          est.estimateEvents,
          est.estimateLines,
          est.estimates,
          de.designerEstimates,
          d.designRevisions,
          d.designs,
          s.leads,
          s.customers,
          s.memberships,
        ])
          await tx.delete(table).where(sql`${table.tenantId} in (${both})`);
        await tx.delete(s.user).where(
          sql`${s.user.id} in (${sql.join(
            Object.values(ids).map((id) => sql`${id}`),
            sql`,`,
          )})`,
        );
        await tx.delete(s.tenants).where(sql`${s.tenants.id} in (${both})`);
      });
      await closeDatabase();
    });

    async function designerSource(owner = authorA, scale = 0) {
      const job = {
        ...STANDARD_MODEL,
        equipment: undefined,
        pool: {
          ...STANDARD_MODEL.pool,
          lengthFt: STANDARD_MODEL.pool.lengthFt + scale,
          profile: {
            ...STANDARD_MODEL.pool.profile,
            deepRun: STANDARD_MODEL.pool.profile.deepRun + scale,
          },
        },
      };
      const design = await createDesign(db, owner, {
        opportunityId,
        title: "Estimated design",
        description: "Saved geometry for estimating",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: envelope(serializeJob(job)),
      });
      const source = await createDesignerEstimate(db, owner, {
        designRevisionId: design.id,
        idempotencyKey: uuid(),
      });
      return { design, source, job };
    }
    async function newEstimate(
      owner: Context,
      designerEstimateId?: string,
      quantityCodes?: string[],
    ) {
      return createEstimate(db, owner, {
        idempotencyKey: uuid(),
        opportunityId,
        ...(designerEstimateId ? { designerEstimateId, quantityCodes } : {}),
      });
    }
    /** Re-submits the current lines of a view with prices on every line plus fee terms. */
    function pricedEdit(view: View, extra: { lines?: unknown[] } = {}) {
      const lines = view.content.lines.map((line) => ({
        id: line.id,
        scopeId: line.scopeId,
        description: line.description,
        kind: line.kind,
        ...(line.allowance ? { allowance: line.allowance } : {}),
        quantity:
          line.quantity?.source === "design"
            ? { source: "design" as const, code: line.quantity.fact.code }
            : line.quantity,
        price:
          line.quantity?.source === "design"
            ? {
                kind: "unit" as const,
                unitPriceCents: 1000,
                unit: line.quantity.fact.unit,
                basis: basis(),
              }
            : line.price,
      }));
      return {
        version: view.version,
        idempotencyKey: uuid(),
        lines: [...lines, ...(extra.lines ?? [])],
        fee: {
          kind: "percentage" as const,
          rateBps: 1500,
          basisKinds: ["direct" as const, "allowance" as const],
          reference: "Fictional fee terms FT-1",
        },
      };
    }
    const lumpLine = (id: string, amountCents: number, kind = "direct") => ({
      id,
      scopeId: `scope-${id}`,
      description: `Line ${id}`,
      kind,
      ...(kind === "allowance"
        ? {
            allowance: {
              customerLabel: `Allowance ${id}`,
              qualification: "Reconciled to selection",
            },
          }
        : {}),
      quantity: null,
      price: {
        kind: "lump-sum" as const,
        amountCents,
        basis: basis("Fictional fee schedule"),
      },
    });
    async function approvedEstimate(owner = authorA, approver = managerB) {
      const { source, design } = await designerSource(owner);
      const codes = source.quantities.slice(0, 2).map((q) => String(q.code));
      let view = await newEstimate(owner, source.id, codes);
      view = await editEstimate(
        db,
        owner,
        view.id,
        pricedEdit(view, {
          lines: [
            lumpLine("permit", 85000),
            lumpLine("lighting", 250000, "allowance"),
          ],
        }),
      );
      expect(view.evaluation.blockers).toEqual([]);
      view = await estimateAction(db, approver, view.id, {
        action: "approve",
        version: view.version,
        idempotencyKey: uuid(),
        quantitiesReviewed: true,
      });
      return { view, design, source };
    }
    const rejects = async (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: {
          status?: number;
          message?: string;
          cause?: { message?: string };
        }) => error,
      );

    it("seeds a draft only from chosen quantity codes read from the stored source, with no prices", async () => {
      const { source, design } = await designerSource();
      const codes = [source.quantities[0].code, source.quantities[1].code].map(
        String,
      );
      const key = uuid();
      const input = {
        idempotencyKey: key,
        opportunityId,
        designerEstimateId: source.id,
        quantityCodes: codes,
      };
      const [first, retry] = await Promise.all([
        createEstimate(db, authorA, input),
        createEstimate(db, authorA, input),
      ]);
      expect(retry.id).toBe(first.id);
      expect(first.status).toBe("draft");
      expect(
        first.content.lines.map(
          (line) =>
            line.quantity?.source === "design" && line.quantity.fact.code,
        ),
      ).toEqual(codes);
      for (const line of first.content.lines) {
        expect(line.price).toBeNull();
        const quantity = line.quantity;
        if (quantity?.source !== "design") throw new Error("design line");
        const stored = source.quantities.find(
          (q) => q.code === quantity.fact.code,
        )!;
        expect(quantity.fact.unit).toBe(stored.unit);
        expect(quantity.fact.sourceRevisionId).toBe(design.id);
        expect(quantity.fact.calcDigest).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(first.evaluation.blockers.map((b) => b.code)).toContain(
        "price-missing",
      );
      expect(first.evaluation.blockers.map((b) => b.code)).toContain(
        "fee-missing",
      );
      expect(first.evaluation.totals).toBeNull();
      expect(first.source?.stale).toBe(false);
      // lines are projected relationally, with no invented amounts
      const projected = await db
        .select()
        .from(est.estimateLines)
        .where(eq(est.estimateLines.estimateId, first.id));
      expect(projected).toHaveLength(2);
      expect(
        projected.every(
          (line) => line.extendedCents === null && line.unitPriceCents === null,
        ),
      ).toBe(true);
      await expect(
        createEstimate(db, authorA, { ...input, quantityCodes: [codes[0]] }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        createEstimate(db, authorA, {
          ...input,
          idempotencyKey: uuid(),
          quantityCodes: ["no.such.code"],
        }),
      ).rejects.toMatchObject({ status: 422 });
      await expect(
        createEstimate(db, authorA, {
          ...input,
          idempotencyKey: uuid(),
          quantityCodes: [codes[0], codes[0]],
        }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("denies members, other tenants and wrong-tenant sources", async () => {
      const { source } = await designerSource();
      const view = await newEstimate(authorA, source.id, [
        String(source.quantities[0].code),
      ]);
      await expect(newEstimate(member)).rejects.toMatchObject({ status: 403 });
      await expect(getEstimate(db, member, view.id)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        listEstimates(db, member, opportunityId),
      ).rejects.toMatchObject({ status: 403 });
      await expect(getEstimate(db, outsider, view.id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        editEstimate(db, outsider, view.id, {
          version: 1,
          idempotencyKey: uuid(),
          lines: [],
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        estimateAction(db, outsider, view.id, {
          action: "revise",
          version: 1,
          idempotencyKey: uuid(),
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        createEstimate(db, outsider, {
          idempotencyKey: uuid(),
          opportunityId,
          designerEstimateId: source.id,
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        createEstimate(db, authorA, {
          idempotencyKey: uuid(),
          opportunityId: otherOpportunityId,
          designerEstimateId: source.id,
        }),
      ).rejects.toMatchObject({ status: 404 });
      expect((await listEstimates(db, outsider, opportunityId)).length).toBe(0);
    });

    it("prices a manual estimate exactly: 10.5 x 1,234 c, allowance and tax stay labelled, fee 10% rounds once", async () => {
      let view = await newEstimate(authorA);
      view = await editEstimate(db, authorA, view.id, {
        version: view.version,
        idempotencyKey: uuid(),
        lines: [
          {
            id: "trim",
            scopeId: "scope-trim",
            description: "Trim",
            kind: "direct",
            quantity: {
              source: "manual",
              value: "10.50",
              unit: "lf",
              provenance: "Tape measure, estimator, site visit",
            },
            price: {
              kind: "unit",
              unitPriceCents: 1234,
              unit: "lf",
              basis: basis(),
            },
          },
          lumpLine("permit", 100000),
          lumpLine("lighting", 50000, "allowance"),
        ],
        fee: {
          kind: "percentage",
          rateBps: 1000,
          basisKinds: ["direct", "allowance"],
          reference: "Fee terms FT-9",
        },
      });
      // 10.5 x 1234 = 12,957; base = 12,957 + 100,000 + 50,000 = 162,957; 10% = 16,295.7 -> 16,296
      expect(view.evaluation.totals).toMatchObject({
        directCents: 112957,
        allowanceCents: 50000,
        feeCents: 16296,
        totalCents: 179253,
        markupBps: 1000,
        impliedMarginBps: 909,
      });
      expect(view.content.lines[0].quantity).toMatchObject({ value: "10.5" });
      // price authorship is stamped from the session, never taken from the client
      expect(
        (view.content.lines[0].price as { basis: { recordedBy: string } }).basis
          .recordedBy,
      ).toBe(ids.authorA);
      const rows = await db
        .select()
        .from(est.estimateLines)
        .where(eq(est.estimateLines.estimateId, view.id));
      expect(
        rows.map((row) => Number(row.extendedCents)).sort((a, b) => a - b),
      ).toEqual([12957, 50000, 100000]);
    });

    it("refuses a stale edit with 409, rejects forged facts, and replays an idempotent edit", async () => {
      const { source } = await designerSource();
      const view = await newEstimate(authorA, source.id, [
        String(source.quantities[0].code),
      ]);
      const edit = pricedEdit(view);
      const edited = await editEstimate(db, authorA, view.id, edit);
      expect(edited.version).toBe(view.version + 1);
      expect((await editEstimate(db, authorA, view.id, edit)).version).toBe(
        edited.version,
      );
      await expect(
        editEstimate(db, managerB, view.id, {
          ...pricedEdit(view),
          idempotencyKey: uuid(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        editEstimate(db, authorA, view.id, { ...edit, fee: null }),
      ).rejects.toMatchObject({ status: 409 });
      const line = pricedEdit(edited).lines[0] as Record<string, unknown>;
      for (const forged of [
        {
          ...line,
          quantity: {
            source: "design",
            code: String(source.quantities[0].code),
            fact: { value: "1" },
          },
        },
        { ...line, quantity: { source: "design", code: "not.a.real.code" } },
      ])
        await expect(
          editEstimate(db, authorA, view.id, {
            ...pricedEdit(edited),
            lines: [forged],
          }),
        ).rejects.toMatchObject({ status: expect.any(Number) });
      // facts are rebuilt from the pinned immutable source, not taken from the request
      const restated = await getEstimate(db, authorA, view.id);
      const fact = (
        restated.content.lines[0].quantity as {
          fact: { code: string; value: string };
        }
      ).fact;
      expect(fact.value).toBe(
        estimateQuantityFromNumber(
          source.quantities.find((q) => q.code === fact.code)!.value as number,
        ),
      );
    });

    it("blocks approval until every line is priced with a basis and fee terms are explicit (A8: zero amounts need a decision)", async () => {
      const { source } = await designerSource();
      let view = await newEstimate(authorA, source.id, [
        String(source.quantities[0].code),
      ]);
      const attempt = (v: View) =>
        rejects(
          estimateAction(db, managerB, v.id, {
            action: "approve",
            version: v.version,
            idempotencyKey: uuid(),
            quantitiesReviewed: true,
          }),
        );
      expect((await attempt(view))?.status).toBe(422);
      view = await editEstimate(db, authorA, view.id, {
        ...pricedEdit(view, { lines: [lumpLine("zero", 0)] }),
      });
      expect(view.evaluation.blockers.map((b) => b.code)).toContain(
        "price-zero-needs-decision",
      );
      expect((await attempt(view))?.message).toMatch(/zero price/i);
      // an explicit decision resolves it
      view = await editEstimate(db, authorA, view.id, {
        ...pricedEdit(view),
        lines: [
          ...pricedEdit(view).lines.filter(
            (line) => (line as { id: string }).id !== "zero",
          ),
          {
            ...lumpLine("zero", 0),
            price: {
              kind: "not-applicable",
              reason: "Customer supplies it",
              decidedOn: "2026-01-03",
            },
          },
        ],
      });
      expect(view.evaluation.blockers).toEqual([]);
      expect(
        view.evaluation.lines.find((line) => line.id === "zero"),
      ).toMatchObject({ status: "not-applicable", extendedCents: 0 });
    });

    it("enforces separation of duties in the API and the database, with a recorded owner exception", async () => {
      const { source } = await designerSource();
      const approveAs = (who: Context, v: View, extra: object = {}) =>
        rejects(
          estimateAction(db, who, v.id, {
            action: "approve",
            version: v.version,
            idempotencyKey: uuid(),
            quantitiesReviewed: true,
            ...extra,
          }),
        );
      let view = await newEstimate(authorA, source.id, [
        String(source.quantities[0].code),
      ]);
      view = await editEstimate(db, authorA, view.id, pricedEdit(view));
      // the author cannot approve; a manager cannot claim the owner exception
      expect((await approveAs(authorA, view))?.status).toBe(403);
      expect(
        (await approveAs(authorA, view, { ownerException: true }))?.status,
      ).toBe(403);
      // the last editor counts as the author
      const edited = await editEstimate(db, managerB, view.id, {
        ...pricedEdit(view),
        idempotencyKey: uuid(),
      });
      expect((await approveAs(managerB, edited))?.status).toBe(403);
      // database layer: the same approval written directly is refused
      const row = (
        await db
          .select()
          .from(est.estimates)
          .where(eq(est.estimates.id, view.id))
      )[0];
      const forceApprove = (approver: string, role: string, self: boolean) =>
        db.execute(sql`update estimates set status = 'approved', digest = ${"a".repeat(64)},
          totals = ${JSON.stringify({ directCents: 0, allowanceCents: 0, taxCents: 0 })}::jsonb,
          approved_by = ${approver}, approver_role = ${role}, approved_at = now(), quantities_reviewed = true,
          self_approved = ${self}, lock_version = lock_version + 1 where id = ${view.id}`);
      const asAuthor = await rejects(
        forceApprove(row.createdBy, "manager", false),
      );
      expect(
        String((asAuthor as { cause?: { message?: string } }).cause?.message),
      ).toContain("cannot be approved by the person who prepared it");
      const lastEditor = await rejects(
        forceApprove(ids.managerB, "manager", false),
      );
      expect(
        String((lastEditor as { cause?: { message?: string } }).cause?.message),
      ).toContain("cannot be approved by the person who prepared it");
      const exceptionForManager = await rejects(
        forceApprove(ids.authorA, "manager", true),
      );
      expect(
        String(
          (exceptionForManager as { cause?: { message?: string } }).cause
            ?.message,
        ),
      ).toContain("cannot be approved by the person who prepared it");
      const wrongRole = await rejects(
        forceApprove(ids.admin, "manager", false),
      );
      expect(
        String((wrongRole as { cause?: { message?: string } }).cause?.message),
      ).toContain("approver role must match");
      const falseException = await rejects(
        forceApprove(ids.admin, "admin", true),
      );
      expect(
        String(
          (falseException as { cause?: { message?: string } }).cause?.message,
        ),
      ).toContain("self_approved applies only");
      // an administrator who authored an estimate may approve it only as a recorded exception
      let own = await newEstimate(admin, source.id, [
        String(source.quantities[0].code),
      ]);
      own = await editEstimate(db, admin, own.id, pricedEdit(own));
      expect((await approveAs(admin, own))?.status).toBe(403);
      const approved = await estimateAction(db, admin, own.id, {
        action: "approve",
        version: own.version,
        idempotencyKey: uuid(),
        quantitiesReviewed: false,
        ownerException: true,
      });
      expect(approved).toMatchObject({ status: "approved" });
      expect(approved.approval).toMatchObject({
        selfApproved: true,
        quantitiesReviewed: false,
        role: "admin",
      });
      expect(approved.events.at(-1)).toMatchObject({
        type: "approved",
        actorId: ids.admin,
      });
      expect(approved.events.at(-1)?.payload).toMatchObject({
        ownerException: true,
        selfApproved: true,
      });
      // a different manager approves ordinarily, with no exception recorded
      const other = await approvedEstimate();
      expect(other.view.approval).toMatchObject({
        selfApproved: false,
        quantitiesReviewed: true,
        approvedBy: ids.managerB,
      });
      expect(other.view.digest).toMatch(/^[0-9a-f]{64}$/);
    });

    it("retains approved evidence: edits, direct SQL changes and deletes are refused; approval is idempotent; 409 on a stale version", async () => {
      const { view } = await approvedEstimate();
      expect(view.status).toBe("approved");
      await expect(
        editEstimate(db, authorA, view.id, {
          version: view.version,
          idempotencyKey: uuid(),
          fee: null,
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        estimateAction(db, managerB, view.id, {
          action: "approve",
          version: view.version,
          idempotencyKey: uuid(),
          quantitiesReviewed: true,
        }),
      ).rejects.toMatchObject({ status: 409 });
      const failures = [
        db.execute(
          sql`update estimates set content = '{}'::jsonb, lock_version = lock_version + 1 where id = ${view.id}`,
        ),
        db.execute(
          sql`update estimates set approved_by = ${ids.admin} where id = ${view.id}`,
        ),
        db.execute(sql`delete from estimates where id = ${view.id}`),
        db.execute(
          sql`update estimate_lines set extended_cents = 1 where estimate_id = ${view.id}`,
        ),
        db.execute(
          sql`delete from estimate_lines where estimate_id = ${view.id}`,
        ),
        db.execute(
          sql`insert into estimate_lines (id, tenant_id, estimate_id, line_id, position, scope_id, kind, description) values (${uuid()}, ${tenantId}, ${view.id}, 'x', 99, 'x', 'direct', 'x')`,
        ),
        db.execute(
          sql`update estimate_events set payload = '{}'::jsonb where estimate_id = ${view.id}`,
        ),
        db.execute(
          sql`delete from estimate_events where estimate_id = ${view.id}`,
        ),
        db.execute(sql`truncate estimate_events`),
      ];
      for (const failure of failures) {
        const error = await rejects(failure);
        expect(error, "database must refuse").not.toBeNull();
        expect(
          String((error as { cause?: { message?: string } }).cause?.message),
        ).toMatch(/immutable|retained evidence|cannot be/);
      }
      const row = (
        await db
          .select()
          .from(est.estimates)
          .where(eq(est.estimates.id, view.id))
      )[0];
      expect(row.digest).toBe(view.digest);
      expect(row.lockVersion).toBe(view.version);
      // approval replays: same key, same result, no second approval event
      const events = await db
        .select()
        .from(est.estimateEvents)
        .where(
          and(
            eq(est.estimateEvents.estimateId, view.id),
            eq(est.estimateEvents.eventType, "approved"),
          ),
        );
      expect(events).toHaveLength(1);
      const replay = await estimateAction(db, managerB, view.id, {
        action: "approve",
        version: view.version - 1,
        idempotencyKey: events[0].idempotencyKey,
        quantitiesReviewed: true,
      });
      expect(replay.digest).toBe(view.digest);
      await expect(
        estimateAction(db, managerB, view.id, {
          action: "approve",
          version: view.version - 1,
          idempotencyKey: events[0].idempotencyKey,
          quantitiesReviewed: false,
        }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("keeps approved totals equal to the line sums in the database", async () => {
      let view = await newEstimate(authorA);
      view = await editEstimate(db, authorA, view.id, {
        version: view.version,
        idempotencyKey: uuid(),
        lines: [lumpLine("a", 10000)],
        fee: { kind: "fixed", amountCents: 500, reference: "Fixed fee FT-2" },
      });
      const lying = await rejects(
        db.execute(sql`update estimates set status = 'approved', digest = ${"b".repeat(64)},
          totals = ${JSON.stringify({ directCents: 99999, allowanceCents: 0, taxCents: 0 })}::jsonb,
          approved_by = ${ids.managerB}, approver_role = 'manager', approved_at = now(), quantities_reviewed = true,
          lock_version = lock_version + 1 where id = ${view.id}`),
      );
      expect(
        String((lying as { cause?: { message?: string } }).cause?.message),
      ).toContain("must equal the sum");
    });

    it("blocks a stale design, re-pins to the current revision, and revises without touching the approved evidence", async () => {
      const { source, design } = await designerSource();
      let view = await newEstimate(
        authorA,
        source.id,
        source.quantities.slice(0, 2).map((q) => String(q.code)),
      );
      view = await editEstimate(db, authorA, view.id, pricedEdit(view));
      // the design moves on: a newer saved revision
      const next = await appendDesignRevision(db, authorA, design.designId, {
        version: 1,
        title: "Estimated design, longer",
        description: "Saved geometry for estimating",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: envelope(
          serializeJob({
            ...STANDARD_MODEL,
            equipment: undefined,
            pool: {
              ...STANDARD_MODEL.pool,
              lengthFt: STANDARD_MODEL.pool.lengthFt + 1,
              profile: {
                ...STANDARD_MODEL.pool.profile,
                deepRun: STANDARD_MODEL.pool.profile.deepRun + 1,
              },
            },
          }),
        ),
      });
      const stale = await getEstimate(db, authorA, view.id);
      expect(stale.source).toMatchObject({ stale: true, repinCandidate: null });
      expect(stale.evaluation.blockers.map((b) => b.code)).toContain(
        "design-revision-stale",
      );
      expect(
        (
          await rejects(
            estimateAction(db, managerB, view.id, {
              action: "approve",
              version: stale.version,
              idempotencyKey: uuid(),
              quantitiesReviewed: true,
            }),
          )
        )?.message,
      ).toMatch(/newer design revision/);
      // re-pin needs a quantity source made from the current revision
      await expect(
        estimateAction(db, authorA, view.id, {
          action: "repin",
          version: stale.version,
          idempotencyKey: uuid(),
          designerEstimateId: source.id,
        }),
      ).rejects.toMatchObject({ status: 422 });
      const fresh = await createDesignerEstimate(db, authorA, {
        designRevisionId: next.id,
        idempotencyKey: uuid(),
      });
      const candidate = await getEstimate(db, authorA, view.id);
      expect(candidate.source?.repinCandidate).toMatchObject({ id: fresh.id });
      const repinned = await estimateAction(db, authorA, view.id, {
        action: "repin",
        version: candidate.version,
        idempotencyKey: uuid(),
        designerEstimateId: fresh.id,
      });
      expect(repinned.source).toMatchObject({
        stale: false,
        designRevisionId: next.id,
      });
      expect(repinned.evaluation.blockers).toEqual([]);
      const pinned = (
        repinned.content.lines[0].quantity as {
          fact: { sourceRevisionId: string };
        }
      ).fact;
      expect(pinned.sourceRevisionId).toBe(next.id);
      const approved = await estimateAction(db, managerB, view.id, {
        action: "approve",
        version: repinned.version,
        idempotencyKey: uuid(),
        quantitiesReviewed: true,
      });
      // revise: a new draft that supersedes the approved digest; the original is untouched
      const key = uuid();
      const revised = await estimateAction(db, managerB, view.id, {
        action: "revise",
        version: approved.version,
        idempotencyKey: key,
      });
      expect(revised).toMatchObject({
        status: "draft",
        revision: 2,
        supersedesId: view.id,
        supersedesDigest: approved.digest,
      });
      expect(revised.id).not.toBe(view.id);
      expect(
        (
          await estimateAction(db, managerB, view.id, {
            action: "revise",
            version: approved.version,
            idempotencyKey: key,
          })
        ).id,
      ).toBe(revised.id);
      await expect(
        estimateAction(db, managerB, view.id, {
          action: "revise",
          version: approved.version,
          idempotencyKey: uuid(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      const original = await getEstimate(db, managerB, view.id);
      expect(original).toMatchObject({
        status: "approved",
        digest: approved.digest,
        revision: 1,
      });
      const bad = await rejects(
        db.execute(sql`insert into estimates (id, tenant_id, opportunity_id, estimate_key, revision, status, content, supersedes_id, supersedes_digest, created_by, updated_by, idempotency_key, request_hash)
          values (${uuid()}, ${tenantId}, ${opportunityId}, ${view.estimateKey}, 3, 'draft', '{}'::jsonb, ${view.id}, ${"c".repeat(64)}, ${ids.authorA}, ${ids.authorA}, ${uuid()}, ${"d".repeat(64)})`),
      );
      expect(
        String((bad as { cause?: { message?: string } }).cause?.message),
      ).toContain("must supersede the preceding approved revision");
    });

    it("prices a proposal from the approved estimate, pins its digest, and refuses to share anything unpriced", async () => {
      const { view } = await approvedEstimate();
      const unpriced = await generateProposal(db, authorA, {
        opportunityId,
        requestedType: "preliminary",
        idempotencyKey: uuid(),
      });
      expect(unpriced).toMatchObject({ priced: false, estimateId: null });
      const advance = async (id: string, versionId: string) => {
        // Proposal approval needs a second person: one submits, another approves.
        for (const [who, action] of [
          [authorA, "submit"],
          [managerB, "approve"],
        ] as const)
          await proposalAction(db, who, id, {
            action,
            versionId,
            idempotencyKey: uuid(),
          });
      };
      await advance(unpriced.id, unpriced.versionId);
      await expect(
        proposalAction(db, authorA, unpriced.id, {
          action: "share",
          versionId: unpriced.versionId,
          idempotencyKey: uuid(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringMatching(/no approved pricing/),
      });

      const input = {
        opportunityId,
        estimateId: view.id,
        requestedType: "preliminary" as const,
        idempotencyKey: uuid(),
      };
      const [created, replay] = await Promise.all([
        generateProposal(db, authorA, input),
        generateProposal(db, authorA, input),
      ]);
      expect(replay.versionId).toBe(created.versionId);
      expect(created).toMatchObject({
        priced: true,
        estimateId: view.id,
        estimateDigest: view.digest,
        readiness: "Preliminary",
      });
      const [version] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, created.versionId));
      expect(version).toMatchObject({
        estimateId: view.id,
        estimateDigest: view.digest,
        priced: true,
      });
      const detail = await getProposal(db, authorA, created.id);
      expect(detail).toMatchObject({ priced: true, estimateId: view.id });
      expect(detail.document.investment?.totalMinor).toBe(
        (view.totals as { totalCents: number }).totalCents,
      );
      const source = (
        version.snapshot as {
          source: {
            financial: {
              value: Parameters<typeof calculateProposalFinancials>[0];
            };
            scope: { allowances: unknown[] };
          };
        }
      ).source;
      expect(
        calculateProposalFinancials(source.financial.value)
          .estimatedCustomerTotal.amountMinor,
      ).toBe((view.totals as { totalCents: number }).totalCents);
      expect(source.scope.allowances).toHaveLength(1);
      // the same key cannot be replayed against different inputs
      await expect(
        generateProposal(db, authorA, {
          ...input,
          requestedType: "contract-ready",
        }),
      ).rejects.toMatchObject({ status: 409 });
      // a priced version advances and shares
      await advance(created.id, created.versionId);
      const shared = await proposalAction(db, authorA, created.id, {
        action: "share",
        versionId: created.versionId,
        idempotencyKey: uuid(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      expect(shared.reviewUrl).toMatch(/proposal-review/);
      // database: only an approved estimate of the same opportunity can be pinned
      const wrong = await rejects(
        db.execute(
          sql`update proposal_versions set estimate_id = null where id = ${created.versionId}`,
        ),
      );
      expect(wrong).not.toBeNull();
    });

    it("keeps unapproved, stale, tampered, mixed and cross-opportunity estimates out of proposals", async () => {
      const { source } = await designerSource();
      let draft = await newEstimate(authorA, source.id, [
        String(source.quantities[0].code),
      ]);
      draft = await editEstimate(db, authorA, draft.id, pricedEdit(draft));
      const generate = (
        estimateId: string,
        extra: object = {},
        opportunity = opportunityId,
      ) =>
        generateProposal(db, authorA, {
          opportunityId: opportunity,
          estimateId,
          requestedType: "preliminary",
          idempotencyKey: uuid(),
          ...extra,
        });
      await expect(generate(draft.id)).rejects.toMatchObject({
        status: 422,
        message: expect.stringMatching(/approved estimate/),
      });
      // A8: a zero-amount direct line is never issuable without an explicit decision; it
      // blocks approval, so no approved estimate (and no proposal) can carry it.
      const zeroed = await editEstimate(
        db,
        authorA,
        draft.id,
        pricedEdit(draft, { lines: [lumpLine("zero-direct", 0)] }),
      );
      expect(zeroed.evaluation.blockers.map((b) => b.code)).toContain(
        "price-zero-needs-decision",
      );
      await expect(
        estimateAction(db, managerB, zeroed.id, {
          action: "approve",
          version: zeroed.version,
          idempotencyKey: uuid(),
          quantitiesReviewed: true,
        }),
      ).rejects.toMatchObject({ status: 422 });
      await expect(generate(zeroed.id)).rejects.toMatchObject({
        status: 422,
        message: expect.stringMatching(/approved estimate/),
      });
      const { view } = await approvedEstimate();
      await expect(
        generate(view.id, {
          manual: { sourceReference: "pasted", verified: true, financial: {} },
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        generate(view.id, {}, otherOpportunityId),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        generateProposal(db, outsider, {
          opportunityId: outsiderOpportunityId,
          estimateId: view.id,
          requestedType: "preliminary",
          idempotencyKey: uuid(),
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        generate(view.id, { designRevisionId: uuid() }),
      ).rejects.toMatchObject({ status: 409 });
      // tampering with approved content (bypassing the triggers) is detected by the digest
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.execute(
          sql`update estimates set content = jsonb_set(content, '{fee,rateBps}', '1' ) where id = ${view.id}`,
        );
      });
      await expect(generate(view.id)).rejects.toMatchObject({
        status: 422,
        message: expect.stringMatching(/digest|verified|totals/i),
      });
      // a design that has moved on makes an approved estimate stale for new proposals
      const moved = await approvedEstimate();
      await appendDesignRevision(db, authorA, moved.design.designId, {
        version: 1,
        title: "Another revision",
        description: "Saved geometry for estimating",
        sourceReference: "Owner supplied geometry",
        geometryEnvelope: envelope(
          serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
        ),
      });
      await expect(generate(moved.view.id)).rejects.toMatchObject({
        status: 422,
        message: expect.stringMatching(/newer design revision/),
      });
    });
  },
);
