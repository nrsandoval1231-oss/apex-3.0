import { contractReviewPacket } from "../proposal-handoff";
import { and, desc, eq, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import {
  ALLOWANCE_QUALIFICATION_PLACEHOLDER,
  assessProposalReadiness,
  createProposalSnapshot,
  customerProposalView,
  canonicalProposalJson,
  assertProposalTransition,
  assertProposalShareReissue,
  proposalExpiryTime,
  ProposalInputError,
  type ProposalSnapshot,
  type ProposalWorkflowState,
} from "../../../../packages/domain/src/proposal";
import {
  createProposalDocument,
  proposalCustomerDisclosures,
  PROPOSAL_TO_BE_CONFIRMED,
  renderProposalHtml,
  type ProposalDocument,
} from "../proposal-document";
import { renderProposalPdf } from "../proposal-pdf";
import { PROPOSAL_ASSET_MANIFEST } from "../proposal-assets";
import {
  limitedMessages,
  proposalGenerationInput,
  resolveProposalSources,
} from "./proposal-sources";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { privateArtifactCsp } from "../security-headers";
import { withDatabase, type Database } from "./db";
import {
  ArtifactStorageError,
  MAX_ARTIFACT_BYTES,
  putArtifact,
  readArtifactBytes,
} from "./artifact-storage";
import { getArtifactStorage } from "./artifact-storage-runtime";

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(403, "A manager is required for Proposal Studio");
}
function parse<T>(
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new OperationError(400, "Provide valid proposal details");
  return parsed.data;
}
async function digest(value: string | Uint8Array) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof value === "string"
          ? new TextEncoder().encode(value)
          : new Uint8Array(value),
      ),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
/** Storage failures never leak keys or provider messages; the cause is logged without them. */
function storageFailure(error: unknown, subject: string): never {
  const code =
    error instanceof ArtifactStorageError ? error.code : "unavailable";
  // Class name and code only (see observability.ts): never keys, provider messages or bytes.
  reportServerError(error, {
    route: `proposals.artifact.${subject.split(" ")[0]}`,
  });
  if (code === "too-large")
    throw new OperationError(
      413,
      "The generated proposal artifact exceeds the 6 MiB limit",
    );
  if (code === "not-configured")
    throw new OperationError(503, "Artifact storage is not configured");
  if (code === "corrupt")
    throw new OperationError(500, "Artifact failed its integrity check");
  throw new OperationError(
    503,
    "Artifact storage is unavailable. Please retry.",
  );
}
// Revocation time comes from the database clock and is never earlier than the grant itself,
// so app/database clock skew cannot trip the proposal_grant_revocation check.
const revocationTime = () =>
  sql`greatest(now(), ${p.proposalShareGrants.createdAt})`;
const jsonRecord = (value: unknown) => value as Record<string, unknown>;
type Version = typeof p.proposalVersions.$inferSelect;
type ProposalRow = typeof p.proposals.$inferSelect;
function result(row: ProposalRow, version: Version) {
  return {
    id: row.id,
    versionId: version.id,
    version: version.version,
    readiness: version.readiness === "ready" ? "Ready" : "Preliminary",
    status: version.version === row.currentVersion ? row.status : "superseded",
    contentHash: version.contentHash,
  };
}
function validation(version: Version) {
  return version.snapshot.validationReceipt as ReturnType<
    typeof assessProposalReadiness
  >;
}
function snapshot(version: Version) {
  return version.snapshot.source as unknown as ProposalSnapshot;
}
/**
 * The domain and document schema share their bounds, so a rejection here means the
 * snapshot cannot be rendered as supplied: a 422 naming only the failing field.
 */
function renderableDocument(value: unknown): ProposalDocument {
  try {
    return createProposalDocument(value);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    const field = error.issues[0]?.path.join(".") || "document";
    throw new OperationError(
      422,
      `The proposal cannot be rendered from these source details (${field}). Review the inputs and retry.`,
    );
  }
}
function customerDocument(
  source: ProposalSnapshot,
  id: string,
  version: number,
  contentHash: string,
  receipt: ReturnType<typeof assessProposalReadiness>,
): ProposalDocument {
  const safe = customerProposalView(source) as {
    customer: { name: string };
    opportunity: { title: string };
    design: {
      status: string;
      value?: {
        title: string;
        description: string;
        measurementsVerified: boolean;
        geometry: unknown;
      };
    };
    materials: {
      status: string;
      value?: {
        name: string;
        description: string;
        manufacturer: string;
        category: string;
      }[];
    };
    investment: null | {
      currency: string;
      estimatedCustomerTotal: { amountMinor: number };
      summary?: Record<string, { amountMinor: number }>;
    };
  };
  const financial =
    source.financial.status === "available" ? source.financial : null;
  const labels: Record<string, string> = {
    estimatedDirectCosts: "Estimated direct costs",
    allowances: "Allowances",
    customerReimbursables: "Estimated cost of the work",
    // A percentage fee moves with the cost it is a percentage of; a fixed fee does not.
    builderFee:
      financial?.value.terms.fee.kind === "percentage"
        ? "Estimated APEX fee"
        : "APEX fee",
    taxes: "Taxes",
    changeOrders: "Change orders",
    exclusions: "Excluded costs",
  };
  // A tax line left out of the total is never hidden behind a zero: say so in words.
  const taxLines = financial?.value.lines.filter((l) => l.kind === "tax") ?? [];
  const uncountedTax = taxLines.filter((l) => !l.reimbursable).length;
  // Whether some or none are counted is decided by the counted AMOUNT, never by line counts.
  const countedTaxMinor = taxLines
    .filter((l) => l.reimbursable)
    .reduce((total, l) => total + l.amount.amountMinor, 0);
  const investmentNotes = [
    ...(uncountedTax
      ? [
          countedTaxMinor > 0
            ? "Some taxes are not included in this estimate."
            : "Taxes are not included in this estimate.",
        ]
      : financial && countedTaxMinor === 0
        ? ["No taxes are listed in this estimate."]
        : []),
    ...(financial && !financial.verified
      ? ["This is a preliminary estimate."]
      : []),
  ];
  const sentinel =
    source.materials.status === "available" &&
    source.materials.value.length === 1 &&
    source.materials.value[0].id === "not-applicable" &&
    source.materials.value[0].category === "not-applicable";
  // Reimbursables already includes direct/allowance/change orders; additive PDF rows use reimbursables+fee+tax only.
  const rows = safe.investment?.summary
    ? [
        {
          label: labels.customerReimbursables,
          amountMinor:
            safe.investment.summary.customerReimbursables.amountMinor,
        },
        {
          label: labels.builderFee,
          amountMinor: safe.investment.summary.builderFee.amountMinor,
        },
        // A zero is never printed as a tax amount; the note above says why.
        ...(safe.investment.summary.taxes.amountMinor === 0
          ? []
          : [
              {
                label: labels.taxes,
                amountMinor: safe.investment.summary.taxes.amountMinor,
              },
            ]),
      ]
    : safe.investment
      ? [
          {
            label: "Estimate for your project",
            amountMinor: safe.investment.estimatedCustomerTotal.amountMinor,
          },
        ]
      : [];
  return renderableDocument({
    schemaVersion: 1,
    id,
    version,
    createdAt: source.createdAt,
    expiresAt: source.expiresAt,
    customerName: safe.customer.name,
    // The pool's own title when the design has one; the opportunity title otherwise.
    title: safe.design.value?.title?.trim() || safe.opportunity.title,
    siteAddress: source.site
      ? source.site.label
        ? `${source.site.label} · ${source.site.address}`
        : source.site.address
      : null,
    readiness: receipt.state === "Ready" ? "ready" : "preliminary",
    // Validation and source messages stay in the snapshot receipt for staff; a homeowner
    // only ever sees the plain readiness notice and the acknowledgment notice.
    disclosures: proposalCustomerDisclosures(
      receipt.state === "Ready" ? "ready" : "preliminary",
    ),
    vision:
      safe.design.value?.description ??
      "Your project vision will be developed with the APEX Designer Pools team from your documented design brief.",
    design:
      safe.design.status === "available" && safe.design.value
        ? {
            title: safe.design.value.title,
            description: safe.design.value.description,
            dimensionsVerified: safe.design.value.measurementsVerified,
            ...(safe.design.value.geometry
              ? { geometry: safe.design.value.geometry }
              : {}),
          }
        : null,
    // The estimator's confirmed "no product selections apply" record is the only entry that
    // reads that way, and only once it is verified; unverified, it is still to be confirmed.
    materials: sentinel
      ? source.materials.status === "available" && source.materials.verified
        ? [
            {
              name: "No product selections",
              description:
                "No specific products or finishes apply to this proposal.",
              noneApply: true,
            },
          ]
        : []
      : (safe.materials.value ?? []).map((m) => ({
          name: m.name,
          description: m.description,
          provenance: m.manufacturer,
        })),
    scope: {
      inclusions: source.scope.inclusions,
      exclusions: source.scope.exclusions,
      allowances: source.scope.allowances.map((a) => {
        const line = financial?.value.lines.find(
          (entry) => entry.id === a.financialLineId,
        );
        return `${a.description} — ${a.qualification.trim() && a.qualification !== ALLOWANCE_QUALIFICATION_PLACEHOLDER ? a.qualification : PROPOSAL_TO_BE_CONFIRMED}${line && !line.reimbursable ? " (not included in this estimate)" : ""}`;
      }),
    },
    investment: safe.investment
      ? {
          currency: safe.investment.currency,
          rows,
          totalMinor: safe.investment.estimatedCustomerTotal.amountMinor,
          ...(investmentNotes.length ? { notes: investmentNotes } : {}),
        }
      : null,
    nextSteps: [
      "Review the design, scope and material selections with your APEX team.",
      "Request any changes before a revised proposal is approved.",
      "Milestones and construction dates require a separately confirmed schedule.",
      "Acknowledgment records proposal review only. A separate authorized construction contract is required.",
    ],
    contentHash,
  });
}

export async function generateProposal(
  db: Database,
  context: Context,
  raw: unknown,
) {
  manager(context);
  const input = parse(proposalGenerationInput, raw);
  const requestHash = await digest(canonicalProposalJson(input));
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${context.tenantId + ":generation:" + input.idempotencyKey},0))`,
    );
    const [old] = await tx
      .select()
      .from(p.proposalGenerationRequests)
      .where(
        and(
          eq(p.proposalGenerationRequests.tenantId, context.tenantId),
          eq(p.proposalGenerationRequests.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (old) {
      if (old.requestHash !== requestHash)
        throw new OperationError(
          409,
          "This idempotency key belongs to different proposal inputs",
        );
      const [row] = await tx
        .select()
        .from(p.proposals)
        .where(
          and(
            eq(p.proposals.tenantId, context.tenantId),
            eq(p.proposals.id, old.proposalId),
          ),
        );
      const [v] = await tx
        .select()
        .from(p.proposalVersions)
        .where(
          and(
            eq(p.proposalVersions.tenantId, context.tenantId),
            eq(p.proposalVersions.id, old.versionId),
          ),
        );
      return result(row, v);
    }
    const resolved = await resolveProposalSources(
      tx as unknown as Database,
      context,
      input,
    );
    const receipt = assessProposalReadiness(
      resolved.snapshot,
      input.requestedType,
      true,
    );
    if (receipt.state === "Blocked")
      throw new OperationError(
        422,
        receipt.issues.map((i) => i.message).join(" "),
      );
    const frozen = await createProposalSnapshot(resolved.snapshot, {
      requested: input.requestedType,
      authorized: true,
    });
    let row: ProposalRow;
    if (input.proposalId) {
      const [existing] = await tx
        .select()
        .from(p.proposals)
        .where(
          and(
            eq(p.proposals.tenantId, context.tenantId),
            eq(p.proposals.id, input.proposalId),
          ),
        )
        .for("update");
      if (!existing || existing.opportunityId !== input.opportunityId)
        throw new OperationError(
          404,
          "Proposal not found for this opportunity",
        );
      if (existing.customerId !== resolved.customerId)
        throw new OperationError(
          409,
          "The opportunity customer changed. Create a new proposal to preserve private customer identity.",
        );
      row = existing;
    } else {
      [row] = await tx
        .insert(p.proposals)
        .values({
          id: crypto.randomUUID(),
          tenantId: context.tenantId,
          opportunityId: input.opportunityId,
          customerId: resolved.customerId,
          createdBy: context.userId,
        })
        .returning();
    }
    const version = row.currentVersion + 1;
    const versionId = crypto.randomUUID();
    const doc = customerDocument(
      frozen.snapshot,
      row.id,
      version,
      frozen.contentHash,
      receipt,
    );
    // A revision never replaces a priced version with an unpriced one: that would
    // supersede it and revoke its customer link. Staff fix the sources and generate again.
    if (input.proposalId && row.currentVersion > 0 && !doc.investment) {
      const [current] = await tx
        .select({ customerDocument: p.proposalVersions.customerDocument })
        .from(p.proposalVersions)
        .where(
          and(
            eq(p.proposalVersions.tenantId, context.tenantId),
            eq(p.proposalVersions.proposalId, row.id),
            eq(p.proposalVersions.version, row.currentVersion),
          ),
        );
      if (
        (current?.customerDocument as unknown as ProposalDocument)?.investment
      ) {
        const reasons = resolved.financialDetails.length
          ? resolved.financialDetails
          : [
              resolved.snapshot.financial.status === "unavailable"
                ? resolved.snapshot.financial.reason
                : "The price is missing.",
            ];
        throw new OperationError(
          422,
          `This revision would remove the price from the current version, so nothing was changed. ${limitedMessages(reasons)} ${input.estimate ? "Fix this in the estimate" : "Fix the source records"}, then generate again.`,
        );
      }
    }
    const pdf = await renderProposalPdf(doc);
    const html = renderProposalHtml(doc);
    const [v] = await tx
      .insert(p.proposalVersions)
      .values({
        id: versionId,
        tenantId: context.tenantId,
        proposalId: row.id,
        version,
        snapshot: jsonRecord({
          source: frozen.snapshot,
          validationReceipt: receipt,
        }),
        customerDocument: jsonRecord(doc),
        contentHash: frozen.contentHash,
        readiness: receipt.state === "Ready" ? "ready" : "preliminary",
        createdBy: context.userId,
      })
      .returning();
    // Bytes go to private object storage BEFORE the evidence row is inserted. Keys are
    // content-addressed per tenant, so a retry rewrites identical bytes and an object left
    // behind by a rolled-back transaction is an unreferenced, harmless orphan. If storage
    // fails nothing is committed.
    const htmlBytes = new TextEncoder().encode(html);
    const artifacts = [
      {
        kind: "pdf",
        bytes: pdf.bytes,
        mimeType: "application/pdf",
        contentHash: pdf.sha256,
      },
      {
        kind: "html",
        bytes: htmlBytes,
        mimeType: "text/html",
        contentHash: await digest(htmlBytes),
      },
    ];
    // Reject oversized output before any object is written (nothing to orphan or retry).
    for (const artifact of artifacts)
      if (artifact.bytes.byteLength > MAX_ARTIFACT_BYTES)
        throw new OperationError(
          413,
          "The generated proposal artifact exceeds the 6 MiB limit",
        );
    for (const artifact of artifacts) {
      let stored;
      try {
        stored = await putArtifact(
          await getArtifactStorage(),
          context.tenantId,
          artifact.bytes,
          artifact.mimeType,
          artifact.contentHash,
        );
      } catch (error) {
        storageFailure(error, "write");
      }
      await tx.insert(p.proposalArtifacts).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        proposalId: row.id,
        versionId,
        kind: artifact.kind,
        mimeType: artifact.mimeType,
        contentHash: artifact.contentHash,
        contentBase64: null,
        storageKey: stored.key,
        byteSize: stored.byteSize,
        rendererVersion: PROPOSAL_ASSET_MANIFEST.rendererVersion,
        metadata: jsonRecord({
          sourceHash: frozen.contentHash,
          assets: PROPOSAL_ASSET_MANIFEST,
          execution: "embedded-pure-js-worker-compatible-v1",
        }),
        createdBy: context.userId,
      });
    }
    if (row.currentVersion > 0) {
      const [prior] = await tx
        .select()
        .from(p.proposalVersions)
        .where(
          and(
            eq(p.proposalVersions.tenantId, context.tenantId),
            eq(p.proposalVersions.proposalId, row.id),
            eq(p.proposalVersions.version, row.currentVersion),
          ),
        );
      await tx.insert(p.proposalEvents).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        proposalId: row.id,
        versionId: prior.id,
        actorId: context.userId,
        eventType: "superseded",
        fromState: row.status,
        toState: "superseded",
        payload: { supersededBy: versionId },
        idempotencyKey: `superseded:${input.idempotencyKey}`,
        requestHash,
      });
      await tx
        .update(p.proposalShareGrants)
        .set({ revokedAt: revocationTime() })
        .where(
          and(
            eq(p.proposalShareGrants.tenantId, context.tenantId),
            eq(p.proposalShareGrants.proposalId, row.id),
            sql`${p.proposalShareGrants.revokedAt} is null`,
          ),
        );
    }
    [row] = await tx
      .update(p.proposals)
      .set({
        currentVersion: version,
        lockVersion: row.lockVersion + 1,
        status: "draft",
      })
      .where(
        and(
          eq(p.proposals.tenantId, context.tenantId),
          eq(p.proposals.id, row.id),
        ),
      )
      .returning();
    await tx.insert(p.proposalGenerationRequests).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      proposalId: row.id,
      versionId,
      createdBy: context.userId,
    });
    await tx.insert(p.proposalEvents).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      proposalId: row.id,
      versionId,
      actorId: context.userId,
      eventType: "generated",
      fromState: null,
      toState: "draft",
      payload: { contentHash: frozen.contentHash, readiness: receipt.state },
      idempotencyKey: `generated:${input.idempotencyKey}`,
      requestHash,
    });
    return result(row, v);
  });
}
export async function listProposals(
  db: Database,
  context: Context,
  opportunityId?: string,
) {
  manager(context);
  if (opportunityId && !z.string().uuid().safeParse(opportunityId).success)
    throw new OperationError(400, "Invalid opportunity");
  const rows = await db
    .select({ proposal: p.proposals, version: p.proposalVersions })
    .from(p.proposals)
    .innerJoin(
      p.proposalVersions,
      and(
        eq(p.proposalVersions.tenantId, p.proposals.tenantId),
        eq(p.proposalVersions.proposalId, p.proposals.id),
        eq(p.proposalVersions.version, p.proposals.currentVersion),
      ),
    )
    .where(
      and(
        eq(p.proposals.tenantId, context.tenantId),
        ...(opportunityId
          ? [eq(p.proposals.opportunityId, opportunityId)]
          : []),
      ),
    )
    .orderBy(desc(p.proposals.createdAt));
  const opportunities = await db
    .select({ id: s.leads.id, name: s.leads.name })
    .from(s.leads)
    .where(eq(s.leads.tenantId, context.tenantId));
  const designs = await db
    .select({
      id: d.designRevisions.id,
      designId: d.designs.id,
      opportunityId: d.designs.opportunityId,
      revision: d.designRevisions.revision,
      title: d.designRevisions.title,
      description: d.designRevisions.description,
    })
    .from(d.designs)
    .innerJoin(
      d.designRevisions,
      and(
        eq(d.designs.tenantId, d.designRevisions.tenantId),
        eq(d.designs.id, d.designRevisions.designId),
      ),
    )
    .where(eq(d.designs.tenantId, context.tenantId))
    .orderBy(desc(d.designRevisions.createdAt));
  return {
    proposals: rows.map(({ proposal, version }) => ({
      ...result(proposal, version),
      opportunityId: proposal.opportunityId,
      // Staff keep the opportunity title; the customer document may carry the pool's title.
      title:
        (version.snapshot.source as unknown as ProposalSnapshot | undefined)
          ?.opportunity?.title ??
        (version.customerDocument as unknown as ProposalDocument).title,
      currentVersion: proposal.currentVersion,
      createdAt: proposal.createdAt.toISOString(),
    })),
    opportunities,
    designs,
  };
}
/** Unrevoked, unexpired private links for one exact version. */
function activeShareGrants(
  db: Database,
  tenantId: string,
  proposalId: string,
  versionId: string,
) {
  return db
    .select({ id: p.proposalShareGrants.id })
    .from(p.proposalShareGrants)
    .where(
      and(
        eq(p.proposalShareGrants.tenantId, tenantId),
        eq(p.proposalShareGrants.proposalId, proposalId),
        eq(p.proposalShareGrants.versionId, versionId),
        sql`${p.proposalShareGrants.revokedAt} is null`,
        sql`${p.proposalShareGrants.expiresAt} > now()`,
      ),
    )
    .limit(1);
}
/** Staff and customer event receipts share one tenant-wide idempotency key space. */
function lockEventKey(
  tx: { execute: Database["execute"] },
  tenantId: string,
  idempotencyKey: string,
) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tenantId + ":proposal-event:" + idempotencyKey},0))`,
  );
}
export async function getProposal(
  db: Database,
  context: Context,
  id: string,
  versionId?: string,
) {
  manager(context);
  if (!z.string().uuid().safeParse(id).success)
    throw new OperationError(404, "Proposal not found");
  const [row] = await db
    .select()
    .from(p.proposals)
    .where(
      and(eq(p.proposals.tenantId, context.tenantId), eq(p.proposals.id, id)),
    );
  if (!row) throw new OperationError(404, "Proposal not found");
  const versions = await db
    .select()
    .from(p.proposalVersions)
    .where(
      and(
        eq(p.proposalVersions.tenantId, context.tenantId),
        eq(p.proposalVersions.proposalId, id),
      ),
    )
    .orderBy(desc(p.proposalVersions.version));
  const v = versions.find((v) =>
    versionId ? v.id === versionId : v.version === row.currentVersion,
  );
  if (!v) throw new OperationError(404, "Proposal version not found");
  const events = await db
    .select({
      id: p.proposalEvents.id,
      eventType: p.proposalEvents.eventType,
      createdAt: p.proposalEvents.createdAt,
      payload: p.proposalEvents.payload,
    })
    .from(p.proposalEvents)
    .where(
      and(
        eq(p.proposalEvents.tenantId, context.tenantId),
        eq(p.proposalEvents.proposalId, id),
      ),
    )
    .orderBy(desc(p.proposalEvents.createdAt));
  const [activeGrant] =
    v.version === row.currentVersion
      ? await activeShareGrants(db, context.tenantId, id, v.id)
      : [];
  // Same lookup the approve transition uses, so the studio can disable the button for the
  // actor who moved this exact version into internal review.
  const [submission] = await db
    .select({ actorId: p.proposalEvents.actorId })
    .from(p.proposalEvents)
    .where(
      and(
        eq(p.proposalEvents.tenantId, context.tenantId),
        eq(p.proposalEvents.proposalId, id),
        eq(p.proposalEvents.versionId, v.id),
        eq(p.proposalEvents.eventType, "internal-review"),
      ),
    )
    .orderBy(desc(p.proposalEvents.createdAt))
    .limit(1);
  return {
    ...result(row, v),
    currentVersion: row.currentVersion,
    shareActive: Boolean(activeGrant),
    submittedBy: submission?.actorId ?? null,
    versionCreatedBy: v.createdBy,
    // The customer document carries the pool's title; staff also see the opportunity.
    opportunityTitle:
      (snapshot(v) as ProposalSnapshot | undefined)?.opportunity?.title ?? null,
    document: v.customerDocument as unknown as ProposalDocument,
    validation: validation(v),
    scope: (v.customerDocument as unknown as ProposalDocument).scope,
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      contentHash: v.contentHash,
      readiness: v.readiness,
      createdAt: v.createdAt.toISOString(),
    })),
    events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
  };
}
const actionInput = z
  .object({
    action: z.enum([
      "submit",
      "approve",
      "share",
      "expire",
      "revoke",
      "handoff",
    ]),
    versionId: z.string().uuid(),
    idempotencyKey: z.string().uuid(),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();
async function deriveShareToken(secret: string, grantId: string, key: string) {
  const signingKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return Array.from(
    new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        signingKey,
        new TextEncoder().encode(`apex-proposal-share-v1:${grantId}:${key}`),
      ),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
// Share tokens are signed with their own PROPOSAL_SHARE_SECRET (>= 32 chars),
// separate from the session secret, and fail closed when it is missing.
// Customers are admitted only by looking up the stored hash of the presented
// token (customerGrant); nothing re-derives a token to validate it.
async function shareToken(grantId: string, key: string) {
  const secret = process.env.PROPOSAL_SHARE_SECRET;
  if (!secret || secret.length < 32)
    throw new OperationError(503, "Secure share signing is not configured");
  return deriveShareToken(secret, grantId, key);
}
// An idempotent replay of a "share" action re-displays the link by re-deriving
// the token. Grants issued before PROPOSAL_SHARE_SECRET existed were signed
// with BETTER_AUTH_SECRET, so a replay must never hand out a link whose hash
// no longer matches the stored grant. The derived token is therefore checked
// against the stored hash: the current secret first, then (only to reproduce an
// already-issued legacy link, never to sign a new one) BETTER_AUTH_SECRET.
// If neither reproduces the stored hash the replay fails clearly instead of
// returning a dead link.
async function reissueShareToken(
  grantId: string,
  key: string,
  grant:
    { tokenHash: string; revokedAt: Date | null; expiresAt: Date } | undefined,
) {
  const storedHash = grant?.tokenHash;
  const current = await shareToken(grantId, key);
  // A revoked or expired grant would only yield a dead link.
  if (grant && (grant.revokedAt || grant.expiresAt.getTime() <= Date.now()))
    throw new OperationError(
      409,
      "This share link was revoked or has expired. Issue a new share.",
    );
  if (storedHash && (await digest(current)) === storedHash) return current;
  const legacySecret = process.env.BETTER_AUTH_SECRET;
  if (storedHash && legacySecret && legacySecret.length >= 32) {
    const legacy = await deriveShareToken(legacySecret, grantId, key);
    if ((await digest(legacy)) === storedHash) return legacy;
  }
  throw new OperationError(
    409,
    "This share link can no longer be re-displayed. Issue a new share.",
  );
}
export async function proposalAction(
  db: Database,
  context: Context,
  id: string,
  raw: unknown,
) {
  manager(context);
  const input = parse(actionInput, raw);
  const requestHash = await digest(canonicalProposalJson({ id, ...input }));
  return db.transaction(async (tx) => {
    // Without this, the same key used concurrently on two proposals would both miss the
    // receipt lookup below and one would fail on the unique receipt constraint.
    await lockEventKey(tx, context.tenantId, input.idempotencyKey);
    const [row] = await tx
      .select()
      .from(p.proposals)
      .where(
        and(eq(p.proposals.tenantId, context.tenantId), eq(p.proposals.id, id)),
      )
      .for("update");
    if (!row) throw new OperationError(404, "Proposal not found");
    const [prior] = await tx
      .select()
      .from(p.proposalEvents)
      .where(
        and(
          eq(p.proposalEvents.tenantId, context.tenantId),
          eq(p.proposalEvents.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (prior) {
      if (prior.requestHash !== requestHash || prior.proposalId !== id)
        throw new OperationError(
          409,
          "Idempotency key reused for a different action",
        );
      return {
        status: prior.toState,
        ...(prior.eventType === "contract-review-prepared"
          ? { handoff: prior.payload.handoff }
          : {}),
        ...(prior.eventType === "shared"
          ? {
              reviewUrl: `/proposal-review/${await reissueShareToken(
                String(prior.payload.grantId),
                input.idempotencyKey,
                (
                  await tx
                    .select({
                      tokenHash: p.proposalShareGrants.tokenHash,
                      revokedAt: p.proposalShareGrants.revokedAt,
                      expiresAt: p.proposalShareGrants.expiresAt,
                    })
                    .from(p.proposalShareGrants)
                    .where(
                      and(
                        eq(p.proposalShareGrants.tenantId, context.tenantId),
                        eq(
                          p.proposalShareGrants.id,
                          String(prior.payload.grantId),
                        ),
                      ),
                    )
                )[0],
              )}`,
            }
          : {}),
      };
    }
    const [v] = await tx
      .select()
      .from(p.proposalVersions)
      .where(
        and(
          eq(p.proposalVersions.tenantId, context.tenantId),
          eq(p.proposalVersions.proposalId, id),
          eq(p.proposalVersions.id, input.versionId),
        ),
      );
    if (!v || v.version !== row.currentVersion)
      throw new OperationError(
        409,
        "Select the current exact proposal version",
      );
    // Separation of duties: the actor who moved this version into internal review and the
    // version's creator may not approve it, unless they are an administrator (owner
    // decision 2026-11-29); that self-approval is recorded on the approval event.
    let submittedBy: string | null = null;
    let selfApproved = false;
    // Only an approval out of internal review is governed by separation of duties.
    if (input.action === "approve" && row.status === "internal-review") {
      const [submission] = await tx
        .select({ actorId: p.proposalEvents.actorId })
        .from(p.proposalEvents)
        .where(
          and(
            eq(p.proposalEvents.tenantId, context.tenantId),
            eq(p.proposalEvents.proposalId, id),
            eq(p.proposalEvents.versionId, v.id),
            eq(p.proposalEvents.eventType, "internal-review"),
          ),
        )
        .orderBy(desc(p.proposalEvents.createdAt))
        .limit(1);
      submittedBy = submission?.actorId ?? null;
      if (context.userId === submittedBy || context.userId === v.createdBy) {
        if (context.role !== "admin")
          throw new OperationError(
            403,
            "A different reviewer must approve this proposal",
          );
        selfApproved = true;
      }
    }
    if (input.action === "revoke" || input.action === "handoff") {
      let handoff: ReturnType<typeof contractReviewPacket> | undefined;
      if (input.action === "revoke") {
        await tx
          .update(p.proposalShareGrants)
          .set({ revokedAt: revocationTime() })
          .where(
            and(
              eq(p.proposalShareGrants.tenantId, context.tenantId),
              eq(p.proposalShareGrants.proposalId, id),
              eq(p.proposalShareGrants.versionId, v.id),
              sql`${p.proposalShareGrants.revokedAt} is null`,
            ),
          );
      } else {
        const [ack] = await tx
          .select()
          .from(p.proposalEvents)
          .where(
            and(
              eq(p.proposalEvents.tenantId, context.tenantId),
              eq(p.proposalEvents.proposalId, id),
              eq(p.proposalEvents.versionId, v.id),
              eq(p.proposalEvents.eventType, "acknowledge"),
            ),
          )
          .orderBy(desc(p.proposalEvents.createdAt))
          .limit(1);
        try {
          handoff = contractReviewPacket({
            proposalId: id,
            versionId: v.id,
            version: v.version,
            contentHash: v.contentHash,
            readiness: v.readiness,
            status: row.status,
            acknowledgment: ack
              ? {
                  eventId: ack.id,
                  createdAt: ack.createdAt.toISOString(),
                  contentHash: String(ack.payload.contentHash),
                  versionId: ack.versionId,
                }
              : null,
          });
        } catch (error) {
          throw new OperationError(
            409,
            error instanceof Error
              ? error.message
              : "Contract review is unavailable",
          );
        }
      }
      await tx.insert(p.proposalEvents).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        proposalId: id,
        versionId: v.id,
        actorId: context.userId,
        eventType:
          input.action === "revoke"
            ? "access-revoked"
            : "contract-review-prepared",
        fromState: row.status,
        toState: row.status,
        payload: {
          contentHash: v.contentHash,
          ...(handoff ? { handoff } : {}),
        },
        idempotencyKey: input.idempotencyKey,
        requestHash,
      });
      return { status: row.status, ...(handoff ? { handoff } : {}) };
    }
    // A link that was revoked or lapsed can be replaced for the same exact version while
    // the customer review is still open; the workflow state itself does not change.
    const reissue =
      input.action === "share" &&
      (row.status === "shared" || row.status === "customer-review");
    const to: ProposalWorkflowState = reissue
      ? (row.status as ProposalWorkflowState)
      : (
          {
            submit: "internal-review",
            approve: "approved",
            share: "shared",
            expire: "expired",
          } as const
        )[input.action];
    const transition = {
      role: context.role,
      currentVersionId: v.id,
      expectedVersionId: input.versionId,
      customerAuthorized: false,
      readiness: v.readiness === "ready" ? "Ready" : "Preliminary",
      expiresAt: snapshot(v).expiresAt,
      now: new Date().toISOString(),
      actorId: context.userId,
      submittedBy,
      createdBy: v.createdBy,
    } as const;
    try {
      if (reissue)
        assertProposalShareReissue(
          row.status as ProposalWorkflowState,
          transition,
        );
      else
        assertProposalTransition(
          row.status as ProposalWorkflowState,
          to,
          transition,
        );
    } catch (e) {
      throw new OperationError(
        409,
        e instanceof Error ? e.message : "Transition is not allowed",
      );
    }
    if (
      reissue &&
      (
        await activeShareGrants(
          tx as unknown as Database,
          context.tenantId,
          id,
          v.id,
        )
      ).length
    )
      throw new OperationError(
        409,
        "An active private review link already exists. Revoke it before issuing a new one.",
      );
    const payload: Record<string, unknown> = { contentHash: v.contentHash };
    if (selfApproved) payload.selfApproved = true;
    let reviewUrl: string | undefined;
    if (input.action === "share") {
      if (!row.customerId)
        throw new OperationError(
          422,
          "Link a canonical customer before sharing; create a new proposal after updating the opportunity",
        );
      const proposalExpiry = snapshot(v).expiresAt
        ? proposalExpiryTime(snapshot(v).expiresAt!)
        : null;
      const expiry = new Date(
        input.expiresAt ?? proposalExpiry ?? Date.now() + 7 * 86400000,
      );
      if (
        !Number.isFinite(expiry.getTime()) ||
        expiry.getTime() <= Date.now() ||
        expiry.getTime() > Date.now() + 30 * 86400000
      )
        throw new OperationError(
          422,
          "Choose a share expiry within the next 30 days",
        );
      if (proposalExpiry !== null && expiry.getTime() > proposalExpiry)
        throw new OperationError(
          422,
          "Share access cannot outlive proposal expiration",
        );
      const grantId = crypto.randomUUID();
      const token = await shareToken(grantId, input.idempotencyKey);
      await tx.insert(p.proposalShareGrants).values({
        id: grantId,
        tenantId: context.tenantId,
        proposalId: id,
        versionId: v.id,
        customerId: row.customerId,
        tokenHash: await digest(token),
        expiresAt: expiry,
        createdBy: context.userId,
      });
      payload.grantId = grantId;
      payload.expiresAt = expiry.toISOString();
      if (reissue) payload.reissued = true;
      reviewUrl = `/proposal-review/${token}`;
    }
    if (input.action === "expire")
      await tx
        .update(p.proposalShareGrants)
        .set({ revokedAt: revocationTime() })
        .where(
          and(
            eq(p.proposalShareGrants.tenantId, context.tenantId),
            eq(p.proposalShareGrants.proposalId, id),
            sql`${p.proposalShareGrants.revokedAt} is null`,
          ),
        );
    await tx
      .update(p.proposals)
      .set({ status: to, lockVersion: row.lockVersion + 1 })
      .where(
        and(eq(p.proposals.tenantId, context.tenantId), eq(p.proposals.id, id)),
      );
    await tx.insert(p.proposalEvents).values({
      id: crypto.randomUUID(),
      tenantId: context.tenantId,
      proposalId: id,
      versionId: v.id,
      actorId: context.userId,
      // A reissued link is still a "shared" receipt so an idempotent replay re-displays it.
      eventType: reissue ? "shared" : to,
      fromState: row.status,
      toState: to,
      payload,
      idempotencyKey: input.idempotencyKey,
      requestHash,
    });
    return { status: to, ...(reviewUrl ? { reviewUrl } : {}) };
  });
}
async function customerGrant(db: Database, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token))
    throw new OperationError(404, "Proposal access not found");
  const [found] = await db
    .select({
      grant: p.proposalShareGrants,
      proposal: p.proposals,
      version: p.proposalVersions,
    })
    .from(p.proposalShareGrants)
    .innerJoin(
      p.proposals,
      and(
        eq(p.proposals.tenantId, p.proposalShareGrants.tenantId),
        eq(p.proposals.id, p.proposalShareGrants.proposalId),
      ),
    )
    .innerJoin(
      p.proposalVersions,
      and(
        eq(p.proposalVersions.tenantId, p.proposalShareGrants.tenantId),
        eq(p.proposalVersions.id, p.proposalShareGrants.versionId),
        eq(p.proposalVersions.proposalId, p.proposalShareGrants.proposalId),
      ),
    )
    .where(eq(p.proposalShareGrants.tokenHash, await digest(token)));
  if (!found) throw new OperationError(404, "Proposal access not found");
  const source = snapshot(found.version);
  if (
    found.grant.revokedAt ||
    found.grant.expiresAt.getTime() <= Date.now() ||
    found.proposal.status === "expired" ||
    found.version.version !== found.proposal.currentVersion ||
    (source.expiresAt && proposalExpiryTime(source.expiresAt) <= Date.now())
  )
    throw new OperationError(
      410,
      "This proposal has expired or been superseded. Request a current private link.",
    );
  if (
    ![
      "shared",
      "customer-review",
      "accepted",
      "revision-requested",
      "declined",
    ].includes(found.proposal.status)
  )
    throw new OperationError(
      403,
      "This proposal is not shared for customer review",
    );
  return found;
}
export async function getCustomerProposal(db: Database, token: string) {
  const { grant, proposal, version } = await customerGrant(db, token);
  const history = await db
    .select({
      id: p.proposalEvents.id,
      eventType: p.proposalEvents.eventType,
      payload: p.proposalEvents.payload,
      createdAt: p.proposalEvents.createdAt,
    })
    .from(p.proposalEvents)
    .where(
      and(
        eq(p.proposalEvents.tenantId, grant.tenantId),
        eq(p.proposalEvents.versionId, version.id),
        eq(p.proposalEvents.grantId, grant.id),
      ),
    )
    .orderBy(desc(p.proposalEvents.createdAt));
  // Comparison only includes previously shared versions of this exact proposal/customer; unshared drafts stay private.
  const prior = await db
    .select({ document: p.proposalVersions.customerDocument })
    .from(p.proposalShareGrants)
    .innerJoin(
      p.proposalVersions,
      and(
        eq(p.proposalVersions.tenantId, p.proposalShareGrants.tenantId),
        eq(p.proposalVersions.id, p.proposalShareGrants.versionId),
      ),
    )
    .where(
      and(
        eq(p.proposalShareGrants.tenantId, grant.tenantId),
        eq(p.proposalShareGrants.proposalId, grant.proposalId),
        eq(p.proposalShareGrants.customerId, grant.customerId),
        sql`${p.proposalVersions.version} < ${version.version}`,
      ),
    )
    .orderBy(desc(p.proposalVersions.version))
    .limit(1);
  return {
    document: version.customerDocument as unknown as ProposalDocument,
    status: proposal.status,
    versionId: version.id,
    history: history.map((h) => ({
      id: h.id,
      eventType: h.eventType,
      message: typeof h.payload.message === "string" ? h.payload.message : "",
      createdAt: h.createdAt.toISOString(),
    })),
    ...(prior[0] ? { previousDocument: prior[0].document } : {}),
  };
}
const customerActionInput = z
  .object({
    action: z.enum([
      "view",
      "comment",
      "change-request",
      "acknowledge",
      "decline",
    ]),
    versionId: z.string().uuid().optional(),
    message: z.string().trim().min(1).max(4000).optional(),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export async function customerProposalAction(
  db: Database,
  token: string,
  raw: unknown,
) {
  const input = parse(customerActionInput, raw);
  if (
    (input.action === "comment" || input.action === "change-request") &&
    !input.message
  )
    throw new OperationError(400, "Describe your comment or requested change");
  return db.transaction(async (tx) => {
    const initial = await customerGrant(tx as unknown as Database, token);
    await lockEventKey(tx, initial.grant.tenantId, input.idempotencyKey);
    const [row] = await tx
      .select()
      .from(p.proposals)
      .where(
        and(
          eq(p.proposals.tenantId, initial.grant.tenantId),
          eq(p.proposals.id, initial.proposal.id),
        ),
      )
      .for("update");
    const { grant, version } = await customerGrant(
      tx as unknown as Database,
      token,
    );
    if (input.versionId && input.versionId !== version.id)
      throw new OperationError(
        409,
        "This private link is bound to another exact proposal version",
      );
    const requestHash = await digest(
      canonicalProposalJson({ grantId: grant.id, ...input }),
    );
    const [prior] = await tx
      .select()
      .from(p.proposalEvents)
      .where(
        and(
          eq(p.proposalEvents.tenantId, grant.tenantId),
          eq(p.proposalEvents.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (prior) {
      if (prior.requestHash !== requestHash || prior.grantId !== grant.id)
        throw new OperationError(
          409,
          "Idempotency key reused for a different review",
        );
      return { status: prior.toState, versionId: version.id };
    }
    let state = row.status as ProposalWorkflowState;
    if (["accepted", "declined", "revision-requested"].includes(state))
      throw new OperationError(
        409,
        "A response is already recorded; contact APEX for a revised proposal",
      );
    const context = {
      role: "customer" as const,
      currentVersionId: version.id,
      expectedVersionId: version.id,
      customerAuthorized: true,
      readiness:
        version.readiness === "ready"
          ? ("Ready" as const)
          : ("Preliminary" as const),
      expiresAt: snapshot(version).expiresAt,
      now: new Date().toISOString(),
    };
    if (state === "shared") {
      try {
        assertProposalTransition(state, "customer-review", context);
      } catch (e) {
        throw new OperationError(
          409,
          e instanceof Error ? e.message : "Review transition is not allowed",
        );
      }
      await tx.insert(p.proposalEvents).values({
        id: crypto.randomUUID(),
        tenantId: grant.tenantId,
        proposalId: row.id,
        versionId: version.id,
        grantId: grant.id,
        eventType: "customer-review",
        fromState: state,
        toState: "customer-review",
        payload: { accessMethod: "private-capability-link" },
        idempotencyKey: `opened:${input.idempotencyKey}`,
        requestHash,
      });
      state = "customer-review";
    }
    const to =
      input.action === "acknowledge"
        ? "accepted"
        : input.action === "decline"
          ? "declined"
          : input.action === "change-request"
            ? "revision-requested"
            : state;
    if (to !== state)
      try {
        assertProposalTransition(state, to, context);
      } catch (e) {
        throw new OperationError(
          409,
          e instanceof Error ? e.message : "Review transition is not allowed",
        );
      }
    if (to !== row.status)
      await tx
        .update(p.proposals)
        .set({ status: to, lockVersion: row.lockVersion + 1 })
        .where(
          and(
            eq(p.proposals.tenantId, grant.tenantId),
            eq(p.proposals.id, row.id),
          ),
        );
    await tx.insert(p.proposalEvents).values({
      id: crypto.randomUUID(),
      tenantId: grant.tenantId,
      proposalId: row.id,
      versionId: version.id,
      grantId: grant.id,
      eventType: input.action,
      fromState: state,
      toState: to,
      payload: {
        ...(input.message ? { message: input.message } : {}),
        acknowledgmentOnly: input.action === "acknowledge",
        contentHash: version.contentHash,
        accessMethod: "private-capability-link",
        contractExecution: false,
      },
      idempotencyKey: input.idempotencyKey,
      requestHash,
    });
    return { status: to, versionId: version.id };
  });
}
export async function proposalArtifact(
  db: Database,
  context: Context,
  id: string,
  versionId: string | undefined,
  kind: "pdf" | "html",
) {
  const detail = await getProposal(db, context, id, versionId);
  const [artifact] = await db
    .select()
    .from(p.proposalArtifacts)
    .where(
      and(
        eq(p.proposalArtifacts.tenantId, context.tenantId),
        eq(p.proposalArtifacts.proposalId, id),
        eq(p.proposalArtifacts.versionId, detail.versionId),
        eq(p.proposalArtifacts.kind, kind),
      ),
    );
  if (!artifact) throw new OperationError(404, "Artifact not found");
  return artifact;
}
export async function customerProposalArtifact(
  db: Database,
  token: string,
  kind: "pdf" | "html",
) {
  const { grant, version } = await customerGrant(db, token);
  const [artifact] = await db
    .select()
    .from(p.proposalArtifacts)
    .where(
      and(
        eq(p.proposalArtifacts.tenantId, grant.tenantId),
        eq(p.proposalArtifacts.proposalId, grant.proposalId),
        eq(p.proposalArtifacts.versionId, version.id),
        eq(p.proposalArtifacts.kind, kind),
      ),
    );
  if (!artifact) throw new OperationError(404, "Artifact not found");
  return artifact;
}
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
function body(request: Request) {
  return readJsonBody(request, {
    limit: 262144,
    keepBom: true,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Proposal input exceeds 256 KiB")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}
export function handleProposals(
  request: Request,
  params: {
    id?: string;
    token?: string;
    action?: boolean;
    artifact?: "pdf" | "html";
  } = {},
) {
  return withDatabase(async () => {
    try {
      const url = new URL(request.url);
      if (request.method !== "GET") assertSameOrigin(request);
      if (!["GET", "POST"].includes(request.method))
        throw new OperationError(405, "Method not allowed");
      let data: unknown;
      if (params.token) {
        const { getDatabase } = await import("./db");
        const db = await getDatabase();
        if (params.artifact) {
          if (request.method !== "GET")
            throw new OperationError(405, "Method not allowed");
          return await artifactResponse(
            await customerProposalArtifact(db, params.token, params.artifact),
          );
        }
        data =
          request.method === "GET"
            ? await getCustomerProposal(db, params.token)
            : await customerProposalAction(
                db,
                params.token,
                await body(request),
              );
      } else {
        const { db, context } = await authorize(request);
        if (params.artifact && params.id) {
          if (request.method !== "GET")
            throw new OperationError(405, "Method not allowed");
          return await artifactResponse(
            await proposalArtifact(
              db,
              context,
              params.id,
              url.searchParams.get("versionId") ?? undefined,
              params.artifact,
            ),
          );
        }
        if (request.method === "GET")
          data = params.id
            ? await getProposal(
                db,
                context,
                params.id,
                url.searchParams.get("versionId") ?? undefined,
              )
            : await listProposals(
                db,
                context,
                url.searchParams.get("opportunityId") ?? undefined,
              );
        else
          data =
            params.action && params.id
              ? await proposalAction(
                  db,
                  context,
                  params.id,
                  await body(request),
                )
              : await generateProposal(db, context, await body(request));
      }
      return Response.json(data, { headers: privateHeaders });
    } catch (error) {
      return proposalErrorResponse(error);
    }
  });
}
const idempotencyConstraints = new Set([
  "proposal_events_tenant_id_idempotency_key_unique",
  "proposal_generation_requests_tenant_id_idempotency_key_unique",
]);
/** A PostgreSQL unique violation on a proposal idempotency receipt, however the driver wraps it. */
function isIdempotencyConflict(error: unknown) {
  for (
    let e: unknown = error, depth = 0;
    e && typeof e === "object" && depth < 5;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    if (
      code === "23505" &&
      typeof constraint === "string" &&
      idempotencyConstraints.has(constraint)
    )
      return true;
  }
  return false;
}
/**
 * Only deliberate, customer-safe failures (OperationError, ProposalInputError) expose a
 * message. Anything else, including an unexpected RangeError/TypeError, is reported and
 * answered generically so internal details never reach a client or a share-link holder.
 */
export function proposalErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof ProposalInputError) return reply(error.message, 422);
  if (error instanceof ZodError)
    return reply("Provide valid proposal details", 422);
  if (isIdempotencyConflict(error))
    return reply("Idempotency key reused for a different action", 409);
  reportServerError(error, { route: "proposals", status: 503 });
  return reply("Proposal Studio is unavailable. Please retry.", 503);
}
/** Streams verified bytes only: a missing, resized or tampered object never reaches a client. */
export async function artifactResponse(
  artifact: typeof p.proposalArtifacts.$inferSelect,
) {
  let bytes: Uint8Array;
  try {
    bytes = await readArtifactBytes(artifact, getArtifactStorage);
  } catch (error) {
    storageFailure(error, `read (artifact ${artifact.id})`);
  }
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      ...privateHeaders,
      "Content-Type": artifact.mimeType,
      "Content-Disposition": `${artifact.kind === "pdf" ? "attachment" : "inline"}; filename="apex-proposal-${artifact.versionId}.${artifact.kind === "pdf" ? "pdf" : "html"}"`,
      "Content-Security-Policy": privateArtifactCsp,
      ETag: `"${artifact.contentHash}"`,
    },
  });
}
