import { z } from "zod";

export const automationJobKinds = [
  "competitor_intelligence",
  "weekly_planning",
  "production",
  "quality_review",
  "approval_notification",
  "meta_publish",
  "performance_snapshot",
] as const;

export const automationRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("enqueue"),
      idempotencyKey: z.string().uuid(),
      kind: z.enum(automationJobKinds),
      payload: z.record(z.string(), z.unknown()).default({}),
    })
    .strict(),
  z
    .object({ action: z.literal("claim"), workerId: z.string().min(1).max(80) })
    .strict(),
  // Extends a current lease held by the caller; bound to the lease token like completion.
  z
    .object({
      action: z.literal("heartbeat"),
      jobId: z.string().uuid(),
      leaseToken: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("complete"),
      jobId: z.string().uuid(),
      leaseToken: z.string().uuid(),
      outcome: z.enum(["succeeded", "failed"]),
      result: z.record(z.string(), z.unknown()).optional(),
      error: z.string().max(1000).optional(),
    })
    .strict(),
]);

export type AutomationRequest = z.infer<typeof automationRequestSchema>;

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// A signed request is accepted only this far from its timestamp (either direction). Claim
// receipt retention is derived from it: see lib/server/automation-receipts.ts.
export const AUTOMATION_SIGNATURE_TOLERANCE_MS = 5 * 60_000;
// A claim lease lasts this long and a heartbeat renews it to this long from now, but never past
// AUTOMATION_MAX_LEASE_SECONDS after the claim, so a stuck worker cannot hold a job forever.
export const AUTOMATION_LEASE_SECONDS = 300;
export const AUTOMATION_MAX_LEASE_SECONDS = 3600;
// A job whose lease expired this many times is failed instead of being claimed again.
export const AUTOMATION_MAX_ATTEMPTS = 5;
// A claim receipt that holds a lease is replayed (lease token included) only this long after
// the claim: enough for a worker to recover a lost response, but shorter than the signature
// tolerance so a captured signed claim request discloses the lease for at most this window.
export const AUTOMATION_CLAIM_REPLAY_SECONDS = 60;
const MAX_BODY_BYTES = 16_384;
const MAX_DEPTH = 5;
const MAX_NODES = 300;
const PRIVATE_KEY =
  /(?:secret|token|password|authorization|cookie|access.?key|credential)/i;
const URL_VALUE = /https?:\/\//i;

export function validateAutomationPayload(
  value: unknown,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Payload must be an object");
  let nodes = 0;
  const visit = (item: unknown, depth: number): void => {
    nodes++;
    if (nodes > MAX_NODES || depth > MAX_DEPTH)
      throw new Error("Payload exceeds size limits");
    if (Array.isArray(item)) {
      item.forEach((child) => visit(child, depth + 1));
      return;
    }
    if (!item || typeof item !== "object") {
      if (
        typeof item === "string" &&
        URL_VALUE.test(item.replaceAll("http://www.w3.org/2000/svg", ""))
      )
        throw new Error("URLs are not accepted in automation payloads");
      if (typeof item === "string" && item.length > 2000)
        throw new Error("Payload string is too long");
      return;
    }
    for (const [key, child] of Object.entries(item)) {
      if (PRIVATE_KEY.test(key))
        throw new Error("Credential-like payload fields are not accepted");
      visit(child, depth + 1);
    }
  };
  visit(value, 0);
  return value as Record<string, unknown>;
}

export async function signAutomationBody(
  secret: string,
  timestamp: string,
  rawBody: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${rawBody}`),
  );
  return [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyAutomationSignature(input: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  now?: number;
}): Promise<boolean> {
  if (
    new TextEncoder().encode(input.rawBody).length > MAX_BODY_BYTES ||
    !input.timestamp ||
    !/^\d{10,13}$/.test(input.timestamp) ||
    !input.signature ||
    !/^[a-f0-9]{64}$/.test(input.signature)
  )
    return false;
  const numeric = Number(input.timestamp);
  const millis = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  if (
    Math.abs((input.now ?? Date.now()) - millis) >
    AUTOMATION_SIGNATURE_TOLERANCE_MS
  )
    return false;
  const expected = await signAutomationBody(
    input.secret,
    input.timestamp,
    input.rawBody,
  );
  let difference = 0;
  for (let i = 0; i < expected.length; i++)
    difference |= expected.charCodeAt(i) ^ input.signature.charCodeAt(i);
  return difference === 0;
}

export function parseAutomationRequest(rawBody: string): AutomationRequest {
  const parsed = automationRequestSchema.parse(JSON.parse(rawBody));
  if (parsed.action === "enqueue" && parsed.kind === "meta_publish")
    throw new Error(
      "Publishing is disabled until an explicitly authorized provider is configured",
    );
  if (parsed.action === "enqueue") validateAutomationPayload(parsed.payload);
  if (parsed.action === "complete" && parsed.result)
    validateAutomationPayload(parsed.result);
  return parsed;
}
