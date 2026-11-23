import { defineConfig, devices } from "@playwright/test";
import { webServerTestEnv } from "./tests/test-env";

export default defineConfig({
  testDir: "./tests",
  testIgnore: "**/marketing/**",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  use: {
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  projects: [375, 390, 768, 1440].map((width) => ({
    name: `${width}px`,
    use: { viewport: { width, height: 950 } },
  })),
  webServer: {
    command:
      "corepack pnpm exec next build && corepack pnpm exec next start --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === "1",
    env: webServerTestEnv,
    timeout: 300_000,
  },
});
