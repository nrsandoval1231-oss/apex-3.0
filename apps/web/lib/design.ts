import { z } from "zod";
import { DESIGNER_ENGINE_VERSION } from "../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../packages/designer-engine/src/approvedTakeoff";

const measurementsInput = z
  .record(
    z.string().trim().min(1).max(64),
    z.union([z.string().trim().min(1).max(120), z.number().finite()]),
  )
  .refine(
    (value) => Object.keys(value).length <= 40,
    "Use no more than 40 measurement values",
  );
const geometryEnvelopeShape = {
  schemaVersion: z.literal(1),
  engineVersion: z.literal(DESIGNER_ENGINE_VERSION),
  jobFile: z.string().min(1).max(32768),
};
export const currentGeometryEnvelopeSchema = z
  .object({
    ...geometryEnvelopeShape,
    quantityModelVersion: z.literal(QUANTITY_MODEL_VERSION),
  })
  .strict();
/** Persisted v5 envelopes are read-only compatibility data after the v6 bump. */
export const savedGeometryEnvelopeSchema = z.union([
  currentGeometryEnvelopeSchema,
  z
    .object({
      ...geometryEnvelopeShape,
      quantityModelVersion: z.literal("designer-quantity-v5"),
    })
    .strict(),
]);
export const designInput = z
  .object({
    requestId: z.string().uuid().optional(),
    opportunityId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(10000),
    sourceReference: z.string().trim().min(1).max(2000),
    measurements: measurementsInput.optional(),
    geometryEnvelope: currentGeometryEnvelopeSchema.optional(),
  })
  .strict();
export const revisionInput = designInput
  .omit({ opportunityId: true, requestId: true })
  .extend({
    version: z.number().int().positive(),
  })
  .strict();
export type DesignInput = z.infer<typeof designInput>;
export type GeometryEnvelope = z.infer<typeof savedGeometryEnvelopeSchema>;
export type CurrentGeometryEnvelope = z.infer<
  typeof currentGeometryEnvelopeSchema
>;
export type DesignRevision = {
  id: string;
  designId: string;
  opportunityId: string;
  revision: number;
  title: string;
  description: string;
  sourceReference: string;
  measurements: Record<string, unknown> | null;
  geometryEnvelope: GeometryEnvelope | null;
  measurementsVerified: false;
  createdBy: string;
  createdAt: string;
};
