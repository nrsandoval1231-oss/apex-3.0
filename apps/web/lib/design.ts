import { z } from "zod";
import { validatePrecisionPlan, type PrecisionPlan } from "../../../packages/domain/src/precision";

const precisionPlanInput = z.unknown().transform((value, ctx): PrecisionPlan => {
  try { return validatePrecisionPlan(value); }
  catch { ctx.addIssue({ code: "custom", message: "Provide a valid dimensioned precision plan" }); return z.NEVER; }
});

const measurementsInput = z.record(
  z.string().trim().min(1).max(64),
  z.union([z.string().trim().min(1).max(120), z.number().finite()]),
).refine((value) => Object.keys(value).length <= 40, "Use no more than 40 measurement values");
export const designInput = z.object({
  opportunityId: z.string().uuid(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(10000),
  sourceReference: z.string().trim().min(1).max(2000),
  measurements: measurementsInput.optional(),
  precisionPlan: precisionPlanInput.optional(),
}).strict();
export const revisionInput = designInput.omit({ opportunityId: true }).extend({
  version: z.number().int().positive(),
}).strict();
export type DesignInput = z.infer<typeof designInput>;
export type DesignRevision = {
  id: string;
  designId: string;
  opportunityId: string;
  revision: number;
  title: string;
  description: string;
  sourceReference: string;
  measurements: Record<string, unknown> | null;
  measurementsVerified: false;
  precisionPlan: PrecisionPlan | null;
  createdBy: string;
  createdAt: string;
};
