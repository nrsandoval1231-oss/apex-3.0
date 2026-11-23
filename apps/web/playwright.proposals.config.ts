import { defineConfig, devices } from "@playwright/test";
import { webServerTestEnv } from "./tests/test-env";
export default defineConfig({
  testDir: "./tests",
  testMatch: "proposal-studio.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3110",
    trace: "retain-on-failure",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : undefined,
  },
  projects: [375, 390, 768, 1440].map((width) => ({ name: `${width}px`, use: { viewport: { width, height: 950 } } })),
  webServer: {
    command: "corepack pnpm exec next build && corepack pnpm exec next start --hostname 127.0.0.1 --port 3110",
    url: "http://127.0.0.1:3110",
    reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === "1",
    env: webServerTestEnv,
    timeout: 300_000,
  },
});
