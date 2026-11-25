import { z } from "zod";
export const division = z.enum([
  "designer-pools",
  "concrete-coating",
  "design-renovation",
]);
const uuid = z.string().uuid();
const text = (max = 5000) => z.string().trim().max(max);
export const commandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("createCampaign"),
    name: text(160).min(1),
    division,
    objective: text(1000).min(1),
  }),
  z.object({
    action: z.literal("registerAsset"),
    name: text(160).min(1),
    division,
    sourceUrl: z
      .string()
      .url()
      .max(2048)
      .refine(
        (value) => new URL(value).protocol === "https:",
        "Use an HTTPS asset reference",
      ),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    rights: z.enum(["owned", "licensed", "concept"]),
    consent: z.boolean(),
  }),
  z.object({
    action: z.literal("createContent"),
    title: text(200).min(1),
    division,
    format: z.enum(["static", "carousel", "reel"]),
    caption: text(),
    headline: text(300),
    campaignId: uuid.optional(),
    assetIds: z.array(uuid).max(20),
  }),
  z.object({
    action: z.literal("reviseContent"),
    id: uuid,
    version: z.number().int().positive(),
    title: text(200).min(1),
    caption: text(),
    headline: text(300),
    assetIds: z.array(uuid).max(20),
  }),
  z.object({
    action: z.literal("submitContent"),
    id: uuid,
    version: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("approveContent"),
    id: uuid,
    version: z.number().int().positive(),
    // Required (and only accepted) when an administrator approves their own revision.
    selfApproval: z.literal(true).optional(),
  }),
  z.object({
    action: z.literal("rejectContent"),
    id: uuid,
    version: z.number().int().positive(),
    reason: text(1000).min(1),
  }),
  z.object({
    action: z.literal("scheduleContent"),
    id: uuid,
    version: z.number().int().positive(),
    scheduledAt: z.string().datetime(),
    channel: z.enum(["instagram", "facebook"]),
  }),
  z.object({
    action: z.literal("cancelSchedule"),
    id: uuid,
    version: z.number().int().positive(),
  }),
]);
export type MarketingCommand = z.infer<typeof commandSchema>;
