import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One PostgreSQL database per worker (tests/vitest-global-setup.ts creates
    // exactly maxWorkers of them, indexed by VITEST_POOL_ID), so both are
    // explicit rather than derived.
    pool: "forks",
    maxWorkers: Math.max(1, Math.min(4, availableParallelism())),
    include: [
      "lib/**/*.test.ts",
      "components/**/*.test.ts",
      "scripts/**/*.test.mjs",
    ],
    environment: "node",
    // Database integration tests fail without DATABASE_URL unless
    // APEX_SKIP_DB_TESTS=1 opts out explicitly (and says so).
    globalSetup: ["tests/vitest-global-setup.ts"],
    setupFiles: ["tests/vitest-database-guard.ts"],
  },
});
