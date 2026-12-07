import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as d from "../../../../packages/database/src/schema-design";
import { createDesign } from "./design";
import {
  emptyEstimateDraft,
  emptyEstimateLine,
  estimateDraftTotals,
  ESTIMATE_LIMITS,
  type EstimateDraft,
} from "../../../../packages/domain/src/estimate-draft";
import { getDatabase, closeDatabase, type Database } from "./db";
import { Pool } from "pg";
import { verifiedManual } from "../../tests/proposal-fixtures";
import {
  estimateBody,
  estimateErrorResponse,
  getEstimate,
  handleEstimates,
  saveEstimate as saveEstimateRaw,
} from "./estimates";
import {
  customerProposalArtifact,
  generateProposal,
  getCustomerProposal,
  getProposal,
  proposalAction,
} from "./proposals";
import {
  customerMarkup,
  customerTextProblems,
  extractPdfPages,
  visibleHtmlText,
} from "../proposal-test-support";
import { OperationError, type Context } from "./operations";
import { memoryArtifactStorage, readArtifactBytes } from "./artifact-storage";
import { setArtifactStorageForTests } from "./artifact-storage-runtime";

// handleEstimates authenticates through Better Auth; the HTTP tests below stand in a
// session by naming the acting context. With none set, the real authorize runs (401).
const acting = vi.hoisted(() => ({ context: null as unknown }));
vi.mock("./operations", async (importOriginal) => {
  const original = await importOriginal<typeof import("./operations")>();
  return {
    ...original,
    authorize: async (request: Request) => {
      if (!acting.context) return original.authorize(request);
      const { getDatabase: open } = await import("./db");
      return {
        db: await open(),
        context: acting.context as import("./operations").Context,
      };
    },
  };
});

const ALL_CONFIRMATIONS = [
  "measurements",
  "quantities",
  "prices",
  "terms",
  "materials",
] as const;
// Confirmations are stamped only for keys a save names in `confirm`; tests that build
// a fully confirmed estimate name all five unless they say otherwise.
const saveEstimate = (
  db: Database,
  context: Context,
  body: Record<string, unknown>,
) => saveEstimateRaw(db, context, { confirm: ALL_CONFIRMATIONS, ...body });

function completeDraft(): EstimateDraft {
  const line = (over: Record<string, unknown> & { id: string }) => ({
    ...emptyEstimateLine(over.id),
    description: "Fictional work",
    quantity: "1",
    unit: "each",
    unitPriceMinor: 100,
    priceSource: "Fictional quote Q-1",
    effectiveFrom: "2020-01-01",
    effectiveTo: "2099-01-01",
    ...over,
  });
  return {
    ...emptyEstimateDraft(),
    design: {
      title: "Fictional rectangle",
      description: "A fictional rectangular pool",
      unit: "ft",
      length: "20",
      width: "10",
      profile: [{ length: "20", startDepth: "4", endDepth: "4" }],
    },
    lines: [
      line({ id: "a", kind: "direct", quantity: "10", unitPriceMinor: 12345 }),
      line({
        id: "b",
        kind: "allowance",
        unitPriceMinor: 20000,
        qualification: "Covers tile only",
      }),
      line({ id: "c", kind: "tax", unitPriceMinor: 5000 }),
      line({ id: "d", kind: "excluded", unitPriceMinor: 99900 }),
    ],
    fee: {
      kind: "percentage",
      rateBps: 1500,
      basisCategories: ["direct", "allowance"],
    },
    terms: {
      id: "terms-1",
      revision: "1",
      sourceReference: "Fictional fee agreement",
      disclosure: "summary",
    },
    inclusions: ["Excavation"],
    exclusions: ["Permits"],
    materials: [
      {
        id: "m1",
        name: "Fictional tile",
        category: "tile",
        manufacturer: "Fictional maker",
        sku: "T-1",
        description: "Test tile",
      },
    ],
    quantitySource: "Fictional site sketch",
    confirmations: {
      measurements: true,
      quantities: true,
      prices: true,
      terms: true,
      materials: true,
    },
  };
}
const EXPECTED_TOTAL = 169968;

describe.skipIf(!process.env.DATABASE_URL)(
  "Estimate builder PostgreSQL behavior",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID();
    const managerId = crypto.randomUUID(),
      adminId = crypto.randomUUID(),
      memberId = crypto.randomUUID(),
      otherManagerId = crypto.randomUUID();
    const customerId = crypto.randomUUID(),
      otherCustomerId = crypto.randomUUID(),
      propertyId = crypto.randomUUID();
    const oppReady = crypto.randomUUID(),
      oppSecond = crypto.randomUUID(),
      oppNoSite = crypto.randomUUID(),
      oppOther = crypto.randomUUID(),
      oppEvidence = crypto.randomUUID(),
      oppRace = crypto.randomUUID(),
      oppDesign = crypto.randomUUID(),
      oppDesignText = crypto.randomUUID(),
      oppWindow = crypto.randomUUID(),
      oppMax = crypto.randomUUID(),
      oppShared = crypto.randomUUID(),
      oppManual = crypto.randomUUID(),
      oppLock = crypto.randomUUID(),
      oppHttp = crypto.randomUUID(),
      oppPlain = crypto.randomUUID();
    const manager: Context = { tenantId, userId: managerId, role: "manager" };
    const admin: Context = { tenantId, userId: adminId, role: "admin" };
    const member: Context = { tenantId, userId: memberId, role: "member" };
    const outsider: Context = {
      tenantId: otherTenant,
      userId: otherManagerId,
      role: "manager",
    };
    const storage = memoryArtifactStorage();
    const lead = (
      id: string,
      tenant: string,
      customer: string,
      property?: string,
    ) => ({
      id,
      tenantId: tenant,
      customerId: customer,
      ...(property ? { propertyId: property } : {}),
      name: "Fictional estimate opportunity",
      email: `${id}@example.test`,
      division: "designer-pools",
      details: "Independent estimate fixture",
      source: "test",
    });
    const savedSecrets = {
      share: process.env.PROPOSAL_SHARE_SECRET,
      auth: process.env.BETTER_AUTH_SECRET,
    };
    beforeAll(async () => {
      process.env.PROPOSAL_SHARE_SECRET =
        "estimate-share-test-secret-0123456789ab";
      process.env.BETTER_AUTH_SECRET =
        "session-secret-session-secret-0123456789";
      setArtifactStorageForTests(storage);
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Estimate acceptance" },
        { id: otherTenant, name: "Other estimate acceptance" },
      ]);
      const people = [managerId, adminId, memberId, otherManagerId];
      await db.insert(s.user).values(
        people.map((id) => ({
          id,
          name: "Estimate person",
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
        { id: customerId, tenantId, name: "Fictional estimate homeowner" },
        { id: otherCustomerId, tenantId: otherTenant, name: "Other homeowner" },
      ]);
      await db.insert(s.properties).values({
        id: propertyId,
        tenantId,
        customerId,
        street: "77 Estimate Fixture Rd",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
        normalizedKey: "77 estimate fixture rd|79401",
      });
      await db
        .insert(s.leads)
        .values([
          lead(oppReady, tenantId, customerId, propertyId),
          lead(oppSecond, tenantId, customerId, propertyId),
          lead(oppNoSite, tenantId, customerId),
          ...[
            oppEvidence,
            oppRace,
            oppDesign,
            oppDesignText,
            oppWindow,
            oppMax,
            oppShared,
            oppManual,
            oppLock,
            oppHttp,
            oppPlain,
          ].map((id) => lead(id, tenantId, customerId, propertyId)),
          lead(oppOther, otherTenant, otherCustomerId),
        ]);
    });
    afterAll(async () => {
      setArtifactStorageForTests(undefined);
      for (const [name, value] of [
        ["PROPOSAL_SHARE_SECRET", savedSecrets.share],
        ["BETTER_AUTH_SECRET", savedSecrets.auth],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          p.proposalEvents,
          p.proposalArtifacts,
          p.proposalGenerationRequests,
          p.proposalShareGrants,
          p.proposalVersions,
          p.proposals,
          p.estimates,
        ])
          await tx
            .delete(table)
            .where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
        await tx
          .delete(d.designRevisions)
          .where(eq(d.designRevisions.tenantId, tenantId));
        await tx.delete(d.designs).where(eq(d.designs.tenantId, tenantId));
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
            sql`${s.user.id} in (${managerId},${adminId},${memberId},${otherManagerId})`,
          );
        await tx
          .delete(s.tenants)
          .where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
      });
      await closeDatabase();
    });

    it("refuses members and unknown or foreign opportunities", async () => {
      await expect(getEstimate(db, member, oppReady)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        saveEstimate(db, member, {
          opportunityId: oppReady,
          content: emptyEstimateDraft(),
        }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        getEstimate(db, manager, crypto.randomUUID()),
      ).rejects.toMatchObject({ status: 404 });
      // Another tenant's opportunity is indistinguishable from a missing one.
      await expect(getEstimate(db, manager, oppOther)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        saveEstimate(db, manager, {
          opportunityId: oppOther,
          content: emptyEstimateDraft(),
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(getEstimate(db, manager, "nope")).rejects.toMatchObject({
        status: 400,
      });
      expect(
        (
          await db
            .select()
            .from(p.estimates)
            .where(eq(p.estimates.tenantId, otherTenant))
        ).length,
      ).toBe(0);
    });

    it("saves an incomplete draft, reports what is missing, and never trusts client amounts", async () => {
      const first = await getEstimate(db, manager, oppNoSite);
      expect(first.estimate).toBeNull();
      expect(first.project).toMatchObject({
        customerLinked: true,
        propertyLinked: false,
      });
      const created = await saveEstimate(db, manager, {
        opportunityId: oppNoSite,
        content: emptyEstimateDraft(),
      });
      expect(created.estimate!.version).toBe(1);
      expect(created.issues.length).toBeGreaterThan(5);
      expect(created.totals!.breakdown).toBeNull();
      // Client-supplied totals and unknown fields are rejected, not stored.
      await expect(
        saveEstimate(db, manager, {
          opportunityId: oppNoSite,
          version: 1,
          content: { ...emptyEstimateDraft(), total: 1 },
        }),
      ).rejects.toMatchObject({ name: "EstimateDraftError" });
      await expect(
        saveEstimate(db, manager, {
          opportunityId: oppNoSite,
          version: 1,
          content: emptyEstimateDraft(),
          totalMinor: 5,
        }),
      ).rejects.toMatchObject({ status: 400 });
      const [row] = await db
        .select()
        .from(p.estimates)
        .where(eq(p.estimates.opportunityId, oppNoSite));
      expect(row.version).toBe(1);
      expect(JSON.stringify(row.content)).not.toContain("totalMinor");
    });

    it("updates with the version it saw and 409s on a stale version or a create race", async () => {
      const draft = completeDraft();
      const created = await saveEstimate(db, manager, {
        opportunityId: oppSecond,
        content: draft,
      });
      expect(created.issues).toEqual([]);
      expect(
        created.totals!.breakdown!.estimatedCustomerTotal.amountMinor,
      ).toBe(EXPECTED_TOTAL);
      // A second create for the same opportunity loses.
      await expect(
        saveEstimate(db, admin, {
          opportunityId: oppSecond,
          content: { ...draft, quantitySource: "A different creator" },
        }),
      ).rejects.toMatchObject({ status: 409 });
      const edited = { ...draft, quantitySource: "Fictional revised sketch" };
      const [a, b] = await Promise.allSettled([
        saveEstimate(db, manager, {
          opportunityId: oppSecond,
          version: 1,
          content: edited,
        }),
        saveEstimate(db, admin, {
          opportunityId: oppSecond,
          version: 1,
          content: { ...edited, quantitySource: "Fictional concurrent sketch" },
        }),
      ]);
      const outcomes = [a, b];
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      const loser = outcomes.find((o) => o.status === "rejected") as
        PromiseRejectedResult | undefined;
      expect(loser?.reason).toBeInstanceOf(OperationError);
      expect((loser!.reason as OperationError).status).toBe(409);
      await expect(
        saveEstimate(db, manager, {
          opportunityId: oppSecond,
          version: 1,
          content: { ...edited, quantitySource: "A stale third writer" },
        }),
      ).rejects.toMatchObject({ status: 409 });
      const current = await getEstimate(db, manager, oppSecond);
      expect(current.estimate!.version).toBe(2);
      // Restore the original content for the generation tests.
      await saveEstimate(db, manager, {
        opportunityId: oppSecond,
        version: 2,
        content: draft,
      });
      // A missing estimate with a version is a 404, not a silent create.
      await expect(
        saveEstimate(db, manager, {
          opportunityId: oppReady,
          version: 4,
          content: draft,
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("refuses NUL and lone surrogates in a request body as invalid JSON", async () => {
      const request = (text: string) =>
        new Request("http://localhost/api/estimates", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: text,
        });
      await expect(
        estimateBody(request('{"a":"x\\u0000y"}')),
      ).rejects.toMatchObject({ status: 400, message: "Invalid JSON" });
      await expect(
        estimateBody(request('{"a":"\\ud800"}')),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        estimateBody(
          new Request("http://localhost/api/estimates", {
            method: "PUT",
            headers: { "content-type": "text/plain" },
            body: "{}",
          }),
        ),
      ).rejects.toMatchObject({ status: 415 });
      await expect(
        estimateBody(request(`{"a":"${"x".repeat(1048576)}"}`)),
      ).rejects.toMatchObject({ status: 413 });
      const response = estimateErrorResponse(new Error("boom with secrets"));
      expect(response.status).toBe(503);
      expect(JSON.stringify(await response.json())).not.toContain("secrets");
    });

    it("generates preliminary proposals from an incomplete estimate and refuses contract-ready with reasons", async () => {
      const incomplete = completeDraft();
      incomplete.lines[0].quantity = "";
      incomplete.design.title = "";
      incomplete.confirmations.prices = false;
      const saved = await saveEstimate(db, manager, {
        opportunityId: oppReady,
        content: incomplete,
      });
      const estimate = {
        id: saved.estimate!.id,
        version: saved.estimate!.version,
      };
      const preliminary = await generateProposal(db, manager, {
        opportunityId: oppReady,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        estimate,
      });
      expect(preliminary.readiness).toBe("Preliminary");
      const found = await getProposal(db, manager, preliminary.id);
      expect(found.validation.issues.some((i) => i.critical)).toBe(false);
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppReady,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          estimate,
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining("Cost line 1: Enter a quantity."),
      });
    });

    it("freezes a complete estimate: contract-ready, exact total, immutable after later edits", async () => {
      const draft = completeDraft();
      const preview = estimateDraftTotals(draft).breakdown!;
      const current = await getEstimate(db, manager, oppSecond);
      const estimate = {
        id: current.estimate!.id,
        version: current.estimate!.version,
      };
      expect(
        current.totals!.breakdown!.estimatedCustomerTotal.amountMinor,
      ).toBe(preview.estimatedCustomerTotal.amountMinor);
      const generated = await generateProposal(db, manager, {
        opportunityId: oppSecond,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        estimate,
      });
      expect(generated.readiness).toBe("Ready");
      const issued = await getProposal(db, manager, generated.id);
      expect(issued.validation.state).toBe("Ready");
      // Preview, frozen snapshot and customer document agree to the cent.
      expect(issued.document.investment!.totalMinor).toBe(EXPECTED_TOTAL);
      expect(preview.estimatedCustomerTotal.amountMinor).toBe(EXPECTED_TOTAL);
      const [version] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, generated.versionId));
      const source = (
        version.snapshot as {
          source: {
            financial: {
              verified: boolean;
              reference: {
                module: string;
                recordId: string;
                revision: string;
                provenance: string;
              };
              value: {
                lines: { id: string; amount: { amountMinor: number } }[];
              };
            };
            design: { verified: boolean };
          };
        }
      ).source;
      expect(source.financial.verified).toBe(true);
      expect(source.design.verified).toBe(true);
      // Who confirmed what is frozen as staff-only evidence, never in the customer document.
      expect(source.financial.reference.provenance).toContain(
        `terms confirmed by ${managerId} at `,
      );
      expect(JSON.stringify(issued.document)).not.toContain(managerId);
      expect(source.financial.reference).toMatchObject({
        module: "estimate",
        recordId: estimate.id,
        revision: String(estimate.version),
      });
      // An excluded line is never frozen: it can neither add to nor remove the total.
      expect(
        source.financial.value.lines.map((l) => [l.id, l.amount.amountMinor]),
      ).toEqual([
        ["a", 123450],
        ["b", 20000],
        ["c", 5000],
      ]);
      // Editing the estimate afterwards changes nothing already issued.
      await saveEstimate(db, manager, {
        opportunityId: oppSecond,
        version: estimate.version,
        content: {
          ...draft,
          lines: draft.lines.map((l) => ({ ...l, unitPriceMinor: 1 })),
        },
      });
      const reread = await getProposal(db, manager, generated.id);
      expect(reread.contentHash).toBe(issued.contentHash);
      expect(reread.document.investment!.totalMinor).toBe(EXPECTED_TOTAL);
      // The stale version can no longer be generated from, and nothing was created.
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppSecond,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate,
        }),
      ).rejects.toMatchObject({ status: 409 });
      // A retry of the original request is idempotent.
      const key = crypto.randomUUID();
      const request = {
        opportunityId: oppSecond,
        requestedType: "preliminary" as const,
        idempotencyKey: key,
      };
      const latest = await getEstimate(db, manager, oppSecond);
      const withEstimate = {
        ...request,
        estimate: {
          id: latest.estimate!.id,
          version: latest.estimate!.version,
        },
      };
      const [one, two] = await Promise.all([
        generateProposal(db, manager, withEstimate),
        generateProposal(db, manager, withEstimate),
      ]);
      expect(two.versionId).toBe(one.versionId);
    });

    it("shows a homeowner only plain wording for a ready and a preliminary proposal built from an estimate", async () => {
      const strings = (value: unknown, skip: string[]): string[] =>
        typeof value === "string"
          ? [value]
          : Array.isArray(value)
            ? value.flatMap((item) => strings(item, skip))
            : value && typeof value === "object"
              ? Object.entries(value).flatMap(([key, item]) =>
                  skip.includes(key) ? [] : strings(item, skip),
                )
              : [];
      const internal = [
        "Fictional quote",
        "Fictional site sketch",
        "Fictional fee agreement",
        "T-1",
        "confirmed by",
        managerId,
        adminId,
        "Estimate person",
      ];
      const homeownerView = async (
        opportunityId: string,
        ready: boolean,
        noProducts = false,
      ) => {
        const draft = completeDraft();
        if (noProducts) {
          draft.materials = [];
          draft.materialsNotApplicable = true;
        }
        await db
          .insert(s.leads)
          .values(lead(opportunityId, tenantId, customerId, propertyId));
        // Unconfirmed estimate details keep a proposal preliminary; staff see why in the receipt.
        const saved = await save(
          manager,
          opportunityId,
          draft,
          undefined,
          ready ? ALL_CONFIRMATIONS : [],
        );
        const generated = await generateProposal(db, manager, {
          opportunityId,
          requestedType: ready ? "contract-ready" : "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: {
            id: saved.estimate!.id,
            version: saved.estimate!.version,
          },
        });
        expect(generated.readiness).toBe(ready ? "Ready" : "Preliminary");
        await proposalAction(db, manager, generated.id, {
          action: "submit",
          versionId: generated.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        await proposalAction(db, admin, generated.id, {
          action: "approve",
          versionId: generated.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        const shared = await proposalAction(db, manager, generated.id, {
          action: "share",
          versionId: generated.versionId,
          idempotencyKey: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        });
        const token = new URL(
          shared.reviewUrl!,
          "https://example.test",
        ).pathname
          .split("/")
          .pop()!;
        const staff = await getProposal(db, manager, generated.id);
        const customer = await getCustomerProposal(db, token);
        const reference = `Ref ${staff.contentHash.slice(0, 8)}`;
        // Private link JSON: no validation, source or readiness message, whatever the path.
        const json = strings(customer, ["contentHash", "id", "versionId"]);
        expect(customerTextProblems(json.join(" "))).toEqual([]);
        expect(customer.document.disclosures).toEqual(
          ready
            ? [
                "Customer acknowledgment is not a signed construction contract. No schedule or contractual execution is implied.",
              ]
            : [
                "This is a preliminary, nonbinding proposal. Some information may be missing, and details and assumptions are still being confirmed with your APEX team.",
                "Customer acknowledgment is not a signed construction contract. No schedule or contractual execution is implied.",
              ],
        );
        const html = visibleHtmlText(
          new TextDecoder().decode(
            await readArtifactBytes(
              await customerProposalArtifact(db, token, "html"),
              async () => storage,
            ),
          ),
        );
        const pdfPages = await extractPdfPages(
          await readArtifactBytes(
            await customerProposalArtifact(db, token, "pdf"),
            async () => storage,
          ),
        );
        const pdf = pdfPages.join("\n");
        for (const text of [html, pdf]) {
          expect(customerTextProblems(text)).toEqual([]);
          expect(text).toContain(reference);
          expect(text).toContain("Fictional estimate homeowner");
          for (const word of internal) expect(text).not.toContain(word);
          // The legal meaning stays on every channel.
          expect(text.replace(/\s+/g, " ")).toContain(
            "It is not a legally binding signature, contract execution, or authorization to begin construction.",
          );
          expect(text.replace(/\s+/g, " ")).toContain(
            "A separate authorized construction contract is required.",
          );
          expect(text.replace(/\s+/g, " ")).toContain(
            "This is a cost-plus estimate, subject to the terms and qualifications of any agreement you sign with APEX.",
          );
          // Cost-plus rows in plain words, with the agreed money.
          expect(text).toContain("Estimated cost of the work");
          expect(text).toContain("Estimated APEX fee");
          expect(text).toContain("Estimated total");
        }
        if (noProducts)
          for (const text of [html, pdf]) {
            expect(text).toContain("No product selections");
            expect(text.replace(/\s+/g, " ")).toContain(
              "No specific products or finishes apply to this proposal.",
            );
            expect(text).not.toContain("Manufacturer");
            expect(text).not.toContain("Not applicable");
            expect(text).not.toContain("estimator");
          }
        pdfPages.forEach((page, index) =>
          expect(page).toContain(`${index + 1} / ${pdfPages.length}`),
        );
        for (const word of internal)
          expect(JSON.stringify(customer)).not.toContain(word);
        // Staff keep the detail: the validation receipt still holds every issue.
        expect(staff.validation.state).toBe(ready ? "Ready" : "Preliminary");
        return { staff, customer };
      };
      const readyView = await homeownerView(crypto.randomUUID(), true);
      expect(readyView.customer.document.title).toBe("Fictional rectangle");
      expect(readyView.staff.document.investment!.totalMinor).toBe(
        EXPECTED_TOTAL,
      );
      await homeownerView(crypto.randomUUID(), true, true);
      const preliminaryView = await homeownerView(crypto.randomUUID(), false);
      expect(preliminaryView.staff.validation.issues.length).toBeGreaterThan(0);
      for (const issue of preliminaryView.staff.validation.issues)
        expect(JSON.stringify(preliminaryView.customer)).not.toContain(
          issue.message,
        );
    });

    it("tells a homeowner what is missing or not counted, in plain words, never hiding it", async () => {
      const homeowner = async (
        edit: (draft: EstimateDraft) => void,
        confirm: readonly string[] = ALL_CONFIRMATIONS,
      ) => {
        const opportunityId = crypto.randomUUID();
        await db
          .insert(s.leads)
          .values(lead(opportunityId, tenantId, customerId, propertyId));
        const draft = completeDraft();
        edit(draft);
        const saved = await save(
          manager,
          opportunityId,
          draft,
          undefined,
          confirm,
        );
        const generated = await generateProposal(db, manager, {
          opportunityId,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: {
            id: saved.estimate!.id,
            version: saved.estimate!.version,
          },
        });
        await proposalAction(db, manager, generated.id, {
          action: "submit",
          versionId: generated.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        await proposalAction(db, admin, generated.id, {
          action: "approve",
          versionId: generated.versionId,
          idempotencyKey: crypto.randomUUID(),
        });
        const shared = await proposalAction(db, manager, generated.id, {
          action: "share",
          versionId: generated.versionId,
          idempotencyKey: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        });
        const token = new URL(
          shared.reviewUrl!,
          "https://example.test",
        ).pathname
          .split("/")
          .pop()!;
        const customer = await getCustomerProposal(db, token);
        const bytes = async (kind: "html" | "pdf") =>
          readArtifactBytes(
            await customerProposalArtifact(db, token, kind),
            async () => storage,
          );
        const markup = new TextDecoder().decode(await bytes("html"));
        const html = visibleHtmlText(markup);
        const pdf = (await extractPdfPages(await bytes("pdf"))).join("\n");
        const flat = (text: string) => text.replace(/\s+/g, " ");
        // Plain wording on every channel: text, markup (attributes, aria, SVG), PDF.
        for (const text of [html, customerMarkup(markup), pdf])
          expect(customerTextProblems(text)).toEqual([]);
        return {
          customer,
          html: flat(html),
          markup,
          pdf: flat(pdf),
          versionId: generated.versionId,
          staff: await getProposal(db, manager, generated.id),
        };
      };
      // B1 and R2: every tax situation, in both disclosure modes, never prints a zero tax
      // row, always says what is not counted, and always reconciles to the total.
      const taxCases: Record<
        string,
        {
          edit: (e: EstimateDraft) => void;
          note: string | null;
          row: boolean;
          preliminary: boolean;
        }
      > = {
        "no tax line": {
          edit: (e) => {
            e.lines = e.lines.filter((l) => l.id !== "c");
          },
          note: "No taxes are listed in this estimate.",
          row: false,
          preliminary: false,
        },
        "only an uncounted tax line": {
          edit: (e) => {
            e.lines.find((l) => l.id === "c")!.reimbursable = false;
          },
          note: "Taxes are not included in this estimate.",
          row: false,
          preliminary: true,
        },
        "only a counted tax line": {
          edit: () => undefined,
          note: null,
          row: true,
          preliminary: false,
        },
        "counted and uncounted tax lines": {
          edit: (e) => {
            e.lines.find((l) => l.id === "c")!.reimbursable = false;
            e.lines.push({
              ...e.lines.find((l) => l.id === "c")!,
              id: "c2",
              reimbursable: true,
            });
          },
          note: "Some taxes are not included in this estimate.",
          row: true,
          preliminary: true,
        },
      };
      const everyTaxNote = [
        "No taxes are listed in this estimate.",
        "Taxes are not included in this estimate.",
        "Some taxes are not included in this estimate.",
      ];
      for (const [name, taxCase] of Object.entries(taxCases))
        for (const disclosure of ["summary", "total-only"] as const) {
          const view = await homeowner((e) => {
            taxCase.edit(e);
            e.terms.disclosure = disclosure;
          });
          const investment = view.customer.document.investment!;
          const label = `${name} / ${disclosure}`;
          expect(
            investment.rows.reduce((total, row) => total + row.amountMinor, 0),
            label,
          ).toBe(investment.totalMinor);
          expect(investment.notes ?? [], label).toEqual(
            taxCase.note ? [taxCase.note] : [],
          );
          expect(
            investment.rows.map((row) => row.label),
            label,
          ).toEqual(
            disclosure === "total-only"
              ? ["Estimate for your project"]
              : [
                  "Estimated cost of the work",
                  "Estimated APEX fee",
                  ...(taxCase.row ? ["Taxes"] : []),
                ],
          );
          expect(
            investment.rows.every((row) => row.amountMinor !== 0),
            label,
          ).toBe(true);
          for (const text of [view.html, view.pdf]) {
            expect(text, label).not.toMatch(/Taxes\s*USD 0\.00/);
            for (const note of everyTaxNote)
              expect(text.includes(note), `${label}: ${note}`).toBe(
                note === taxCase.note,
              );
          }
          expect(view.staff.validation.state, label).toBe(
            taxCase.preliminary ? "Preliminary" : "Ready",
          );
          if (taxCase.preliminary)
            // Staff keep the original warning in the validation receipt.
            expect(
              view.staff.validation.issues.map((i) => i.message),
            ).toContain(
              "Some tax lines are not included in the customer estimate. Confirm the contractual tax treatment before contract-ready generation.",
            );
        }
      // Labels follow the fee: a percentage fee is an estimate, a fixed fee is not.
      const fixed = await homeowner((e) => {
        e.fee = { kind: "fixed", amountMinor: 18000 };
      });
      expect(fixed.html).toContain("APEX fee");
      expect(fixed.html).not.toContain("Estimated APEX fee");
      // S1: a blank allowance note reads as to be confirmed; staff keep their own text.
      const blankNote = await homeowner((e) => {
        e.lines.find((l) => l.id === "b")!.qualification = "";
      });
      expect(blankNote.customer.document.scope.allowances).toEqual([
        "Fictional work — To be confirmed with your APEX team.",
      ]);
      // R1: an open allowance keeps the proposal preliminary, and staff are told why.
      expect(blankNote.staff.validation.state).toBe("Preliminary");
      expect(blankNote.staff.validation.issues.map((i) => i.message)).toContain(
        "An allowance has no qualification yet. Complete it before contract-ready generation.",
      );
      expect(blankNote.customer.document.readiness).toBe("preliminary");
      expect(blankNote.html).toContain(
        "Fictional work — To be confirmed with your APEX team.",
      );
      const [frozen] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, blankNote.versionId));
      expect(
        (
          frozen.snapshot as {
            source: { scope: { allowances: { qualification: string }[] } };
          }
        ).source.scope.allowances[0].qualification,
      ).toBe("The qualification for this allowance has not been entered yet.");
      // R1: an allowance left out of the total is named as not included, and the proposal
      // stays preliminary.
      const uncountedAllowance = await homeowner((e) => {
        e.lines.find((l) => l.id === "b")!.reimbursable = false;
      });
      expect(uncountedAllowance.customer.document.scope.allowances).toEqual([
        "Fictional work — Covers tile only (not included in this estimate)",
      ]);
      expect(uncountedAllowance.html).toContain(
        "Fictional work — Covers tile only (not included in this estimate)",
      );
      expect(uncountedAllowance.staff.validation.state).toBe("Preliminary");
      expect(
        uncountedAllowance.staff.validation.issues.map((i) => i.message),
      ).toContain(
        "Some allowance lines are not included in the customer estimate. Confirm the contractual allowance treatment before contract-ready generation.",
      );
      // S2: nothing listed reads as to be confirmed, never as an empty or missing list.
      const bare = await homeowner((e) => {
        e.inclusions = [];
        e.exclusions = [];
      });
      for (const text of [bare.html, bare.pdf]) {
        expect(text).toMatch(
          /Included\s*•?\s*To be confirmed with your APEX team\./i,
        );
        expect(text).toMatch(
          /Not included\s*•?\s*To be confirmed with your APEX team\./i,
        );
      }
      // S3: the no-product record reads that way only once confirmed.
      const noProducts = (e: EstimateDraft) => {
        e.materials = [];
        e.materialsNotApplicable = true;
      };
      const confirmedNone = await homeowner(noProducts);
      expect(confirmedNone.html).toContain("No product selections");
      const unconfirmedNone = await homeowner(
        noProducts,
        ALL_CONFIRMATIONS.filter((key) => key !== "materials"),
      );
      expect(unconfirmedNone.html).not.toContain("No product selections");
      expect(unconfirmedNone.html).toContain(
        "Material selections will be confirmed with your APEX designer.",
      );
      // S4: unconfirmed materials and prices are called preliminary.
      const unconfirmed = await homeowner(() => undefined, []);
      for (const text of [unconfirmed.html, unconfirmed.pdf]) {
        expect(text).toContain(
          "Preliminary selections. Final materials will be confirmed with your APEX team.",
        );
        expect(text).toContain("This is a preliminary estimate.");
      }
      expect(unconfirmed.staff.document.materialsVerified).toBe(false);
      // S4b: confirmed materials are not called preliminary because the prices are not
      // confirmed: the stored document says so and the HTML and PDF agree.
      const materialsOnly = await homeowner(
        () => undefined,
        ALL_CONFIRMATIONS.filter((key) => key !== "prices"),
      );
      expect(materialsOnly.staff.document.readiness).toBe("preliminary");
      expect(materialsOnly.staff.document.materialsVerified).toBe(true);
      expect(materialsOnly.markup).not.toContain("Preliminary selections");
      for (const text of [materialsOnly.html, materialsOnly.pdf]) {
        expect(text).not.toContain("Preliminary selections");
        expect(text).toContain("Materials for your project.");
        expect(text).toContain("This is a preliminary estimate.");
      }
      // S5: unverified dimensions are labelled, and so is the plan figure (text and aria).
      const unmeasured = await homeowner(
        () => undefined,
        ALL_CONFIRMATIONS.filter((key) => key !== "measurements"),
      );
      for (const text of [unmeasured.html, unmeasured.pdf])
        expect(text).toContain("Preliminary dimensions, not for construction");
      expect(unmeasured.markup).toContain(
        'aria-label="Preliminary plan, not for construction. ',
      );
      // The label is real caption text beside the drawing, not text inside it.
      expect(unmeasured.markup).toContain(
        '<span class="plan-prelim">Preliminary plan, not for construction</span>',
      );
      expect(unmeasured.pdf).toContain(
        "Preliminary plan, not for construction",
      );
    }, 120_000);

    it("rejects an estimate from another opportunity or tenant, and mixing it with manual records", async () => {
      const mine = await getEstimate(db, manager, oppSecond);
      const reference = {
        id: mine.estimate!.id,
        version: mine.estimate!.version,
      };
      // oppReady has its own estimate; this id belongs to oppSecond.
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppReady,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: reference,
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        generateProposal(db, outsider, {
          opportunityId: oppOther,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: reference,
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        generateProposal(db, outsider, {
          opportunityId: oppSecond,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: reference,
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppSecond,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: reference,
          manual: { sourceReference: "x", verified: true },
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        generateProposal(db, member, {
          opportunityId: oppSecond,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: reference,
        }),
      ).rejects.toMatchObject({ status: 403 });
      const rows = await db
        .select({ id: p.proposals.id })
        .from(p.proposals)
        .where(
          and(
            eq(p.proposals.tenantId, otherTenant),
            eq(p.proposals.opportunityId, oppSecond),
          ),
        );
      expect(rows).toHaveLength(0);
    });

    const save = (
      ctx: Context,
      opportunityId: string,
      content: EstimateDraft,
      version?: number,
      confirm: readonly string[] = ALL_CONFIRMATIONS,
    ) =>
      saveEstimate(db, ctx, {
        opportunityId,
        content,
        confirm,
        ...(version === undefined ? {} : { version }),
      });

    it("stamps a confirmation only when the save names it, and clears one whose content changed", async () => {
      const draft = completeDraft();
      // First-time confirmations need to be named: ticked but not named is cleared.
      const unnamed = await save(manager, oppEvidence, draft, undefined, []);
      expect(unnamed.estimate!.confirmationEvidence).toEqual({});
      expect(
        Object.values(unnamed.estimate!.content.confirmations).some(Boolean),
      ).toBe(false);
      let version = unnamed.estimate!.version;
      const named = await save(manager, oppEvidence, draft, version);
      version = named.estimate!.version;
      const first = named.estimate!.confirmationEvidence;
      expect(Object.keys(first).sort()).toEqual([
        "materials",
        "measurements",
        "prices",
        "quantities",
        "terms",
      ]);
      for (const entry of Object.values(first)) {
        expect(entry!.by).toBe(managerId);
        expect(Number.isNaN(Date.parse(entry!.at))).toBe(false);
      }
      // A client cannot supply its own evidence.
      await expect(
        saveEstimate(db, manager, {
          opportunityId: oppEvidence,
          version,
          content: { ...draft, confirmationEvidence: { prices: { by: "x" } } },
        }),
      ).rejects.toMatchObject({ name: "EstimateDraftError" });
      // Every edit path, by alternating managers who leave the confirmations ticked:
      // the server clears exactly the confirmations covering the edited content (no
      // restamping), and a save that names them stamps the editor.
      type Key =
        "measurements" | "quantities" | "prices" | "terms" | "materials";
      const edits: [string, (d: EstimateDraft) => void, Key[]][] = [
        ["unit price", (d) => (d.lines[0].unitPriceMinor = 12346), ["prices"]],
        [
          "price source",
          (d) => (d.lines[0].priceSource = "Other quote"),
          ["prices"],
        ],
        [
          "price end",
          (d) => (d.lines[0].effectiveTo = "2098-01-01"),
          ["prices"],
        ],
        ["counted flag", (d) => (d.lines[2].reimbursable = false), ["prices"]],
        [
          "line description",
          (d) => (d.lines[0].description = "Other work"),
          ["quantities", "prices"],
        ],
        [
          "allowance note",
          (d) => (d.lines[1].qualification = "Covers more"),
          ["prices"],
        ],
        ["quantity", (d) => (d.lines[0].quantity = "11"), ["quantities"]],
        ["unit", (d) => (d.lines[0].unit = "ft"), ["quantities"]],
        [
          "quantity source",
          (d) => (d.quantitySource = "Other sketch"),
          ["quantities"],
        ],
        [
          "add a line",
          (d) => d.lines.push({ ...d.lines[0], id: "extra" }),
          ["quantities", "prices"],
        ],
        ["remove a line", (d) => d.lines.pop(), ["quantities", "prices"]],
        ["pool length", (d) => (d.design.length = "21"), ["measurements"]],
        [
          "depth",
          (d) => (d.design.profile[0].endDepth = "5"),
          ["measurements"],
        ],
        ["feet or meters", (d) => (d.design.unit = "m"), ["measurements"]],
        [
          "fee rate",
          (d) =>
            (d.fee = {
              kind: "percentage",
              rateBps: 1600,
              basisCategories: ["direct", "allowance"],
            }),
          ["terms"],
        ],
        [
          "terms source",
          (d) => (d.terms.sourceReference = "Other agreement"),
          ["terms"],
        ],
        ["material", (d) => (d.materials[0].sku = "T-2"), ["materials"]],
        ["title only", (d) => (d.design.title = "Another title"), []],
      ];
      let content = named.estimate!.content;
      let before = first;
      for (const [index, [name, edit, keys]] of edits.entries()) {
        const editor = index % 2 === 0 ? admin : manager;
        const edited = structuredClone(content);
        edit(edited);
        // The other person leaves the ticks on and names nothing.
        const cleared = await save(editor, oppEvidence, edited, version, []);
        version = cleared.estimate!.version;
        const after = cleared.estimate!.confirmationEvidence;
        for (const key of Object.keys(first) as Key[]) {
          if (keys.includes(key)) {
            expect(after[key], name + " " + key).toBeUndefined();
            expect(
              cleared.estimate!.content.confirmations[key],
              name + key,
            ).toBe(false);
          } else expect(after[key], name + " " + key).toEqual(before[key]);
        }
        // Confirming again, by name, stamps the person who saved.
        const again = structuredClone(cleared.estimate!.content);
        for (const key of keys) again.confirmations[key] = true;
        const restamped = await save(editor, oppEvidence, again, version, keys);
        version = restamped.estimate!.version;
        for (const key of keys) {
          expect(
            restamped.estimate!.confirmationEvidence[key]!.by,
            name + key,
          ).toBe(editor.userId);
          expect(
            Date.parse(restamped.estimate!.confirmationEvidence[key]!.at),
          ).toBeGreaterThanOrEqual(Date.parse(before[key]!.at));
        }
        content = restamped.estimate!.content;
        before = restamped.estimate!.confirmationEvidence;
      }
      // Evidence never leaks its content hash through the API.
      expect(JSON.stringify(before)).not.toContain("hash");
    });

    it("treats a stale save of exactly the stored content as success, and a different one as a conflict", async () => {
      const draft = completeDraft();
      const created = await save(manager, oppPlain, draft);
      // A create whose response was lost, sent again, returns what is stored.
      const again = await save(manager, oppPlain, draft);
      expect(again.estimate!.id).toBe(created.estimate!.id);
      expect(again.estimate!.version).toBe(1);
      const edited = {
        ...draft,
        quantitySource: "Fictional lost-response sketch",
      };
      const updated = await save(manager, oppPlain, edited, 1);
      expect(updated.estimate!.version).toBe(2);
      // The same update sent again (its response was lost) succeeds without a new version.
      const replay = await save(manager, oppPlain, edited, 1);
      expect(replay.estimate!.version).toBe(2);
      await expect(
        save(
          manager,
          oppPlain,
          { ...draft, quantitySource: "Someone else" },
          1,
        ),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("lets exactly one of two truly concurrent creates win", async () => {
      const a = completeDraft();
      const b = { ...completeDraft(), quantitySource: "Concurrent creator B" };
      const results = await Promise.allSettled([
        save(manager, oppRace, a),
        save(admin, oppRace, b),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const loser = results.find((r) => r.status === "rejected") as
        PromiseRejectedResult | undefined;
      expect((loser!.reason as OperationError).status).toBe(409);
      const rows = await db
        .select()
        .from(p.estimates)
        .where(eq(p.estimates.opportunityId, oppRace));
      expect(rows).toHaveLength(1);
    });

    it("refuses a customer total above the contractable amount at save, to the cent", async () => {
      const draft = completeDraft();
      draft.lines = [
        {
          ...draft.lines[0],
          id: "big",
          quantity: "1",
          unitPriceMinor: 2147483600,
        },
      ];
      draft.fee = { kind: "fixed", amountMinor: 47 };
      const saved = await save(manager, oppHttp, draft);
      expect(saved.totals!.breakdown!.estimatedCustomerTotal.amountMinor).toBe(
        2147483647,
      );
      draft.fee = { kind: "fixed", amountMinor: 48 };
      await expect(
        save(manager, oppHttp, draft, saved.estimate!.version),
      ).rejects.toMatchObject({
        name: "EstimateDraftError",
        message: expect.stringContaining("largest amount"),
      });
    });

    it("answers over HTTP: 401 without a session, 403 for members and bad origins, 405 for other methods", async () => {
      const saved = process.env.BETTER_AUTH_URL;
      process.env.BETTER_AUTH_URL = "http://localhost:3100";
      const origin = "http://localhost:3100";
      const url = `http://localhost:3100/api/estimates?opportunityId=${oppHttp}`;
      const put = (init: { origin?: string; body?: string } = {}) =>
        new Request("http://localhost:3100/api/estimates", {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            ...(init.origin ? { origin: init.origin } : {}),
            cookie: "session=test",
          },
          body:
            init.body ??
            JSON.stringify({
              opportunityId: oppHttp,
              content: emptyEstimateDraft(),
            }),
        });
      try {
        acting.context = null;
        expect((await handleEstimates(new Request(url))).status).toBe(401);
        acting.context = member;
        expect(
          (
            await handleEstimates(
              new Request(url, { headers: { cookie: "a=b" } }),
            )
          ).status,
        ).toBe(403);
        expect((await handleEstimates(put({ origin }))).status).toBe(403);
        acting.context = manager;
        // Cross-site and missing origins are refused before anything is read.
        expect(
          (await handleEstimates(put({ origin: "http://evil.example" })))
            .status,
        ).toBe(403);
        expect((await handleEstimates(put())).status).toBe(403);
        for (const method of ["POST", "DELETE", "PATCH"])
          expect(
            (
              await handleEstimates(
                new Request(url, { method, headers: { origin } }),
              )
            ).status,
          ).toBe(405);
        expect(
          (await handleEstimates(put({ origin, body: '{"a":"\\u0000"}' })))
            .status,
        ).toBe(400);
        const read = await handleEstimates(new Request(url));
        expect(read.status).toBe(200);
        expect(read.headers.get("cache-control")).toContain("no-store");
        expect(
          (await handleEstimates(new Request(url.replace(oppHttp, "nope"))))
            .status,
        ).toBe(400);
      } finally {
        acting.context = null;
        if (saved === undefined) delete process.env.BETTER_AUTH_URL;
        else process.env.BETTER_AUTH_URL = saved;
      }
    });

    it("never generates without a saved estimate that exists, and retries the original request faithfully", async () => {
      const draft = completeDraft();
      const current = await getEstimate(db, manager, oppPlain);
      const estimate = {
        id: current.estimate!.id,
        version: current.estimate!.version,
      };
      // A request with neither an estimate nor manual records is refused: it would
      // supersede a priced version and revoke its customer link.
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppPlain,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("saved estimate"),
      });
      const key = crypto.randomUUID();
      const original = {
        opportunityId: oppPlain,
        requestedType: "preliminary" as const,
        idempotencyKey: key,
        estimate,
      };
      const first = await generateProposal(db, manager, original);
      // The estimate moves on; the very same request still returns the same version.
      const moved = await save(
        manager,
        oppPlain,
        { ...draft, quantitySource: "Moved on" },
        estimate.version,
      );
      const retried = await generateProposal(db, manager, original);
      expect(retried.versionId).toBe(first.versionId);
      expect(retried.contentHash).toBe(first.contentHash);
      // The same key with another estimate version is a different request.
      await expect(
        generateProposal(db, manager, {
          ...original,
          estimate: { id: estimate.id, version: moved.estimate!.version },
        }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("uses the estimate's own design state, and records a design revision whose text it carries", async () => {
      const design = await createDesign(db, manager, {
        opportunityId: oppDesign,
        title: "Sourced design title",
        description: "Sourced design narrative",
        sourceReference: "Independent saved design source",
        measurements: { length: "20 ft" },
      });
      // Blank pool text must not make a takeoff mismatch the Design Studio revision.
      const blank = completeDraft();
      blank.design.title = "";
      blank.design.description = "";
      const savedBlank = await save(manager, oppDesign, blank);
      const preliminary = await generateProposal(db, manager, {
        opportunityId: oppDesign,
        designRevisionId: design.id,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        estimate: {
          id: savedBlank.estimate!.id,
          version: savedBlank.estimate!.version,
        },
      });
      expect(preliminary.readiness).toBe("Preliminary");
      const version = async (id: string) =>
        (
          await db
            .select()
            .from(p.proposalVersions)
            .where(eq(p.proposalVersions.id, id))
        )[0].snapshot as {
          source: {
            design: {
              status: string;
              reference?: { provenance: string };
              value?: { sourceReference: string; title: string };
            };
          };
        };
      expect((await version(preliminary.versionId)).source.design.status).toBe(
        "unavailable",
      );
      // The same text typed (or prefilled) into the estimate is recorded as coming from it.
      const [revision] = await db
        .select()
        .from(d.designRevisions)
        .where(eq(d.designRevisions.id, design.id));
      const withText = completeDraft();
      withText.design.title = revision.title;
      withText.design.description = revision.description;
      const savedText = await save(manager, oppDesignText, withText);
      const sourced = await createDesign(db, manager, {
        opportunityId: oppDesignText,
        title: revision.title,
        description: revision.description,
        sourceReference: "Independent saved design source",
        measurements: { length: "20 ft" },
      });
      const issued = await generateProposal(db, manager, {
        opportunityId: oppDesignText,
        designRevisionId: sourced.id,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        estimate: {
          id: savedText.estimate!.id,
          version: savedText.estimate!.version,
        },
      });
      expect(issued.readiness).toBe("Ready");
      const frozen = (await version(issued.versionId)).source.design;
      expect(frozen.reference!.provenance).toContain(
        `design revision ${sourced.id}`,
      );
      expect(frozen.value!.sourceReference).toContain(
        `design revision ${sourced.id}`,
      );
    });

    it("refuses stale prices and a past expiry without crashing, naming the line", async () => {
      const draft = completeDraft();
      draft.lines[1].effectiveTo = "2020-06-01";
      draft.lines[1].effectiveFrom = "2020-01-01";
      const saved = await save(manager, oppWindow, draft);
      const estimate = {
        id: saved.estimate!.id,
        version: saved.estimate!.version,
      };
      const preliminary = await generateProposal(db, manager, {
        opportunityId: oppWindow,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        estimate,
      });
      expect(preliminary.readiness).toBe("Preliminary");
      const [row] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, preliminary.versionId));
      const source = (
        row.snapshot as {
          source: {
            financial: { status: string; reason?: string };
            pricing: { status: string };
          };
        }
      ).source;
      expect(source.financial.status).toBe("unavailable");
      // What is frozen (and shown to the customer) is neutral; details stay with staff.
      expect(source.financial.reason).toBe("The price is not complete yet.");
      expect(source.pricing.status).toBe("unavailable");
      const customerView = JSON.stringify(
        (await getProposal(db, manager, preliminary.id)).document,
      );
      for (const detail of [
        "Cost line",
        "stopped applying",
        "Fictional work",
        "2020-06-01",
      ])
        expect(customerView).not.toContain(detail);
      // The homeowner never reads the internal reason; staff keep it in the receipt.
      expect(customerView).not.toContain("The price is not complete yet.");
      expect(
        JSON.stringify(
          (await getProposal(db, manager, preliminary.id)).validation,
        ),
      ).toContain("The price is not complete yet.");
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppWindow,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          estimate,
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining("Cost line 2"),
      });
      // An inverted interval is never frozen either.
      const inverted = completeDraft();
      inverted.lines[0].effectiveFrom = "2026-05-01";
      inverted.lines[0].effectiveTo = "2026-04-01";
      const savedInverted = await save(
        manager,
        oppWindow,
        inverted,
        estimate.version,
      );
      const invertedGeneration = await generateProposal(db, manager, {
        opportunityId: oppWindow,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        estimate: {
          id: estimate.id,
          version: savedInverted.estimate!.version,
        },
      });
      const [invertedRow] = await db
        .select()
        .from(p.proposalVersions)
        .where(eq(p.proposalVersions.id, invertedGeneration.versionId));
      expect(JSON.stringify(invertedRow.snapshot)).not.toContain(
        '"effectiveTo":"2026-04-01"',
      );
      // A past proposal expiry is refused in both modes, never silently dropped.
      const expired = completeDraft();
      expired.expiresAt = "2020-01-01";
      const savedExpired = await save(
        manager,
        oppWindow,
        expired,
        savedInverted.estimate!.version,
      );
      for (const requestedType of ["preliminary", "contract-ready"] as const)
        await expect(
          generateProposal(db, manager, {
            opportunityId: oppWindow,
            requestedType,
            idempotencyKey: crypto.randomUUID(),
            estimate: {
              id: estimate.id,
              version: savedExpired.estimate!.version,
            },
          }),
        ).rejects.toMatchObject({
          status: 422,
          message: expect.stringContaining("expiration"),
        });
    });

    it("generates from the largest legal draft", async () => {
      const L = ESTIMATE_LIMITS;
      const words = (n: number) => "word ".repeat(Math.floor(n / 5)).trim();
      const draft = completeDraft();
      draft.design.title = words(L.designTitle);
      draft.design.description = words(L.designDescription);
      draft.design.length = String(L.profileSegments);
      draft.design.profile = Array.from({ length: L.profileSegments }, () => ({
        length: "1",
        startDepth: "4",
        endDepth: "4",
      }));
      draft.lines = Array.from({ length: L.lines }, (_, i) => ({
        ...emptyEstimateLine(`line${i}`),
        description: words(L.lineDescription),
        kind: i % 3 === 0 ? ("allowance" as const) : ("direct" as const),
        quantity: "1.5",
        unit: words(L.lineUnit),
        unitPriceMinor: 1000,
        priceSource: words(L.linePriceSource),
        effectiveFrom: "2020-01-01",
        effectiveTo: "2099-01-01",
        qualification: words(L.lineQualification),
      }));
      draft.terms = {
        id: words(L.termsId),
        revision: words(L.termsRevision),
        sourceReference: words(L.termsSource),
        disclosure: "summary",
      };
      draft.inclusions = Array.from({ length: L.listEntries }, () =>
        words(L.listEntry),
      );
      draft.exclusions = Array.from({ length: L.listEntries }, () =>
        words(L.listEntry),
      );
      draft.materials = Array.from({ length: L.materials }, (_, i) => ({
        id: `mat${i}`,
        name: words(L.materialName),
        category: words(L.materialCategory),
        manufacturer: words(L.materialManufacturer),
        sku: words(L.materialSku),
        description: words(L.materialDescription),
      }));
      draft.quantitySource = words(L.quantitySource);
      const saved = await save(manager, oppMax, draft);
      expect(saved.issues).toEqual([]);
      const estimate = {
        id: saved.estimate!.id,
        version: saved.estimate!.version,
      };
      for (const requestedType of ["preliminary", "contract-ready"] as const) {
        const generated = await generateProposal(db, manager, {
          opportunityId: oppMax,
          requestedType,
          idempotencyKey: crypto.randomUUID(),
          estimate,
        });
        expect(generated.readiness, requestedType).toBe("Ready");
      }
    }, 120_000);

    it("caps the joined contract-ready message at ten items and a count", async () => {
      const draft = emptyEstimateDraft();
      draft.lines = Array.from({ length: 12 }, (_, i) =>
        emptyEstimateLine(`q${i}`),
      );
      const saved = await save(
        manager,
        oppHttp,
        draft,
        (await getEstimate(db, manager, oppHttp)).estimate!.version,
      );
      let message = "";
      try {
        await generateProposal(db, manager, {
          opportunityId: oppHttp,
          requestedType: "contract-ready",
          idempotencyKey: crypto.randomUUID(),
          estimate: {
            id: saved.estimate!.id,
            version: saved.estimate!.version,
          },
        });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/…and \d+ more\./);
      expect(message.length).toBeLessThan(2500);
    });

    it("refuses a revision that would replace a shared priced version with an unpriced one", async () => {
      const draft = completeDraft();
      const saved = await save(manager, oppShared, draft);
      const estimate = {
        id: saved.estimate!.id,
        version: saved.estimate!.version,
      };
      const priced = await generateProposal(db, manager, {
        opportunityId: oppShared,
        requestedType: "contract-ready",
        idempotencyKey: crypto.randomUUID(),
        estimate,
      });
      await proposalAction(db, manager, priced.id, {
        action: "submit",
        versionId: priced.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, admin, priced.id, {
        action: "approve",
        versionId: priced.versionId,
        idempotencyKey: crypto.randomUUID(),
      });
      await proposalAction(db, manager, priced.id, {
        action: "share",
        versionId: priced.versionId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      const snapshotOf = async () => ({
        proposal: (
          await db
            .select()
            .from(p.proposals)
            .where(eq(p.proposals.id, priced.id))
        )[0],
        versions: await db
          .select({ id: p.proposalVersions.id })
          .from(p.proposalVersions)
          .where(eq(p.proposalVersions.proposalId, priced.id)),
        grants: await db
          .select({
            id: p.proposalShareGrants.id,
            revokedAt: p.proposalShareGrants.revokedAt,
          })
          .from(p.proposalShareGrants)
          .where(eq(p.proposalShareGrants.proposalId, priced.id)),
      });
      const before = await snapshotOf();
      expect(before.proposal.status).toBe("shared");
      expect(before.grants).toHaveLength(1);
      expect(before.grants[0].revokedAt).toBeNull();
      // A price expires (and a fee is left incomplete): the revision would be unpriced.
      const lapsed = structuredClone(draft);
      lapsed.lines[0].effectiveTo = "2020-06-01";
      const second = await save(manager, oppShared, lapsed, estimate.version);
      for (const requestedType of ["preliminary", "contract-ready"] as const) {
        const outcome = await generateProposal(db, manager, {
          opportunityId: oppShared,
          proposalId: priced.id,
          requestedType,
          idempotencyKey: crypto.randomUUID(),
          estimate: {
            id: estimate.id,
            version: second.estimate!.version,
          },
        }).catch((error: unknown) => error as OperationError);
        expect(outcome, requestedType).toBeInstanceOf(OperationError);
        expect((outcome as OperationError).status).toBe(422);
        expect((outcome as OperationError).message).toContain("Cost line 1");
      }
      const unpricedFee = structuredClone(draft);
      unpricedFee.fee = { kind: "fixed", amountMinor: null };
      const third = await save(
        manager,
        oppShared,
        unpricedFee,
        second.estimate!.version,
      );
      await expect(
        generateProposal(db, manager, {
          opportunityId: oppShared,
          proposalId: priced.id,
          requestedType: "preliminary",
          idempotencyKey: crypto.randomUUID(),
          estimate: { id: estimate.id, version: third.estimate!.version },
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining("builder fee"),
      });
      // Nothing changed: same version, status and an active customer link.
      const after = await snapshotOf();
      expect(after.proposal.currentVersion).toBe(
        before.proposal.currentVersion,
      );
      expect(after.proposal.status).toBe("shared");
      expect(after.versions).toHaveLength(1);
      expect(after.grants).toEqual(before.grants);
      // A first proposal with no price at all is still allowed: it is not a revision.
      const firstUnpriced = await generateProposal(db, manager, {
        opportunityId: oppShared,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        estimate: { id: estimate.id, version: third.estimate!.version },
      });
      expect(firstUnpriced.id).not.toBe(priced.id);
      expect(firstUnpriced.readiness).toBe("Preliminary");
    });

    it("refuses a manual-source revision that would remove the price, and says what to fix", async () => {
      const manual = verifiedManual();
      const created = await generateProposal(db, manager, {
        opportunityId: oppManual,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        manual,
      });
      const priced = await getProposal(db, manager, created.id);
      expect(priced.document.investment!.totalMinor).toBe(143000);
      const { financial, ...withoutPrice } = manual;
      expect(financial).toBeDefined();
      const refused = await generateProposal(db, manager, {
        opportunityId: oppManual,
        proposalId: created.id,
        requestedType: "preliminary",
        idempotencyKey: crypto.randomUUID(),
        manual: withoutPrice,
      }).catch((error: unknown) => error as OperationError);
      expect(refused).toBeInstanceOf(OperationError);
      expect((refused as OperationError).status).toBe(422);
      expect((refused as OperationError).message).toContain(
        "would remove the price",
      );
      expect((refused as OperationError).message).toContain(
        "Fix the source records",
      );
      expect((refused as OperationError).message).not.toContain(
        "in the estimate",
      );
      const after = await getProposal(db, manager, created.id);
      expect(after.currentVersion).toBe(1);
      expect(after.versionId).toBe(created.versionId);
    });

    it("refuses to save for a redacted lead even when the redaction commits while the save waits", async () => {
      const draft = completeDraft();
      const created = await save(manager, oppLock, draft);
      const pool = new Pool({ connectionString: process.env.DATABASE_URL });
      const client = await pool.connect();
      try {
        // A redaction holds the lead row. The save passes its first look at the lead, then
        // waits for the share lock; once the redaction commits, the save must see it.
        await client.query("BEGIN");
        await client.query("SELECT 1 FROM leads WHERE id = $1 FOR UPDATE", [
          oppLock,
        ]);
        const pending = save(
          manager,
          oppLock,
          { ...draft, quantitySource: "Late edit during a redaction" },
          created.estimate!.version,
        ).then(
          () => null,
          (error: unknown) => error as OperationError,
        );
        await new Promise((resolve) => setTimeout(resolve, 600));
        await client.query(
          "UPDATE leads SET redacted_at = now() WHERE id = $1",
          [oppLock],
        );
        await client.query("COMMIT");
        const refused = await pending;
        expect(refused).toBeInstanceOf(OperationError);
        expect((refused as OperationError).status).toBe(409);
        expect((refused as OperationError).message).toContain("redacted");
      } finally {
        client.release();
        await pool.end();
      }
      const [row] = await db
        .select()
        .from(p.estimates)
        .where(eq(p.estimates.opportunityId, oppLock));
      expect(row.version).toBe(created.estimate!.version);
      expect((row.content as unknown as EstimateDraft).quantitySource).toBe(
        draft.quantitySource,
      );
    });
  },
);
