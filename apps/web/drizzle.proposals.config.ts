import { defineConfig } from "drizzle-kit";

// An independent migration ledger avoids competing with the active Design Studio stream.
export default defineConfig({
  schema: [
    "../../packages/database/src/schema-proposals.ts",
    "../../packages/database/src/schema-contracts.ts",
  ],
  out: "../../packages/database/proposal-migrations",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
