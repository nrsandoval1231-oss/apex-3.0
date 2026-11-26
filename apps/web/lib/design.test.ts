import { describe, expect, it } from "vitest";
import {
  designInput,
  revisionInput,
  savedGeometryEnvelopeSchema,
} from "./design";
import { QUANTITY_MODEL_VERSION } from "../../../packages/designer-engine/src/approvedTakeoff";

describe("precontract design input", () => {
  const valid = {
    opportunityId: "21c27ae8-7502-40aa-bef8-c22a8c2f238a",
    title: "Pool concept",
    description: "Customer supplied concept",
    sourceReference: "Conversation dated 2026-11-11",
  };
  it("requires an existing opportunity reference and explicit source provenance", () => {
    expect(designInput.safeParse(valid).success).toBe(true);
    expect(
      designInput.safeParse({ ...valid, sourceReference: " " }).success,
    ).toBe(false);
    expect(
      designInput.safeParse({ ...valid, opportunityId: "not-an-id" }).success,
    ).toBe(false);
    expect(
      designInput.safeParse({ ...valid, requestId: "not-an-id" }).success,
    ).toBe(false);
    expect(
      revisionInput.safeParse({
        title: "Concept",
        description: "Source",
        sourceReference: "Call",
        version: 1,
        requestId: crypto.randomUUID(),
      }).success,
    ).toBe(false);
  });
  it("accepts bounded supplied measurements as unverified inputs and rejects fabricated metadata", () => {
    expect(
      designInput.safeParse({
        ...valid,
        measurements: { length: "32 ft", width: 14 },
      }).success,
    ).toBe(true);
    expect(
      designInput.safeParse({
        ...valid,
        measurements: { area: { value: 400 } },
      }).success,
    ).toBe(false);
    expect(
      designInput.safeParse({ ...valid, measurementsVerified: true }).success,
    ).toBe(false);
    expect(
      revisionInput.safeParse({
        title: "Concept",
        description: "Based on provided source",
        sourceReference: "Photo 1",
        version: 1,
        tenantId: "forged",
      }).success,
    ).toBe(false);
  });
  it("accepts only a complete versioned job-file envelope and rejects malformed or unversioned geometry", () => {
    const geometryEnvelope = {
      schemaVersion: 1,
      engineVersion: "designer-0.1.0",
      quantityModelVersion: QUANTITY_MODEL_VERSION,
      jobFile: JSON.stringify({
        apexDesignerJob: 3,
        savedFrom: "Apex Designer",
        job: {},
      }),
    };
    expect(designInput.safeParse({ ...valid, geometryEnvelope }).success).toBe(
      true,
    );
    const historicalEnvelope = {
      ...geometryEnvelope,
      quantityModelVersion: "designer-quantity-v5",
    };
    expect(
      savedGeometryEnvelopeSchema.safeParse(historicalEnvelope).success,
    ).toBe(true);
    // v6 was current before the v7 numbering change: still readable, never new input.
    const v6Envelope = {
      ...geometryEnvelope,
      quantityModelVersion: "designer-quantity-v6",
    };
    expect(savedGeometryEnvelopeSchema.safeParse(v6Envelope).success).toBe(
      true,
    );
    expect(
      designInput.safeParse({ ...valid, geometryEnvelope: v6Envelope }).success,
    ).toBe(false);
    expect(
      designInput.safeParse({ ...valid, geometryEnvelope: historicalEnvelope })
        .success,
    ).toBe(false);
    expect(
      designInput.safeParse({
        ...valid,
        geometryEnvelope: {
          ...geometryEnvelope,
          quantityModelVersion: "unknown",
        },
      }).success,
    ).toBe(false);
    expect(
      designInput.safeParse({
        ...valid,
        geometryEnvelope: { schemaVersion: 1, jobFile: "{}" },
      }).success,
    ).toBe(false);
    expect(
      revisionInput.safeParse({
        title: "Concept",
        description: "Source",
        sourceReference: "Call",
        version: 1,
        geometryEnvelope: { ...geometryEnvelope, jobFile: "{}" },
      }).success,
    ).toBe(true);
  });
});
