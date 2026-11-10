import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("unknown public URLs show a branded accessible 404 without workspace requests", async ({
  page,
}) => {
  const workspaceRequests: string[] = [];
  const hydrationErrors: string[] = [];
  page.on("pageerror", (error) => hydrationErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /hydration|server rendered/i.test(message.text()))
      hydrationErrors.push(message.text());
  });
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/"))
      workspaceRequests.push(request.url());
  });
  for (const path of [
    "/pools",
    "/company/unknown-page",
    "/projects-archive",
    "/today-news",
  ]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    expect(await response!.text()).toContain('class="marketing-site"');
    await expect(
      page.getByRole("heading", { name: "Page not found", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".marketing-header")).toBeVisible();
    await expect(page.locator(".marketing-footer")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Welcome to APEX", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Back to APEX", exact: true }),
    ).toHaveAttribute("href", "/");
  }
  expect(workspaceRequests).toEqual([]);
  expect(hydrationErrors).toEqual([]);
  const results = await new AxeBuilder({ page })
    .withTags([
      "wcag2a",
      "wcag2aa",
      "wcag21a",
      "wcag21aa",
      "wcag22a",
      "wcag22aa",
    ])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.screenshot({
    path: `tests/screenshots/marketing/public-404-${test.info().project.name}.jpg`,
    fullPage: true,
    quality: 85,
    scale: "css",
  });
  await page.getByRole("link", { name: "Back to APEX", exact: true }).click();
  await expect(page).toHaveURL("http://127.0.0.1:3100/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Transforming Spaces. Enhancing Everyday Life.",
  );
});
