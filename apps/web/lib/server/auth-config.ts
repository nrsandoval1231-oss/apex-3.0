import type { BetterAuthOptions } from "better-auth";
import { twoFactor } from "better-auth/plugins/two-factor";
import { ConfigurationError } from "./config-error";

// Pure Better Auth configuration helpers (no I/O) so limits and policy flags can be
// unit-tested without a database.

export const SESSION_EXPIRES_IN = 60 * 60 * 24 * 7;
export const SESSION_UPDATE_AGE = 60 * 60 * 24;
export const SESSION_FRESH_AGE = 60 * 15;

export const TWO_FACTOR_ISSUER = "Apex Designer Pools";

type Rule = { window: number; max: number };

// Per client address and path (Better Auth keys buckets as `<ip>|<path>`).
// Requests without a trusted Cloudflare client address share one bucket per path;
// limiting is never skipped for them.
export const authRateLimits = {
  // Every other auth path (sign-out, get-session, ...).
  default: { window: 60, max: 60 },
  // Password guessing: five attempts per minute per address. Successful sign-ins
  // count too, so several staff behind one office address still fit comfortably.
  signIn: { window: 60, max: 5 },
  // Second factor: five attempts per minute per address. The plugin separately
  // caps five attempts per challenge and locks the account after ten failures.
  twoFactor: { window: 60, max: 5 },
} satisfies Record<string, Rule>;

// Test-only escape hatch so Playwright, which signs in repeatedly from one address
// without a Cloudflare header, is not throttled. Limiting stays enabled and
// database-backed; only the ceilings rise. It is refused unless the configured
// public origin is plain-HTTP loopback, so it cannot be applied to a real deployment.
export const RELAXED_RATE_LIMIT_ENV = "APEX_AUTH_RATE_LIMIT_RELAXED_FOR_TESTS";
const relaxed: Rule = { window: 60, max: 100_000 };

export function isLoopbackHttp(origin: string | undefined): boolean {
  try {
    const url = new URL(origin ?? "");
    return (
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

// Auth cookies (session, dont_remember, two_factor) are Secure with the __Secure-
// prefix on every non-loopback origin. Better Auth would otherwise decide from the
// baseURL string, so a plain-http deployment URL would silently drop Secure. Fail
// closed instead: BETTER_AUTH_URL must be https, or plain http on a loopback host
// (local development, Playwright and the CI Worker smoke), where Secure is off.
export function authCookieSecurity(baseURL: string | undefined): {
  useSecureCookies: boolean;
} {
  if (isLoopbackHttp(baseURL)) return { useSecureCookies: false };
  let protocol: string | undefined;
  try {
    protocol = new URL(baseURL ?? "").protocol;
  } catch {
    protocol = undefined;
  }
  if (protocol !== "https:")
    throw new ConfigurationError(
      "config.better_auth_url_https",
      "BETTER_AUTH_URL must be an https origin (plain http is allowed only for a loopback host)",
    );
  return { useSecureCookies: true };
}

// The Better Auth options that need no database, secret or environment flags, shared
// by getAuth() and the cookie tests. Throws a ConfigurationError for an unsafe baseURL.
export function authOptions(baseURL: string) {
  return {
    baseURL,
    trustedOrigins: [baseURL],
    emailAndPassword: { enabled: true, disableSignUp: true },
    // Rethrow an error that escapes an endpoint, so the auth route can report it
    // (scrubbed) and answer 503; by default Better Auth logs the raw error, which can
    // quote the signed-in email, and returns an empty 500. Errors Better Auth catches
    // itself never reach this: the logger set in auth.ts reports those. Expected
    // failures (wrong password, bad input, rate limit) stay ordinary responses.
    onAPIError: { throw: true },
    plugins: [
      twoFactor({
        issuer: TWO_FACTOR_ISSUER,
        // Staff must complete the second factor on every sign-in: a "trust this
        // device" cookie would let a stolen browser profile skip it. A zero
        // lifetime makes any trust record expire immediately.
        trustDeviceMaxAge: 0,
        twoFactorCookieMaxAge: 300,
        // Per account, across challenges: lock for 15 minutes after ten failed codes.
        accountLockout: {
          enabled: true,
          maxFailedAttempts: 10,
          durationSeconds: 900,
        },
        // TOTP enrollment only turns two-factor on once a code is verified.
        skipVerificationOnEnable: false,
      }),
    ],
    advanced: {
      ...authCookieSecurity(baseURL),
      database: { generateId: () => crypto.randomUUID() },
      // Cloudflare owns this header; do not trust a caller-supplied X-Forwarded-For.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    session: {
      // Sliding idle timeout: a session survives seven days without use and is
      // extended at most once a day while in use. Sessions live in PostgreSQL, so
      // revoking one takes effect on the next request.
      expiresIn: SESSION_EXPIRES_IN,
      updateAge: SESSION_UPDATE_AGE,
      // Sensitive actions (such as disabling two-factor) need a recent sign-in.
      freshAge: SESSION_FRESH_AGE,
      // No signed-cookie session cache: it would keep a revoked session or a
      // changed role valid until the cache expires. authorize() reads the database.
      cookieCache: { enabled: false },
    },
  } satisfies BetterAuthOptions;
}

export function authRateLimitOptions(
  env: Record<string, string | undefined> = process.env,
) {
  let limits: Record<keyof typeof authRateLimits, Rule> = authRateLimits;
  if (env[RELAXED_RATE_LIMIT_ENV] === "1") {
    if (!isLoopbackHttp(env.BETTER_AUTH_URL))
      throw new ConfigurationError(
        "config.rate_limit_relax_flag",
        `${RELAXED_RATE_LIMIT_ENV} is only allowed with a loopback http BETTER_AUTH_URL`,
      );
    limits = { default: relaxed, signIn: relaxed, twoFactor: relaxed };
  }
  return {
    enabled: true,
    // Workers isolates share no memory; only the database limits across requests.
    storage: "database" as const,
    ...limits.default,
    customRules: {
      "/sign-in/email": limits.signIn,
      "/two-factor/*": limits.twoFactor,
    },
  };
}

// APEX_REQUIRE_2FA_FOR_STAFF: unset or "off" keeps today's behavior; "on" makes
// authorize() deny admin and manager sessions whose user has no verified second
// factor. Anything else is a configuration error and fails closed rather than
// silently leaving enforcement off.
export function staffTwoFactorRequired(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env.APEX_REQUIRE_2FA_FOR_STAFF?.trim().toLowerCase();
  if (!value || value === "off") return false;
  if (value === "on") return true;
  throw new ConfigurationError(
    "config.require_2fa_flag",
    "APEX_REQUIRE_2FA_FOR_STAFF must be 'on' or 'off'",
  );
}
