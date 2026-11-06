import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { type Database, user, session, account, verification, rateLimit } from "@apex/database";

export function createAuth(db: Database, secret: string, baseURL: string) {
  if (secret.length < 32 || !baseURL) throw new Error("Set BETTER_AUTH_SECRET (32+ characters) and BETTER_AUTH_URL.");
  const url = new URL(baseURL);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Authentication requires HTTPS outside localhost.");
  return betterAuth({
    database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification, rateLimit } }),
    secret, baseURL, trustedOrigins: [url.origin],
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 14 },
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60, cookieCache: { enabled: false } },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 30, customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    advanced: { useSecureCookies: url.protocol === "https:" },
  });
}
