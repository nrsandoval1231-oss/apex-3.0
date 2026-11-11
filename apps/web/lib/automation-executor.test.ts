import { describe, expect, it } from "vitest";
import { executeClaimedAutomationJob, UnconfiguredAutomationCapability } from "./automation-executor";
import { parseAutomationRequest } from "./automation";

const job = (kind: string, payload: Record<string, unknown>) => ({ id: "b2e493c3-fad8-4b80-8c0b-8ed8cbe1353e", kind, payload, lease_token: "f9fd0960-0c43-4e47-8071-77f27ba39027" });

describe("local automation executor", () => {
  it("creates the established Monday/Wednesday/Friday plan", () => {
    expect(executeClaimedAutomationJob(job("weekly_planning", { weekStarting: "2026-11-09" }))).toEqual({ type: "weekly_cadence", dates: ["2026-11-09", "2026-11-11", "2026-11-13"] });
  });

  it("generates bounded monthly concepts and static artwork locally", () => {
    const plan = executeClaimedAutomationJob(job("weekly_planning", { month: "2026-11" }));
    expect(plan.type).toBe("creative_plan");
    expect(plan.concepts).toHaveLength(12);
    const production = executeClaimedAutomationJob(job("production", { division: "designer-pools", format: "carousel", topic: "A pool for family gatherings" }));
    expect(production.type).toBe("static_concept_art");
    expect(production.artwork).toHaveLength(3);
    expect((production.artwork as string[])[0]).toContain("<svg");
    expect(production.creative).toMatchObject({ conceptLabel: "Concept illustration" });
    const completion = JSON.stringify({ action: "complete", jobId: "b2e493c3-fad8-4b80-8c0b-8ed8cbe1353e", leaseToken: "f9fd0960-0c43-4e47-8071-77f27ba39027", outcome: "succeeded", result: production });
    expect(new TextEncoder().encode(completion).length).toBeLessThan(16_000);
    expect(() => parseAutomationRequest(completion)).not.toThrow();
    expect(() => parseAutomationRequest(JSON.stringify({ action: "complete", jobId: "b2e493c3-fad8-4b80-8c0b-8ed8cbe1353e", leaseToken: "f9fd0960-0c43-4e47-8071-77f27ba39027", outcome: "succeeded", result: production }))).not.toThrow();
  });

  it("returns real quality findings and fails closed for unavailable evidence providers", () => {
    const verdict = executeClaimedAutomationJob(job("quality_review", { creative: { headline: "Guaranteed results: 40% growth", caption: "A concept", brief: "A post concept", format: "post" } }));
    expect(verdict).toMatchObject({ type: "quality_review", valid: false });
    expect(verdict.issues).toContain("Remove unsupported performance or superiority claims");
    expect(() => executeClaimedAutomationJob(job("competitor_intelligence", {}))).toThrow(UnconfiguredAutomationCapability);
    expect(() => executeClaimedAutomationJob(job("performance_snapshot", {}))).toThrow(/Meta Graph API access is not configured/);
    expect(() => executeClaimedAutomationJob(job("meta_publish", {}))).toThrow(/publishing authority is not configured/);
  });
});
