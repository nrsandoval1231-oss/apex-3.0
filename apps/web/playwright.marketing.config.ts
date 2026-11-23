import { defineConfig, devices } from "@playwright/test";
import { webServerTestEnv } from "./tests/test-env";
export default defineConfig({
  testDir: "./tests/marketing",
  fullyParallel: false,
  workers: 1,
  reporter: [
    ["list"],
    ["json", { outputFile: "test-results/marketing-results.json" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:3100",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
    trace: "retain-on-failure",
  },
  outputDir: "test-results/marketing",
  projects: [
    ...[375, 390, 768, 1440].map((width) => ({
      name: `${width}px`,
      use: { ...devices["Desktop Chrome"], viewport: { width, height: 950 } },
    })),
    {
      name: "Firefox-desktop",
      use: {
        browserName: "firefox",
        viewport: { width: 1440, height: 950 },
        launchOptions: {},
      },
    },
    ...(process.env.PLAYWRIGHT_WEBKIT === "1"
      ? [
          {
            name: "WebKit-mobile",
            use: {
              ...devices["iPhone 13"],
              browserName: "webkit" as const,
              viewport: { width: 390, height: 950 },
              launchOptions: {},
            },
          },
        ]
      : []),
  ],
  webServer: {
    command:
      "corepack pnpm exec next build && corepack pnpm exec next start --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === "1",
    env: webServerTestEnv,
    timeout: 300000,
  },
});
