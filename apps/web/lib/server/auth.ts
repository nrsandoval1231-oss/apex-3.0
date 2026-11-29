import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, lt } from "drizzle-orm";
import { getDatabase } from "./db";
import { ConfigurationError } from "./config-error";
import { authOptions, authRateLimitOptions } from "./auth-config";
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
  // Refuses a non-https, non-loopback BETTER_AUTH_URL (config.better_auth_url_https)
  // and turns Secure, __Secure- prefixed cookies on for every non-loopback origin.
  const options = authOptions(process.env.BETTER_AUTH_URL);
  const db = await getDatabase();
  return betterAuth({
    ...options,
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
    rateLimit: authRateLimitOptions(),
  });
}
