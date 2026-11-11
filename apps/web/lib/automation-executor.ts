import {
  composeCarousel,
  generateCreative,
  generateMonthlyPlan,
  planWeeklyCadence,
  renderStaticCreative,
  validateCreative,
  type CreativeDivision,
  type CreativeFormat,
} from "./creative";
import { validateAutomationPayload } from "./automation";

export type ClaimedAutomationJob = {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  lease_token: string;
};

export class UnconfiguredAutomationCapability extends Error {
  constructor(public capability: string) {
    super(`${capability} is not configured; no evidence or provider result was fabricated`);
  }
}

function requiredText(payload: Record<string, unknown>, key: string, max: number): string {
  const value = payload[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) throw new Error(`${key} must contain 1–${max} characters`);
  return value.trim();
}

function division(value: unknown): CreativeDivision {
  if (value !== "designer-pools" && value !== "concrete-coating" && value !== "design-renovation") throw new Error("division must be an approved APEX division");
  return value;
}

function format(value: unknown): CreativeFormat {
  if (value !== "post" && value !== "carousel" && value !== "reel") throw new Error("format must be post, carousel, or reel");
  return value;
}

function boundedResult(value: Record<string, unknown>): Record<string, unknown> {
  const encoded = JSON.stringify(value);
  if (new TextEncoder().encode(encoded).length > 12_000) throw new Error("Automation result exceeds the 12 KB receipt limit");
  return value;
}

export function executeClaimedAutomationJob(job: ClaimedAutomationJob): Record<string, unknown> {
  const payload = validateAutomationPayload(job.payload);
  if (job.kind === "weekly_planning") {
    if (typeof payload.month === "string") {
      const plan = generateMonthlyPlan({ month: requiredText(payload, "month", 7) });
      return boundedResult({ type: "creative_plan", month: payload.month, concepts: plan.map(({ division, format, topic, scheduledFor, headline, caption, storyCategory, rotation, conceptLabel }) => ({ division, format, topic, scheduledFor, headline, caption, storyCategory, rotation, conceptLabel })) });
    }
    const weekStarting = requiredText(payload, "weekStarting", 10);
    return { type: "weekly_cadence", dates: planWeeklyCadence(weekStarting) };
  }
  if (job.kind === "production") {
    const creative = generateCreative({
      division: division(payload.division),
      format: format(payload.format),
      topic: requiredText(payload, "topic", 180),
      ...(typeof payload.scheduledFor === "string" ? { scheduledFor: payload.scheduledFor } : {}),
    });
    const review = validateCreative(creative);
    if (!review.valid) throw new Error(`Creative failed quality review: ${review.issues.join("; ")}`);
    const artwork = creative.format === "post"
      ? [renderStaticCreative({ ...creative, label: creative.conceptLabel })]
      : creative.format === "carousel"
        ? composeCarousel({ division: creative.division, headline: creative.headline, caption: creative.caption })
        : [];
    return boundedResult({ type: creative.format === "reel" ? "storyboard_concept" : "static_concept_art", creative, artwork });
  }
  if (job.kind === "quality_review") {
    const item = payload.creative;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("creative object is required");
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.headline !== "string" || typeof candidate.caption !== "string" || typeof candidate.brief !== "string") throw new Error("creative must include headline, caption, and brief text");
    const verdict = validateCreative({ headline: candidate.headline, caption: candidate.caption, brief: candidate.brief, format: format(candidate.format) });
    return { type: "quality_review", valid: verdict.valid, issues: verdict.issues };
  }
  if (job.kind === "competitor_intelligence") throw new UnconfiguredAutomationCapability("Competitor research provider");
  if (job.kind === "approval_notification") throw new UnconfiguredAutomationCapability("Approval notification provider");
  if (job.kind === "performance_snapshot") throw new UnconfiguredAutomationCapability("Official Meta Graph API access");
  if (job.kind === "meta_publish") throw new UnconfiguredAutomationCapability("Meta publishing authority");
  throw new Error("Unknown automation job kind");
}
