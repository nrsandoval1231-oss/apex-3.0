import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const origin = process.env.PERFORMANCE_ORIGIN || "http://127.0.0.1:3100";
const output = resolve("test-results/performance");
mkdirSync(output, { recursive: true });
const reports = [];
for (const [name, path] of [
  ["parent", "/"],
  ["pools", "/designer-pools"],
  ["coatings", "/concrete-coating"],
  ["renovation", "/design-renovation"],
]) {
  for (const mode of ["mobile", "desktop"]) {
    const file = resolve(output, `${name}-${mode}.json`);
    const args = [
      "pnpm",
      "exec",
      "lighthouse",
      new URL(path, origin).href,
      "--chrome-flags=--headless --no-sandbox",
      "--only-categories=performance,accessibility,best-practices,seo",
      "--output=json",
      "--output-path=" + file,
      "--quiet",
    ];
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
      args.push(
        "--chrome-path=" + process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      );
    if (mode === "desktop") args.push("--preset=desktop");
    const run = spawnSync("corepack", args, { stdio: "inherit" });
    if (run.status !== 0) process.exit(run.status || 1);
    const report = JSON.parse(readFileSync(file, "utf8"));
    if (report.runtimeError)
      throw new Error(JSON.stringify(report.runtimeError));
    const result = {
      page: path,
      mode,
      lighthouseVersion: report.lighthouseVersion,
      scores: Object.fromEntries(
        Object.entries(report.categories).map(([key, value]) => [
          key,
          Math.round(value.score * 100),
        ]),
      ),
      metrics: Object.fromEntries(
        [
          "first-contentful-paint",
          "largest-contentful-paint",
          "speed-index",
          "total-blocking-time",
          "cumulative-layout-shift",
        ].map((key) => [
          key,
          {
            value: report.audits[key].numericValue,
            display: report.audits[key].displayValue,
          },
        ]),
      ),
      consoleErrors: report.audits["errors-in-console"].details.items,
    };
    reports.push(result);
    console.log(name, mode, JSON.stringify(result.scores));
  }
}
mkdirSync("tests/verification", { recursive: true });
writeFileSync(
  "tests/verification/lighthouse.json",
  JSON.stringify(
    {
      testedAt: new Date().toISOString(),
      environment:
        "Local optimized Next.js production build; Lighthouse simulated mobile throttling and desktop preset. Lab measurements, not field Core Web Vitals.",
      reports,
    },
    null,
    2,
  ) + "\n",
);
