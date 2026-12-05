import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import {
  isProposalDate,
  type ProposalSnapshot,
  type SourceState,
  type ProposalDesign,
  type ProposalFinancialInput,
  type ProposalMaterial,
  type ProposalScope,
} from "../../../../packages/domain/src/proposal";
import { PROPOSAL_ASSETS } from "../proposal-assets";
import { formatPropertyAddress } from "../crm";
import { OperationError, type Context } from "./operations";
import type { Database } from "./db";
import { priceEvidenceInput } from "./proposal-pricing";
import {
  assessEstimateCompleteness,
  estimateToProposalInputs,
} from "../../../../packages/domain/src/estimate-draft";
import { hasSavedEstimate, loadEstimateForGeneration } from "./estimates";

/** At most ten messages, then a count, so a long list never becomes a huge error. */
export function limitedMessages(messages: string[]) {
  const shown = messages.slice(0, 10).join(" ");
  return messages.length > 10
    ? `${shown} …and ${messages.length - 10} more.`
    : shown;
}

export const proposalGenerationInput = z
  .object({
    opportunityId: z.string().uuid(),
    designRevisionId: z.string().uuid().optional(),
    proposalId: z.string().uuid().optional(),
    idempotencyKey: z.string().uuid(),
    requestedType: z.enum(["preliminary", "contract-ready"]),
    // The saved estimate to freeze, at the version the caller last saw.
    estimate: z
      .object({
        id: z.string().uuid(),
        version: z.number().int().min(1).max(2147483647),
      })
      .strict()
      .optional(),
    manual: z
      .object({
        sourceReference: z.string().trim().min(1).max(2000),
        verified: z.literal(true),
        scope: z.unknown().optional(),
        financial: z.unknown().optional(),
        materials: z.unknown().optional(),
        design: z.unknown().optional(),
        takeoff: z.unknown().optional(),
        bom: z.unknown().optional(),
        pricing: priceEvidenceInput.optional(),
        // The domain's date format; a date-only expiration lasts through that UTC day.
        expiresAt: z.string().refine(isProposalDate).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((value) => !(value.estimate && value.manual), {
    message: "Use either a saved estimate or manual source records, not both",
  });
export type ProposalGenerationInput = z.infer<typeof proposalGenerationInput>;
const unavailable = <T>(reason: string): SourceState<T> => ({
  status: "unavailable",
  reason,
});

/** Bounded adapters. No supplier, accounting, engineering or material data is invented. */
export async function resolveProposalSources(
  db: Database,
  context: Context,
  input: ProposalGenerationInput,
): Promise<{
  snapshot: ProposalSnapshot;
  customerId: string | null;
  /** Staff-only reasons the price is unavailable (never frozen into a customer document). */
  financialDetails: string[];
}> {
  const [lead] = await db
    .select()
    .from(s.leads)
    .where(
      and(
        eq(s.leads.tenantId, context.tenantId),
        eq(s.leads.id, input.opportunityId),
      ),
    );
  if (!lead) throw new OperationError(404, "Opportunity not found");
  // A closed opportunity keeps its proposal; only that proposal may be revised.
  if (!input.proposalId && (lead.stage === "won" || lead.stage === "lost"))
    throw new OperationError(
      409,
      "This opportunity is closed. Revise its existing proposal instead of creating a new one.",
    );
  const [customer] = lead.customerId
    ? await db
        .select()
        .from(s.customers)
        .where(
          and(
            eq(s.customers.tenantId, context.tenantId),
            eq(s.customers.id, lead.customerId),
          ),
        )
    : [];
  if (input.requestedType === "contract-ready" && !customer)
    throw new OperationError(
      422,
      "Link a verified customer identity before contract-ready generation",
    );
  // The linked site is frozen into the snapshot; later property edits never change issued versions.
  const [property] =
    customer && lead.propertyId
      ? await db
          .select()
          .from(s.properties)
          .where(
            and(
              eq(s.properties.tenantId, context.tenantId),
              eq(s.properties.customerId, customer.id),
              eq(s.properties.id, lead.propertyId),
            ),
          )
      : [];
  const manual = input.manual;
  const createdAt = new Date();
  // The estimate is read in the generation transaction (this db is that transaction) and
  // frozen below; its later edits never reach an issued version.
  const estimate = input.estimate
    ? await loadEstimateForGeneration(
        db,
        context,
        input.opportunityId,
        input.estimate,
      )
    : null;
  // A saved estimate is never silently ignored: generating without it would supersede a
  // priced version and revoke its customer link.
  if (
    !estimate &&
    !manual &&
    (await hasSavedEstimate(db, context, input.opportunityId))
  )
    throw new OperationError(
      409,
      "This opportunity has a saved estimate. Generate the proposal from it (reload the page if you did not expect this).",
    );
  if (estimate) {
    const missing = assessEstimateCompleteness(estimate.content, {
      asOf: createdAt.toISOString(),
      evidence: estimate.evidence,
    });
    // A past expiration is refused in both modes; everything else only for contract-ready.
    const blocking =
      input.requestedType === "contract-ready"
        ? missing
        : missing.filter((issue) => issue.path === "expiresAt");
    if (blocking.length)
      throw new OperationError(
        422,
        `The estimate is not complete enough for a ${input.requestedType === "contract-ready" ? "contract-ready proposal" : "proposal"}. ${limitedMessages(blocking.map((issue) => issue.message))}`,
      );
  }
  const fromEstimate = estimate
    ? estimateToProposalInputs(estimate.content, {
        estimateId: estimate.row.id,
        version: estimate.row.version,
        now: createdAt,
        evidence: estimate.evidence,
      })
    : null;
  const sourced = <T>(name: string, value: T): SourceState<T> => ({
    status: "available",
    value,
    verified: true,
    reference: {
      module: `manual-${name}`,
      recordId: input.idempotencyKey,
      revision:
        value &&
        typeof value === "object" &&
        typeof (value as { revision?: unknown }).revision === "string"
          ? String((value as { revision?: unknown }).revision)
          : "1",
      provenance: manual!.sourceReference,
    },
  });
  let design: SourceState<ProposalDesign> = unavailable(
    "Select or create a sourced design revision; measured geometry is unavailable.",
  );
  // to_jsonb permits a stable optional precision_plan adapter before or after Design Studio PR29, without importing its schema or migration.
  const revisions = await db
    .select({
      row: sql<Record<string, unknown>>`to_jsonb(${d.designRevisions})`,
    })
    .from(d.designRevisions)
    .innerJoin(
      d.designs,
      and(
        eq(d.designs.tenantId, d.designRevisions.tenantId),
        eq(d.designs.id, d.designRevisions.designId),
      ),
    )
    .where(
      and(
        eq(d.designRevisions.tenantId, context.tenantId),
        eq(d.designs.opportunityId, input.opportunityId),
        ...(input.designRevisionId
          ? [eq(d.designRevisions.id, input.designRevisionId)]
          : []),
      ),
    )
    .orderBy(
      desc(d.designRevisions.createdAt),
      desc(d.designRevisions.revision),
    )
    .limit(1);
  if (input.designRevisionId && !revisions.length)
    throw new OperationError(
      404,
      "Design revision not found for this opportunity",
    );
  if (revisions.length) {
    const r = revisions[0].row;
    design = {
      status: "available",
      verified: false,
      reference: {
        module: "design-studio",
        recordId: String(r.id),
        revision: String(r.revision),
        provenance: String(r.source_reference),
      },
      value: {
        id: String(r.id),
        revision: String(r.revision),
        title: String(r.title),
        description: String(r.description),
        sourceReference: String(r.source_reference),
        measurementsVerified: false,
        geometry: (r.precision_plan as Record<string, unknown> | null) ?? null,
      },
    };
  }
  if (manual?.design !== undefined)
    design = sourced("design", manual.design as ProposalDesign);
  // With an estimate, the design is the estimate's own state (available or not), so the
  // takeoff, which names the design revision, always matches it. A chosen design
  // revision is recorded when its text is what the estimate carries.
  if (fromEstimate) {
    design = fromEstimate.design;
    const chosen = input.designRevisionId ? revisions[0]?.row : undefined;
    if (
      design.status === "available" &&
      chosen &&
      design.value.title === String(chosen.title).trim() &&
      design.value.description === String(chosen.description).trim()
    ) {
      const note = ` Title and description taken from design revision ${String(chosen.id)} (revision ${String(chosen.revision)}).`;
      design = {
        ...design,
        reference: {
          ...design.reference,
          provenance: design.reference.provenance + note,
        },
        value: {
          ...design.value,
          sourceReference: design.value.sourceReference + note,
        },
      };
    }
  }
  const snapshot: ProposalSnapshot = {
    schemaVersion: 1,
    createdAt: createdAt.toISOString(),
    customer: {
      id: customer?.id ?? lead.id,
      name: customer?.name ?? lead.name,
    },
    opportunity: {
      id: lead.id,
      title: lead.serviceInterest || "Pool & outdoor living proposal",
    },
    site: property
      ? {
          propertyId: property.id,
          label: property.label,
          address: formatPropertyAddress(property),
        }
      : null,
    design,
    takeoff: fromEstimate
      ? fromEstimate.takeoff
      : manual?.takeoff !== undefined
        ? sourced("takeoff", manual.takeoff as Record<string, unknown>)
        : unavailable(
            "Validated construction takeoff integration is unavailable; provide verified quantity evidence.",
          ),
    bom: fromEstimate
      ? fromEstimate.bom
      : manual?.bom !== undefined
        ? sourced("bom", manual.bom as Record<string, unknown>)
        : unavailable(
            "Versioned BOM integration is unavailable; provide a verified assembly/material schedule.",
          ),
    materials: fromEstimate
      ? fromEstimate.materials
      : manual?.materials !== undefined
        ? sourced("materials", manual.materials as ProposalMaterial[])
        : unavailable(
            "Material Atelier selections are unavailable; confirm genuine products and provenance.",
          ),
    pricing: fromEstimate
      ? fromEstimate.pricing
      : manual?.pricing !== undefined
        ? sourced("pricing", manual.pricing)
        : unavailable(
            "Effective-dated supplier pricing is unavailable; provide verified quote records.",
          ),
    financial: fromEstimate
      ? fromEstimate.financial
      : manual?.financial !== undefined
        ? sourced("financial", manual.financial as ProposalFinancialInput)
        : unavailable(
            "Provide verified direct costs, separate allowances, currency and project-specific contractual fee terms.",
          ),
    scope: fromEstimate?.scope ??
      (manual?.scope as ProposalScope) ?? {
        inclusions: [],
        exclusions: [],
        allowances: [],
      },
    assets: PROPOSAL_ASSETS,
    expiresAt: fromEstimate
      ? fromEstimate.expiresAt
      : (manual?.expiresAt ?? null),
  };
  return {
    snapshot,
    customerId: customer?.id ?? null,
    financialDetails: fromEstimate?.financialDetails ?? [],
  };
}
