import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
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
