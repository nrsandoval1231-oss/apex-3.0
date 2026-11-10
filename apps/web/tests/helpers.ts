import { expect, type Page } from "@playwright/test";
export async function signIn(page: Page, email = "manager@apex.local") {
  await page.goto("/today");
  // Exercise the real login endpoint, respecting its production rate limiter.
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill("Apex-local-2026!");
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/auth/sign-in/email") &&
          r.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
    if (response.status() !== 429) {
      expect(response.ok()).toBe(true);
      await expect(
        page.getByRole("heading", { name: "Today", exact: true }),
      ).toBeVisible();
      return;
    }
    const retryAfter = Number(response.headers()["retry-after"] || 10);
    await page.waitForTimeout(
      Math.min(Math.max(retryAfter, 1), 15) * 1000 + 100,
    );
  }
  throw new Error("Login remained rate limited after respecting Retry-After");
}
