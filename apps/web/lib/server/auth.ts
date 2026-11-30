import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, lt } from "drizzle-orm";
import { getDatabase } from "./db";
import { ConfigurationError } from "./config-error";
import { authOptions, authRateLimitOptions } from "./auth-config";
import { isInvalidTextInput, reportServerError } from "./observability";
import * as schema from "../../../../packages/database/src/index";

// What the auth route and the logger below have done for one auth request, so each
// failure is reported exactly once and bad input is told apart from a fault.
export type AuthRequestScope = { reported: boolean; badInput: boolean };
const requestScope = new AsyncLocalStorage<AuthRequestScope>();
export function trackAuthFailures<T>(
  scope: AuthRequestScope,
  work: () => Promise<T>,
): Promise<T> {
  return requestScope.run(scope, work);
}

// Errors Better Auth logs because the caller sent something wrong, not because the
// server failed: a bad OAuth state (StateError, code state_*, except a failure to
// create one) or a callback query that does not parse (ZodError).
function isCallerCaused(error: Error): boolean {
  try {
    const code = (error as { code?: unknown }).code;
    return (
      error.name === "ZodError" ||
      (typeof code === "string" &&
        code.startsWith("state_") &&
        code !== "state_generation_error")
    );
  } catch {
    // Unreadable: treat it as a server fault, so it is reported.
    return false;
  }
}

// The Errors in a logged value: itself, or one level into a plain object.
function errorsIn(value: unknown): Error[] {
  try {
    if (value instanceof Error) return [value];
    if (!value || Object.getPrototypeOf(value) !== Object.prototype) return [];
    return Object.values(value).filter((v): v is Error => v instanceof Error);
  } catch {
    return [];
  }
}

// Operational signal for log calls that carry no Error: a static code chosen from the
// message's opening words. The message itself is never printed.
const NOTICES: [RegExp, string][] = [
  [/^Rate limiting could not determine a client IP/, "client_ip_unknown"],
  [/^Invalid (origin|\w+URL)\b/, "origin_rejected"],
  [/^Blocked cross-site navigation/, "origin_rejected"],
  [
    /^\[better-auth\] Warning: (your BETTER_AUTH_SECRET|the current secret)/,
    "weak_secret",
  ],
  [/^Model "/, "model_not_found"],
];
function notice(level: string, message: unknown) {
  if (level !== "warn" && level !== "error") return;
  const code =
    typeof message === "string"
      ? NOTICES.find(([prefix]) => prefix.test(message))?.[1]
      : undefined;
  if (code || level === "error")
    console.error(
      `auth_notice ${JSON.stringify({ level, code: code ?? "unclassified" })}`,
    );
}

// Better Auth catches many errors itself and writes them, and often the request values
// that caused them (email, session token, rejected URLs), to its logger. This logger
// never prints a message or an argument. Each Error argument (also one inside a plain
// object) goes to the scrubbed reporter (route label, class name and SQLSTATE only),
// once per auth request. Text PostgreSQL cannot store is bad input, and a caller-caused
// error is expected; neither is reported. Outside an auth request (authorize() calling
// api.getSession) nothing is reported, because that caller reports the rethrown error
// itself.
export const authLogger = {
  log(level: string, message: unknown, ...args: unknown[]) {
    const scope = requestScope.getStore();
    const errors = [message, ...args].flatMap(errorsIn);
    if (errors.length === 0) return notice(level, message);
    for (const error of errors) {
      if (isInvalidTextInput(error)) {
        if (scope) scope.badInput = true;
      } else if (scope && !scope.reported && !isCallerCaused(error)) {
        scope.reported = true;
        reportServerError(error, { route: "auth" });
      }
    }
  },
};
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
    logger: authLogger,
    rateLimit: authRateLimitOptions(),
  });
}
