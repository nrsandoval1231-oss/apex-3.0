import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { mkdirSync } from "node:fs";

test("marketing studio persists campaign creative through review and schedule", async ({ page }, info) => {
  const suffix = `Studio ${info.project.name} ${Date.now()}`;
  await signIn(page);
  await page.goto("/marketing-studio");
  await expect(page.getByRole("heading", { name: "Marketing Studio" })).toBeVisible();
  await page.getByRole("button", { name: /New campaign/ }).first().click();
  await page.getByLabel("Campaign name").fill(`${suffix} campaign`);
  await page.getByLabel("Objective").fill("Showcase thoughtful backyard design.");
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page.getByRole("status")).toContainText("Saved");

  await page.getByRole("button", { name: /Create content/ }).click();
  await page.getByLabel("Content title").fill(`${suffix} content`);
  await page.getByLabel("Campaign").selectOption({ label: `${suffix} campaign` });
  await page.getByLabel("Headline").fill("A calm place to come home to");
  await page.getByLabel("Caption").fill("Designed for slow mornings and long evenings.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("heading", { name: `${suffix} content` })).toBeVisible();
  const contentRow = page.locator(".studio-record").filter({ hasText: `${suffix} content` });
  await contentRow.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Headline").fill("A considered place to come home to");
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(contentRow.getByText("A considered place to come home to", { exact: true })).toBeVisible();

  await contentRow.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(contentRow.getByText("in review", { exact: true })).toBeVisible();
  await contentRow.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(contentRow.getByText("approved", { exact: true })).toBeVisible();
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    await dialog.accept(dialog.message().startsWith("Channel:") ? "instagram" : new Date(Date.now() + 86400000).toISOString());
  });
  await contentRow.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(contentRow.getByText("scheduled", { exact: true })).toBeVisible();
  expect(prompts).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (info.project.name === "1440px" || info.project.name === "390px") {
    mkdirSync("tests/screenshots/studio", { recursive: true });
    await page.screenshot({ path: `tests/screenshots/studio/marketing-studio-${info.project.name}.png`, fullPage: true, animations: "disabled" });
  }
});
