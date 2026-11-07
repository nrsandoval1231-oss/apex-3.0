import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDatabase } from "./db";
import * as schema from "../../../../packages/database/src/schema";
export async function getAuth() {
  if (
    !process.env.BETTER_AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET.length < 32
  )
    throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters");
  if (!process.env.BETTER_AUTH_URL)
    throw new Error("BETTER_AUTH_URL must be configured");
  return betterAuth({
    database: drizzleAdapter(await getDatabase(), { provider: "pg", schema }),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    emailAndPassword: { enabled: true, disableSignUp: true },
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
      // Cloudflare owns this header; do not trust a caller-supplied X-Forwarded-For.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    session: { expiresIn: 60 * 60 * 24 * 7 },
    trustedOrigins: [process.env.BETTER_AUTH_URL],
  });
}
