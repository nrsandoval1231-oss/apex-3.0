import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import * as e from "../../../../packages/database/src/schema-designer-estimates";
import {
  isProposalDate,
  type ProposalSnapshot,
  type SourceState,
  type ProposalDesign,
  type ProposalFinancialInput,
  type ProposalMaterial,
  type ProposalScope,
} from "../../../../packages/domain/src/proposal";
import {
  EstimateInputError,
  proposalSourcesFromEstimate,
  type EstimateProposalSources,
} from "../../../../packages/domain/src/estimate";
import { PROPOSAL_ASSETS } from "../proposal-assets";
import { currentDesignRevisionIdFor, loadApprovedEstimate } from "./estimates";
import { OperationError, type Context } from "./operations";
import type { Database } from "./db";
import { proposalGeometryFromJobFile } from "../designer-estimate";
import type { GeometryEnvelope } from "../design";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";

export const proposalGenerationInput = z
  .object({
    opportunityId: z.string().uuid(),
    designRevisionId: z.string().uuid().optional(),
    estimateRevisionId: z.string().uuid().optional(),
    /** An approved, priced estimate (core `estimates` row) that supplies pricing and takeoff. */
    estimateId: z.string().uuid().optional(),
    proposalId: z.string().uuid().optional(),
    idempotencyKey: z.string().uuid(),
    requestedType: z.enum(["preliminary", "contract-ready"]),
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
        pricing: z.unknown().optional(),
        // The domain's date format; a date-only expiration lasts through that UTC day.
        expiresAt: z.string().refine(isProposalDate).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ProposalGenerationInput = z.infer<typeof proposalGenerationInput>;
const unavailable = <T>(reason: string): SourceState<T> => ({
  status: "unavailable",
  reason,
});

/** Bounded adapters. No supplier, accounting, engineering or material data is invented. */
export async function resolveProposalSources(
  db: Database,
  context: Context,
  request: ProposalGenerationInput,
): Promise<{
  snapshot: ProposalSnapshot;
  customerId: string | null;
  estimate: { id: string; digest: string } | null;
}> {
  let input = request;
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
  const manual = input.manual;
  // An approved estimate supplies financial, pricing and takeoff itself. It cannot be mixed
  // with pasted copies of those sources, so one pinned digest explains every price.
  let fromEstimate: {
    id: string;
    revision: number;
    digest: string;
    sources: EstimateProposalSources;
  } | null = null;
  if (input.estimateId) {
    if (
      manual?.financial !== undefined ||
      manual?.pricing !== undefined ||
      manual?.takeoff !== undefined ||
      (manual?.scope as { allowances?: unknown[] } | undefined)?.allowances
        ?.length
    )
      throw new OperationError(
        409,
        "An approved estimate supplies pricing, takeoff and allowances; remove the pasted copies",
      );
    const { row, approved } = await loadApprovedEstimate(
      db,
      context,
      input.estimateId,
      input.opportunityId,
    );
    if (row.designRevisionId) {
      if (
        input.designRevisionId &&
        input.designRevisionId !== row.designRevisionId
      )
        throw new OperationError(
          409,
          "The selected design revision is not the one this estimate prices",
        );
      input = {
        ...input,
        designRevisionId: row.designRevisionId,
        estimateRevisionId:
          input.estimateRevisionId ?? row.designerEstimateId ?? undefined,
      };
    }
    try {
      fromEstimate = {
        id: row.id,
        revision: row.revision,
        digest: approved.digest,
        sources: await proposalSourcesFromEstimate(approved, {
          asOf: new Date().toISOString(),
          ...(row.designId
            ? {
                currentDesignRevisionId: await currentDesignRevisionIdFor(
                  db,
                  context.tenantId,
                  row,
                ),
              }
            : {}),
        }),
      };
    } catch (error) {
      if (error instanceof EstimateInputError)
        throw new OperationError(422, error.message);
      throw error;
    }
  }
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
  // Keep the optional geometry envelope compatible with existing rows and schema migrations.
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
  let selectedEstimate: Record<string, unknown> | null = null;
  let selectedEstimateStale = false;
  if (input.estimateRevisionId) {
    if (!input.designRevisionId)
      throw new OperationError(
        400,
        "Select the exact design revision with the estimate revision",
      );
    if (manual?.design !== undefined || manual?.takeoff !== undefined)
      throw new OperationError(
        409,
        "An explicitly selected Designer estimate cannot be replaced by manual design or takeoff evidence",
      );
    const [estimate] = await db
      .select({
        row: sql<Record<string, unknown>>`to_jsonb(${e.designerEstimates})`,
      })
      .from(e.designerEstimates)
      .where(
        and(
          eq(e.designerEstimates.tenantId, context.tenantId),
          eq(e.designerEstimates.id, input.estimateRevisionId),
          eq(e.designerEstimates.designRevisionId, input.designRevisionId),
          eq(e.designerEstimates.opportunityId, input.opportunityId),
        ),
      );
    if (!estimate)
      throw new OperationError(
        404,
        "Unpriced estimate revision not found for the selected design revision",
      );
    selectedEstimate = estimate.row;
    if (selectedEstimate.status !== "unapproved")
      throw new OperationError(
        422,
        "Selected Designer estimate is not an unapproved draft",
      );
    if (selectedEstimate.quantity_model_version !== QUANTITY_MODEL_VERSION)
      throw new OperationError(
        422,
        "Save a new design revision using current quantity model before creating a proposal from this estimate",
      );
    const [currentDesign] = await db
      .select({ version: d.designs.version })
      .from(d.designs)
      .where(
        and(
          eq(d.designs.tenantId, context.tenantId),
          eq(d.designs.id, String(selectedEstimate.design_id)),
        ),
      );
    selectedEstimateStale = Boolean(
      currentDesign &&
      Number(selectedEstimate.design_revision) !== currentDesign.version,
    );
  }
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
        geometry: (() => {
          const rawEnvelope =
            (r.geometry_envelope as GeometryEnvelope | null) ?? null;
          if (!rawEnvelope) return null;
          try {
            return proposalGeometryFromJobFile(
              rawEnvelope.jobFile,
            ) as unknown as Record<string, unknown>;
          } catch {
            // Keep invalid saved geometry unavailable; never turn it into quantities.
            return null;
          }
        })(),
        ...(selectedEstimate
          ? {
              designerSource: {
                envelope: selectedEstimate.source_envelope as GeometryEnvelope,
                estimateRevision: {
                  id: String(selectedEstimate.id),
                  revision: String(selectedEstimate.revision),
                  status: "unapproved" as const,
                  stale: selectedEstimateStale,
                },
                estimateDraft: {
                  status: "unapproved",
                  designRevision: {
                    id: String(selectedEstimate.design_revision_id),
                    revision: String(selectedEstimate.design_revision),
                  },
                  engineVersion: String(selectedEstimate.engine_version),
                  quantityModelVersion: String(
                    selectedEstimate.quantity_model_version,
                  ),
                  jobInputSha256: String(selectedEstimate.job_input_sha256),
                  quantityPayloadSha256: String(
                    selectedEstimate.quantity_payload_sha256,
                  ),
                  calcLedgerSha256: String(selectedEstimate.calc_ledger_sha256),
                  quantities: selectedEstimate.quantities,
                  calcLedger: selectedEstimate.calc_ledger,
                  assumptions: selectedEstimate.assumptions,
                },
              },
            }
          : {}),
      },
    };
  }
  if (manual?.design !== undefined)
    design = sourced("design", manual.design as ProposalDesign);
  const estimateSource = <T>(name: string, value: T): SourceState<T> => ({
    status: "available",
    value,
    verified: true,
    reference: {
      module: "apex-estimate",
      recordId: fromEstimate!.id,
      revision: String(fromEstimate!.revision),
      provenance: `Approved estimate revision ${fromEstimate!.revision} (${name}), digest ${fromEstimate!.digest}`,
    },
  });
  const snapshot: ProposalSnapshot = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    customer: {
      id: customer?.id ?? lead.id,
      name: customer?.name ?? lead.name,
    },
    opportunity: {
      id: lead.id,
      title: lead.serviceInterest || "Pool & outdoor living proposal",
    },
    design,
    takeoff: fromEstimate?.sources.takeoff
      ? estimateSource(
          "takeoff",
          fromEstimate.sources.takeoff as unknown as Record<string, unknown>,
        )
      : manual?.takeoff !== undefined
        ? sourced("takeoff", manual.takeoff as Record<string, unknown>)
        : unavailable(
            "Validated construction takeoff integration is unavailable; provide verified quantity evidence.",
          ),
    bom:
      manual?.bom !== undefined
        ? sourced("bom", manual.bom as Record<string, unknown>)
        : unavailable(
            "Versioned BOM integration is unavailable; provide a verified assembly/material schedule.",
          ),
    materials:
      manual?.materials !== undefined
        ? sourced("materials", manual.materials as ProposalMaterial[])
        : unavailable(
            "Material Atelier selections are unavailable; confirm genuine products and provenance.",
          ),
    pricing: fromEstimate
      ? estimateSource(
          "pricing",
          fromEstimate.sources.pricing as unknown as Record<string, unknown>,
        )
      : manual?.pricing !== undefined
        ? sourced("pricing", manual.pricing as Record<string, unknown>)
        : unavailable(
            "Effective-dated supplier pricing is unavailable; provide verified quote records.",
          ),
    financial: fromEstimate
      ? estimateSource("financial", fromEstimate.sources.financial)
      : manual?.financial !== undefined
        ? sourced("financial", manual.financial as ProposalFinancialInput)
        : unavailable(
            "Provide verified direct costs, separate allowances, currency and project-specific contractual fee terms.",
          ),
    scope: fromEstimate
      ? {
          inclusions:
            (manual?.scope as ProposalScope | undefined)?.inclusions ?? [],
          exclusions: [
            ...((manual?.scope as ProposalScope | undefined)?.exclusions ?? []),
            ...fromEstimate.sources.exclusions,
          ],
          allowances: [...fromEstimate.sources.allowances],
        }
      : ((manual?.scope as ProposalScope) ?? {
          inclusions: [],
          exclusions: [],
          allowances: [],
        }),
    assets: PROPOSAL_ASSETS,
    expiresAt: manual?.expiresAt ?? null,
  };
  return {
    snapshot,
    customerId: customer?.id ?? null,
    estimate: fromEstimate
      ? { id: fromEstimate.id, digest: fromEstimate.digest }
      : null,
  };
}
