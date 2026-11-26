import { describe, expect, it } from "vitest";
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import {
  currentGeometryEnvelopeSchema,
  designInput,
  revisionInput,
} from "../design";
import {
  estimateRequest,
  estimateTarget,
  failureMessage,
  modelState,
  saveRequest,
} from "./api";
import { saveReadiness } from "./live";
import { starterJob } from "./job-edit";

const base = {
  opportunityId: "7d3f5c5e-9f8a-4c32-8b52-0a0a5c0d1a11",
  requestId: "0e9d2b6a-1c1b-4b9f-9d63-6a0f0a0e0c22",
  title: "  Pool design ",
  description: " Designer model ",
  sourceReference: " Staff entry ",
};

describe("save requests", () => {
  const ready = saveReadiness(starterJob("t"));
  if (!ready.ok) throw new Error(ready.reason);

  it("a new design is a POST with the idempotency key and the current-model envelope", () => {
    const request = saveRequest({
      ...base,
      designId: null,
      version: null,
      jobFile: ready.jobFile,
    });
    expect(request.method).toBe("POST");
    expect(request.url).toBe("/api/designs");
    expect(request.body["requestId"]).toBe(base.requestId);
    expect(request.body["title"]).toBe("Pool design");
    expect(request.body["geometryEnvelope"]).toEqual({
      schemaVersion: 1,
      engineVersion: DESIGNER_ENGINE_VERSION,
      quantityModelVersion: QUANTITY_MODEL_VERSION,
      jobFile: ready.jobFile,
    });
    // Exactly what the server schema accepts.
    expect(designInput.safeParse(request.body).success).toBe(true);
  });

  it("an existing design appends with the version the editor saw (stale saves then 409)", () => {
    const request = saveRequest({
      ...base,
      designId: "d4c1a8f0-2c2f-4a52-8a7a-6f6e8a9d1b33",
      version: 3,
      jobFile: ready.jobFile,
    });
    expect(request.method).toBe("PATCH");
    expect(request.url).toBe(
      "/api/designs?id=d4c1a8f0-2c2f-4a52-8a7a-6f6e8a9d1b33",
    );
    expect(request.body["version"]).toBe(3);
    expect(request.body["requestId"]).toBeUndefined();
    expect(revisionInput.safeParse(request.body).success).toBe(true);
    expect(() =>
      saveRequest({
        ...base,
        designId: "d4c1a8f0-2c2f-4a52-8a7a-6f6e8a9d1b33",
        version: null,
        jobFile: ready.jobFile,
      }),
    ).toThrow();
  });

  it("the envelope passes the same schema the server uses for new input", () => {
    const request = saveRequest({
      ...base,
      designId: null,
      version: null,
      jobFile: ready.jobFile,
    });
    expect(
      currentGeometryEnvelopeSchema.safeParse(request.body["geometryEnvelope"])
        .success,
    ).toBe(true);
  });
});

describe("estimate handoff", () => {
  it("creates the source with an idempotency key and navigates to estimating", () => {
    expect(
      estimateRequest(
        "5b0b3a52-8d0c-4f6c-8a53-0f0f0a0e0d44",
        "9a1f0b8c-3f3c-4a8e-9f51-5c0d0e0f0a55",
      ),
    ).toEqual({
      url: "/api/designer-estimates",
      method: "POST",
      body: {
        designRevisionId: "5b0b3a52-8d0c-4f6c-8a53-0f0f0a0e0d44",
        idempotencyKey: "9a1f0b8c-3f3c-4a8e-9f51-5c0d0e0f0a55",
      },
    });
    expect(estimateTarget("opp-1", "est-2")).toBe(
      "/estimates/new?opportunityId=opp-1&designerEstimateId=est-2",
    );
  });
});

describe("failures are reported truthfully", () => {
  it("a stale save says someone else saved, and that edits are kept until reload", () => {
    const message = failureMessage(
      409,
      { error: "This design changed. Reload and try again." },
      "save",
    );
    expect(message).toMatch(/changed/);
    expect(message).toMatch(/Someone else saved/);
    expect(message).toMatch(/not lost until you reload/);
  });

  it("other statuses never claim success", () => {
    expect(failureMessage(401, null, "save")).toMatch(/Sign in/);
    expect(failureMessage(403, null, "estimate")).toMatch(/managers/);
    expect(
      failureMessage(422, { error: "Hydraulics failed" }, "estimate"),
    ).toBe("Hydraulics failed");
    expect(failureMessage(503, null, "save")).toMatch(/Nothing was changed/);
  });
});

describe("older models", () => {
  it("v5 and v6 revisions are older; the current one is current", () => {
    expect(modelState({ quantityModelVersion: QUANTITY_MODEL_VERSION })).toBe(
      "current",
    );
    expect(modelState({ quantityModelVersion: "designer-quantity-v6" })).toBe(
      "older",
    );
    expect(modelState({ quantityModelVersion: "designer-quantity-v5" })).toBe(
      "older",
    );
    expect(modelState(null)).toBe("none");
  });
});
