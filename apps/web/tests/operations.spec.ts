import { test, expect } from "@playwright/test";

test("persisted project, task, calendar and Today stay consistent", async ({
  page,
}, info) => {
  const suffix = `${info.project.name}-${Date.now()}`;
  const today = new Date().toISOString().slice(0, 10);
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill("manager@apex.local");
  await page.getByLabel("Password", { exact: true }).fill("Apex-local-2026!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await page.goto("/projects");
  await page.getByRole("button", { name: "Add customer", exact: true }).click();
  await page
    .getByLabel("Customer name", { exact: true })
    .fill(`Customer ${suffix}`);
  await page
    .getByRole("button", { name: "Save customer", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await page
    .getByLabel("Project name", { exact: true })
    .fill(`Acceptance ${suffix}`);
  await page
    .getByLabel("Customer", { exact: true })
    .selectOption({ label: `Customer ${suffix}` });
  await page.getByLabel("Address", { exact: true }).fill("100 Fixture Lane");
  await page.getByLabel("Location", { exact: true }).fill("Austin, TX");
  await page.getByLabel("Project type", { exact: true }).fill("Pool");
  await page.getByLabel("Division", { exact: true }).fill("Designer Pools");
  await page
    .getByLabel("Project manager", { exact: true })
    .selectOption({ label: "Fixture Manager" });
  await page.getByLabel("Planned start", { exact: true }).fill(today);
  await page.getByLabel("Planned end", { exact: true }).fill(today);
  await page.getByRole("button", { name: "Save project", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Acceptance ${suffix}`, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add task", exact: true }).click();
  await page
    .getByLabel("Task title", { exact: true })
    .fill(`Inspection ${suffix}`);
  await page
    .getByLabel("Owner", { exact: true })
    .selectOption({ label: "Fixture Manager" });
  await page.getByLabel("Due date", { exact: true }).fill(today);
  await page.getByRole("button", { name: "Save task", exact: true }).click();
  await expect(
    page.getByRole("link", { name: `Inspection ${suffix}`, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Add milestone", exact: true })
    .click();
  await page
    .getByLabel("Milestone name", { exact: true })
    .fill(`Readiness ${suffix}`);
  await page.getByLabel("Planned date", { exact: true }).fill(today);
  await page
    .getByRole("button", { name: "Save milestone", exact: true })
    .click();
  await expect(
    page.getByText(`Readiness ${suffix}`, { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("project-after.png"),
    fullPage: true,
  });
  await page.goto(`/calendar?date=${today}`);
  await page
    .getByRole("button", { name: new RegExp(`Inspection ${suffix}`) })
    .last()
    .click();
  await expect(page.getByRole("dialog")).toContainText(`Inspection ${suffix}`);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("calendar-after.png"),
    fullPage: true,
  });
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: `Inspection ${suffix}`, exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("today-after.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: `Inspection ${suffix}`, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Mark complete", exact: true })
    .click();
  await expect(
    page.getByText("complete", { exact: true }).first(),
  ).toBeVisible();
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: `Inspection ${suffix}`, exact: true }),
  ).toHaveCount(0);
  await page.goto(`/calendar?date=${today}`);
  await expect(
    page.getByRole("button", { name: new RegExp(`Inspection ${suffix}`) }),
  ).toHaveCount(0);
  await page.goto("/tasks?status=complete");
  await expect(
    page.getByRole("link", { name: `Inspection ${suffix}`, exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
