import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["lib/**/*.test.ts"],
    environment: "node",
    // The integration files share one database and deliberately TRUNCATE ... CASCADE evidence tables
    // to prove their guards. Those statements take ACCESS EXCLUSIVE locks across the commercial
    // tables too, so files must not run concurrently or they deadlock each other intermittently.
    fileParallelism: false,
    // Database integration tests fail without DATABASE_URL unless
    // APEX_SKIP_DB_TESTS=1 opts out explicitly (and says so).
    globalSetup: ["tests/vitest-global-setup.ts"],
    setupFiles: ["tests/vitest-database-guard.ts"],
  },
});
