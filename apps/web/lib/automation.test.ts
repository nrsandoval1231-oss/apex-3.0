import { describe, expect, it } from "vitest";
import { parseAutomationRequest, signAutomationBody, validateAutomationPayload, verifyAutomationSignature } from "./automation";

describe("automation contract", () => {
  it("accepts a current signature and rejects tampering and stale replay", async () => {
    const timestamp = String(Date.now());
    const rawBody = JSON.stringify({ action: "claim", workerId: "n8n" });
    const signature = await signAutomationBody("a sufficiently long integration secret", timestamp, rawBody);
    expect(await verifyAutomationSignature({ secret: "a sufficiently long integration secret", timestamp, signature, rawBody })).toBe(true);
    expect(await verifyAutomationSignature({ secret: "a sufficiently long integration secret", timestamp, signature, rawBody: rawBody + " " })).toBe(false);
    expect(await verifyAutomationSignature({ secret: "a sufficiently long integration secret", timestamp: "1700000000", signature, rawBody })).toBe(false);
  });

  it("rejects URL injection, credential-shaped values and unknown request fields", () => {
    expect(() => validateAutomationPayload({ imageUrl: "https://evil.example/image" })).toThrow(/URLs/);
    expect(() => validateAutomationPayload({ accessToken: "private" })).toThrow(/Credential/);
    expect(() => parseAutomationRequest(JSON.stringify({ action: "claim", workerId: "n8n", tenantId: "other" }))).toThrow();
  });

  it("fails closed for publishing jobs", () => {
    expect(() => parseAutomationRequest(JSON.stringify({ action: "enqueue", idempotencyKey: "61f500d0-3637-4b53-9ce4-c1339af6d182", kind: "meta_publish", payload: {} }))).toThrow(/disabled/);
  });
});
