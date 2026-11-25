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
