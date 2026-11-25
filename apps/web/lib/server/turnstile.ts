// Cloudflare Turnstile server-side verification for the public inquiry form.
// The fetch implementation is injectable so tests never touch the network.
import { isLoopbackHttp } from "./auth-config";
export const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Cloudflare documents tokens as at most 2048 characters.
const MAX_TOKEN_LENGTH = 2048;
const DEFAULT_TIMEOUT_MS = 5000;

export type TurnstileOutcome =
  | { ok: true }
  // The visitor's token is missing, malformed, expired, reused or refused.
  | { ok: false; reason: "invalid" }
  // We could not obtain a verdict (network failure, timeout, bad upstream
  // response) or the server is misconfigured. Callers must fail closed.
  | { ok: false; reason: "unavailable" };

export type TurnstileRequest = {
  token: unknown;
  secret: string;
  remoteIp?: string | null;
  // Lets a client retry the same submission with the same token (a Turnstile
  // token is otherwise single-use).
  idempotencyKey?: string;
  // Hostname the challenge must have been solved on. A siteverify response that
  // reports a different (or no) hostname is rejected. Skipped only for
  // Cloudflare's documented dummy secrets, see isDummySecret.
  expectedHostname?: string;
  // The configured public origin (defaults to BETTER_AUTH_URL). A dummy secret is
  // refused unless this is a plain-http loopback origin, see isDummySecret.
  publicOrigin?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

// Cloudflare's published test secrets (always pass / always fail / token already
// spent) start with 1x, 2x or 3x followed by 31 zeros. Their siteverify answers
// always report the hostname "example.com", so the hostname comparison cannot be
// applied to them. Real secrets never have this form, so the check stays enforced
// everywhere else, and a response without a hostname fails closed.
function isDummySecret(secret: string) {
  return /^[123]x0{31}/.test(secret);
}

// Error codes that mean the verifier or our configuration is at fault rather
// than the visitor, so the request must not be reported as a bad token.
const serverSideErrors = new Set([
  "missing-input-secret",
  "invalid-input-secret",
  "bad-request",
  "internal-error",
]);

export async function verifyTurnstile({
  token,
  secret,
  remoteIp,
  idempotencyKey,
  expectedHostname,
  publicOrigin = process.env.BETTER_AUTH_URL,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: TurnstileRequest): Promise<TurnstileOutcome> {
  if (isDummySecret(secret) && !isLoopbackHttp(publicOrigin))
    return { ok: false, reason: "unavailable" };
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH
  )
    return { ok: false, reason: "invalid" };
  let response: Response;
  try {
    response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret,
        response: token,
        ...(remoteIp ? { remoteip: remoteIp } : {}),
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  // Cloudflare answers 200 for a verdict. Anything else is an upstream problem.
  if (!response.ok) return { ok: false, reason: "unavailable" };
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (typeof result !== "object" || result === null)
    return { ok: false, reason: "unavailable" };
  const verdict = result as {
    success?: unknown;
    hostname?: unknown;
    "error-codes"?: unknown;
  };
  if (verdict.success === true) {
    if (
      expectedHostname &&
      !isDummySecret(secret) &&
      (typeof verdict.hostname !== "string" ||
        verdict.hostname.toLowerCase() !== expectedHostname.toLowerCase())
    )
      return { ok: false, reason: "invalid" };
    return { ok: true };
  }
  if (verdict.success !== false) return { ok: false, reason: "unavailable" };
  const codes = Array.isArray(verdict["error-codes"])
    ? verdict["error-codes"]
    : [];
  return {
    ok: false,
    reason: codes.some((code) => serverSideErrors.has(String(code)))
      ? "unavailable"
      : "invalid",
  };
}
