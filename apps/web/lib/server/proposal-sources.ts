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

export const proposalGenerationInput = z
  .object({
    opportunityId: z.string().uuid(),
    designRevisionId: z.string().uuid().optional(),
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
        pricing: priceEvidenceInput.optional(),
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
  input: ProposalGenerationInput,
): Promise<{ snapshot: ProposalSnapshot; customerId: string | null }> {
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
    site: property
      ? {
          propertyId: property.id,
          label: property.label,
          address: formatPropertyAddress(property),
        }
      : null,
    design,
    takeoff:
      manual?.takeoff !== undefined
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
    pricing:
      manual?.pricing !== undefined
        ? sourced("pricing", manual.pricing)
        : unavailable(
            "Effective-dated supplier pricing is unavailable; provide verified quote records.",
          ),
    financial:
      manual?.financial !== undefined
        ? sourced("financial", manual.financial as ProposalFinancialInput)
        : unavailable(
            "Provide verified direct costs, separate allowances, currency and project-specific contractual fee terms.",
          ),
    scope: (manual?.scope as ProposalScope) ?? {
      inclusions: [],
      exclusions: [],
      allowances: [],
    },
    assets: PROPOSAL_ASSETS,
    expiresAt: manual?.expiresAt ?? null,
  };
  return { snapshot, customerId: customer?.id ?? null };
}
