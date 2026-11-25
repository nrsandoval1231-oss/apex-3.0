import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { localDateKey } from "../lib/local-date";

test("persisted project, task, calendar and Today stay consistent", async ({
  page,
}, info) => {
  const suffix = `${info.project.name}-${Date.now()}`;
  // The browser shares this process's time zone; use its local calendar day.
  const today = localDateKey();
  await signIn(page);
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
  await page.getByRole("button", { name: "Edit project", exact: true }).click();
  await page
    .getByLabel("Description", { exact: true })
    .fill("Acceptance project detail edit");
  await page.getByRole("button", { name: "Save project", exact: true }).click();
  await expect(
    page.getByText("Acceptance project detail edit", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add task", exact: true }).click();
  await page
    .getByLabel("Task title", { exact: true })
    .fill(`Inspection ${suffix}`);
  await page.getByRole("button", { name: "Save task", exact: true }).click();
  await expect(
    page.getByRole("link", { name: `Inspection ${suffix}`, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: `Inspection ${suffix}`, exact: true })
    .click();
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  await page
    .getByLabel("Owner", { exact: true })
    .selectOption({ label: "Fixture Manager" });
  await page.getByLabel("Due date", { exact: true }).fill(today);
  await page.getByRole("button", { name: "Save task", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("link", { name: `← Acceptance ${suffix}`, exact: true })
    .click();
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
    animations: "disabled",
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
    animations: "disabled",
  });
  await page.goto("/today");
  await expect(
    page.getByRole("link", { name: `Inspection ${suffix}`, exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("today-after.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("link", { name: `Inspection ${suffix}`, exact: true })
    .click();
  const synchronizedTab = await page.context().newPage();
  await synchronizedTab.goto("/today");
  await expect(
    synchronizedTab.getByRole("link", {
      name: `Inspection ${suffix}`,
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Mark complete", exact: true })
    .click();
  await expect(
    page.getByText("complete", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    synchronizedTab.getByRole("link", {
      name: `Inspection ${suffix}`,
      exact: true,
    }),
  ).toHaveCount(0);
  await synchronizedTab.close();
  await page.goto("/today");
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

test("stale editor preserves a completion saved elsewhere", async ({
  page,
}) => {
  await signIn(page);
  const options = { headers: { Origin: "http://127.0.0.1:3100" } };
  const project = await (
    await page.request.post("/api/projects", {
      ...options,
      data: { name: "Concurrent edit fixture" },
    })
  ).json();
  const task = await (
    await page.request.post("/api/tasks", {
      ...options,
      data: { projectId: project.id, title: "Concurrent task" },
    })
  ).json();
  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  expect(
    (
      await page.request.patch(`/api/tasks/${task.id}`, {
        ...options,
        data: { status: "complete" },
      })
    ).ok(),
  ).toBe(true);
  await page
    .getByLabel("Description", { exact: true })
    .fill("Updated without reopening");
  await page.getByRole("button", { name: "Save task", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Reopen task", exact: true }),
  ).toBeVisible();
});

test("global task editor follows the selected project milestones", async ({
  page,
}) => {
  await signIn(page);
  const options = { headers: { Origin: "http://127.0.0.1:3100" } };
  const project = await (
    await page.request.post("/api/projects", {
      ...options,
      data: { name: `Milestone selection ${Date.now()}` },
    })
  ).json();
  const second = await (
    await page.request.post("/api/projects", {
      ...options,
      data: { name: "Other milestone project" },
    })
  ).json();
  const milestone = await (
    await page.request.post("/api/milestones", {
      ...options,
      data: { projectId: project.id, name: "Selectable milestone" },
    })
  ).json();
  await page.goto("/tasks");
  await page.getByRole("button", { name: "Add task", exact: true }).click();
  await page.getByLabel("Project", { exact: true }).selectOption(project.id);
  await page
    .getByLabel("Task title", { exact: true })
    .fill("Milestone linked task");
  await page
    .getByLabel("Milestone", { exact: true })
    .selectOption(milestone.id);
  await page.getByLabel("Project", { exact: true }).selectOption(second.id);
  await expect(page.getByLabel("Milestone", { exact: true })).toHaveValue("");
  await page.getByLabel("Project", { exact: true }).selectOption(project.id);
  await page
    .getByLabel("Milestone", { exact: true })
    .selectOption(milestone.id);
  await page.getByRole("button", { name: "Save task", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const snapshot = await (await page.request.get("/api/operations")).json();
  expect(
    snapshot.tasks.some(
      (t: { title: string; milestoneId: string }) =>
        t.title === "Milestone linked task" && t.milestoneId === milestone.id,
    ),
  ).toBe(true);
});
