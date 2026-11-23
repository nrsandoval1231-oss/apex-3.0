import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins/two-factor";
import { and, eq, lt } from "drizzle-orm";
import { getDatabase } from "./db";
import { ConfigurationError } from "./config-error";
import {
  SESSION_EXPIRES_IN,
  SESSION_FRESH_AGE,
  SESSION_UPDATE_AGE,
  TWO_FACTOR_ISSUER,
  authRateLimitOptions,
} from "./auth-config";
import * as schema from "../../../../packages/database/src/index";
export async function getAuth() {
  if (
    !process.env.BETTER_AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET.length < 32
  )
    throw new ConfigurationError(
      "config.better_auth_secret",
      "BETTER_AUTH_SECRET must contain at least 32 characters",
    );
  if (!process.env.BETTER_AUTH_URL)
    throw new ConfigurationError(
      "config.better_auth_url",
      "BETTER_AUTH_URL must be configured",
    );
  const db = await getDatabase();
  return betterAuth({
    database: drizzleAdapter(db, { provider: "pg", schema }),
    databaseHooks: {
      user: {
        update: {
          // Enrollment must not leave password-only sessions alive: enforcement looks at
          // the user, so a session created before the second factor existed would keep
          // working. When TOTP enrollment is verified, revoke every session created before
          // this update. The plugin issues the replacement session afterwards (or right
          // after; its createdAt is not earlier than updatedAt), so it is kept.
          after: async (user, context) => {
            if (
              context?.path !== "/two-factor/verify-totp" ||
              user.twoFactorEnabled !== true
            )
              return;
            await db
              .delete(schema.session)
              .where(
                and(
                  eq(schema.session.userId, user.id),
                  lt(schema.session.createdAt, user.updatedAt),
                ),
              );
          },
        },
      },
    },
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    emailAndPassword: { enabled: true, disableSignUp: true },
    plugins: [
      twoFactor({
        issuer: TWO_FACTOR_ISSUER,
        // Staff must complete the second factor on every sign-in: a "trust this
        // device" cookie would let a stolen browser profile skip it. A zero
        // lifetime makes any trust record expire immediately.
        trustDeviceMaxAge: 0,
        twoFactorCookieMaxAge: 300,
        // Per account, across challenges: lock for 15 minutes after ten failed codes.
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 900 },
        // TOTP enrollment only turns two-factor on once a code is verified.
        skipVerificationOnEnable: false,
      }),
    ],
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
      // Cloudflare owns this header; do not trust a caller-supplied X-Forwarded-For.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    rateLimit: authRateLimitOptions(),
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
    trustedOrigins: [process.env.BETTER_AUTH_URL],
  });
}
