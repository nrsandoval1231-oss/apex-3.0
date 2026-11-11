import { describe, expect, it } from "vitest";
import { designInput, revisionInput } from "./design";

describe("precontract design input", () => {
  const valid = { opportunityId: "21c27ae8-7502-40aa-bef8-c22a8c2f238a", title: "Pool concept", description: "Customer supplied concept", sourceReference: "Conversation dated 2026-11-11" };
  it("requires an existing opportunity reference and explicit source provenance", () => {
    expect(designInput.safeParse(valid).success).toBe(true);
    expect(designInput.safeParse({ ...valid, sourceReference: " " }).success).toBe(false);
    expect(designInput.safeParse({ ...valid, opportunityId: "not-an-id" }).success).toBe(false);
  });
  it("accepts bounded supplied measurements as unverified inputs and rejects fabricated metadata", () => {
    expect(designInput.safeParse({ ...valid, measurements: { length: "32 ft", width: 14 } }).success).toBe(true);
    expect(designInput.safeParse({ ...valid, measurements: { area: { value: 400 } } }).success).toBe(false);
    expect(designInput.safeParse({ ...valid, measurementsVerified: true }).success).toBe(false);
    expect(revisionInput.safeParse({ title: "Concept", description: "Based on provided source", sourceReference: "Photo 1", version: 1, tenantId: "forged" }).success).toBe(false);
  });
});
