// Vitest global setup: announce an explicit database-test opt-out once per run.
import { databaseTestsOptedOut } from "./vitest-database-policy";

export default function setup() {
  if (databaseTestsOptedOut() && !process.env.DATABASE_URL) {
    const banner = [
      "################################################################",
      "# APEX_SKIP_DB_TESTS=1: DATABASE INTEGRATION TESTS ARE SKIPPED",
      "# (lib/server/*.integration.test.ts). This is NOT a full pass.",
      "################################################################",
    ].join("\n");
    console.warn(banner);
    return () => console.warn(banner);
  }
}
