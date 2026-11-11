import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";

test("an unavailable marketing feed never becomes an all-clear and can be retried", async ({ page }) => {
  await signIn(page);
  let unavailable = true;
  await page.route("**/api/marketing", async (route) => {
    if (route.request().method() === "GET" && unavailable)
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Marketing feed unavailable" }) });
    else await route.continue();
  });
  await page.goto("/marketing-studio");
  await expect(page.locator(".studio-alert")).toContainText("Marketing feed unavailable");
  await expect(page.getByText("Review queue unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText("Schedule unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText("Nothing waiting for review", { exact: true })).toHaveCount(0);
  for (const stat of await page.locator(".studio-stat strong").all()) await expect(stat).toHaveText("—");
  await page.getByRole("tab", { name: "Reporting", exact: true }).click();
  for (const stat of await page.locator(".studio-stat strong").all()) await expect(stat).toHaveText("—");
  unavailable = false;
  await page.locator(".studio-alert").getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".studio-alert")).toHaveCount(0);
  await expect(page.getByText("Review queue unavailable", { exact: true })).toHaveCount(0);
});

test("a lost create response retries the same command without duplicating persisted content", async ({ page }) => {
  test.setTimeout(90_000);
  const title = `Fictional retry concept ${randomUUID()}`;
  await signIn(page);
  await page.goto("/marketing-studio");
  await page.getByRole("button", { name: /Create content/ }).click();
  await page.getByLabel("Content title").fill(title);
  await page.getByLabel("Headline").fill("Space for memories");
  await page.getByLabel("Caption").fill("An original APEX architectural concept.");
  const keys: string[] = [];
  await page.route("**/api/marketing", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.postDataJSON().action === "createContent") {
      keys.push(request.headers()["idempotency-key"]);
      if (keys.length === 1) {
        // Let the actual API commit to actual PostgreSQL, then lose only its response.
        const committed = await route.fetch();
        expect(committed.status()).toBe(200);
        await route.abort("failed");
        return;
      }
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.locator(".studio-alert")).toBeVisible();
  await expect(page.getByLabel("Content title")).toHaveValue(title);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  const persisted = await (await page.request.get("/api/marketing")).json();
  expect(persisted.contents.filter((item: { title: string }) => item.title === title)).toHaveLength(1);
});

test("long draft copy preserves the editor and shows a recoverable artwork validation error", async ({ page }) => {
  await signIn(page);
  await page.goto("/marketing-studio");
  await page.getByRole("button", { name: /Create content/ }).click();
  const headline = "H".repeat(300), caption = "C".repeat(5000);
  await page.getByLabel("Content title").fill("T".repeat(200));
  await page.getByLabel("Headline").fill(headline);
  await page.getByLabel("Caption").fill(caption);
  await expect(page.getByText("Artwork preview unavailable", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Headline")).toHaveValue(headline);
  await expect(page.getByLabel("Caption")).toHaveValue(caption);
  await page.getByLabel("Headline").fill("A considered direction");
  await page.getByLabel("Caption").fill("An architectural concept for discussion.");
  await expect(page.getByText("Artwork preview unavailable", { exact: true })).toHaveCount(0);
  await expect(page.getByAltText("Concept illustration", { exact: true })).toBeVisible();
});
