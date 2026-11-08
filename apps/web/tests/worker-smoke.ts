import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import type { Snapshot } from "../lib/operations";

async function main() {
  const origin = process.env.APEX_WORKER_ORIGIN ?? "http://127.0.0.1:3102";
  const target = new URL(origin);
  assert(
    process.env.APEX_ALLOW_DEV_FIXTURES === "1",
    "Explicitly opt into disposable local fixtures",
  );
  assert(
    ["127.0.0.1", "localhost"].includes(target.hostname),
    "Worker smoke is local only",
  );
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    async function call<T = { id: string }>(
      path: string,
      method = "GET",
      data?: unknown,
    ): Promise<T> {
      const response = await page.request.fetch(origin + path, {
        method,
        // Simulate the edge-owned IP header in the local Worker fixture only.
        headers: { Origin: origin, "CF-Connecting-IP": "127.0.0.1" },
        ...(data ? { data } : {}),
      });
      const result: unknown = await response.json();
      assert(
        response.ok(),
        `${method} ${path}: ${response.status()} ${JSON.stringify(result)}`,
      );
      return result as T;
    }
    assert.equal(
      (await page.request.get(origin + "/api/operations")).status(),
      401,
    );
    await call("/api/auth/sign-in/email", "POST", {
      email: "outsider@apex.local",
      password: "Apex-local-2026!",
    });
    const start = await call<Snapshot>("/api/operations");
    assert.equal(start.currentUser.email, "outsider@apex.local");
    assert(
      start.projects.every(
        (project) => !project.name.startsWith("Acceptance "),
      ),
    );
    const name = "Development residence · pool build";
    for (const old of start.projects.filter(
      (project) => project.name === name,
    )) {
      await call(`/api/projects/${old.id}`, "PATCH", { status: "complete" });
    }
    const today = new Date().toISOString().slice(0, 10);
    const shift = (days: number) => {
      const date = new Date(`${today}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const project = await call("/api/projects", "POST", {
      name,
      customerId: start.customers[0].id,
      address: "100 Fixture Lane",
      location: "Austin, TX",
      projectType: "Pool and spa",
      division: "Designer Pools",
      managerId: start.currentUser.id,
      status: "active",
      plannedStart: shift(-10),
      plannedEnd: shift(30),
      actualStart: shift(-9),
      description:
        "Local acceptance fixture. Project, tasks, milestones, and activity are persisted in PostgreSQL.",
    });
    await call("/api/tasks", "POST", {
      projectId: project.id,
      title: "Confirm utility locate",
      ownerId: start.currentUser.id,
      priority: "urgent",
      dueDate: shift(-1),
    });
    const task = await call("/api/tasks", "POST", {
      projectId: project.id,
      title: "Confirm inspection window",
      ownerId: start.currentUser.id,
      dueDate: today,
      priority: "normal",
    });
    await call("/api/tasks", "POST", {
      projectId: project.id,
      title: "Review finish selections",
      dueDate: shift(3),
      priority: "high",
    });
    await call("/api/milestones", "POST", {
      projectId: project.id,
      name: "Pre-gunite readiness review",
      plannedDate: shift(3),
      ownerId: start.currentUser.id,
    });
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      for (const [view, path, title] of [
        ["today", "/today", "Today"],
        ["project", `/projects/${project.id}`, name],
        ["calendar", `/calendar?date=${today}`, "Calendar"],
      ]) {
        await page.goto(origin + path, { waitUntil: "networkidle" });
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
        await expect(page.locator(".dialog-overlay")).toHaveCount(0);
        await page.screenshot({
          path: `tests/screenshots/phase-2/after-${view}-${width}.png`,
          fullPage: view === "project",
          animations: "disabled",
        });
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      }
    }
    await page.goto(`${origin}/tasks/${task.id}`);
    await page
      .getByRole("button", { name: "Mark complete", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Reopen task", exact: true }),
    ).toBeVisible();
    const end = await call<Snapshot>("/api/operations");
    assert.equal(
      end.tasks.find((record) => record.id === task.id)?.status,
      "complete",
    );
    assert(end.tasks.find((record) => record.id === task.id)?.completedAt);
    assert(end.activity.some((event) => event.eventType === "tasks.updated"));
    await page.goto(origin + "/today");
    await expect(
      page.getByRole("link", {
        name: "Confirm inspection window",
        exact: true,
      }),
    ).toHaveCount(0);
    await page.goto(`${origin}/calendar?date=${today}`);
    await expect(
      page.getByRole("button", { name: /Confirm inspection window/ }),
    ).toHaveCount(0);
    assert.deepEqual(pageErrors, []);
    console.log(
      "Local Worker smoke PASS: signed sessions; tenant isolation; persisted project/tasks/milestone/activity; completion synchronized with Today/Calendar; no overflow at 390/768/1440; no page errors; nine screenshots. No deployment performed.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
