import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
test("private workspace denies unauthenticated reads and never renders fictional records", async ({
  page,
  request,
}) => {
  const response = await request.get("/api/operations");
  expect(response.status()).toBe(401);
  await page.goto("/projects");
  await expect(
    page.getByRole("heading", { name: "Welcome to APEX" }),
  ).toBeVisible();
  await expect(
    page.getByText("Live Oak Residence", { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("DEMONSTRATION MODE")).toHaveCount(0);
});
test("keyboard dialogs, search, sign out and responsive navigation", async ({
  page,
}) => {
  await signIn(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const search = page.getByRole("button", {
    name: "Search ⌘ K — records",
    exact: true,
  });
  await search.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Search projects", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  const width = page.viewportSize()!.width;
  if (width <= 1000) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Mobile navigation", exact: true })
      .getByRole("link", { name: "Tasks", exact: true })
      .click();
    await expect(
      page.getByRole("navigation", { name: "Mobile navigation", exact: true }),
    ).toHaveCount(0);
  } else
    await page
      .getByRole("navigation", { name: "Primary navigation", exact: true })
      .getByRole("link", { name: "Tasks", exact: true })
      .click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(
    page.getByRole("heading", { name: "Tasks", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.goto("/projects");
  await page
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Create project", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", {
      name: "Open account menu for FI Fixture Manager",
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to APEX" }),
  ).toBeVisible();
  expect((await page.request.get("/api/operations")).status()).toBe(401);
});
test("member permissions are reflected in project controls", async ({
  page,
}) => {
  await signIn(page, "member@apex.local");
  await page.goto("/projects");
  await expect(
    page.getByRole("heading", { name: "Projects", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create project", exact: true }),
  ).toHaveCount(0);
});

test("members see a colleague's task without controls to change it", async ({
  page,
  browser,
}) => {
  const options = { headers: { Origin: "http://127.0.0.1:3100" } };
  // A manager creates a task assigned to themselves.
  const manager = await browser.newPage();
  const taskId = await (async () => {
    try {
      await signIn(manager, "manager@apex.local");
      const project = await (
        await manager.request.post("/api/projects", {
          ...options,
          data: { name: `Separation fixture ${Date.now()}` },
        })
      ).json();
      const me = await (await manager.request.get("/api/operations")).json();
      const task = await (
        await manager.request.post("/api/tasks", {
          ...options,
          data: {
            projectId: project.id,
            title: "Manager-owned task",
            ownerId: me.currentUser.id,
          },
        })
      ).json();
      return task.id as string;
    } finally {
      await manager.close();
    }
  })();
  await signIn(page, "member@apex.local");
  await page.goto(`/tasks/${taskId}`);
  await expect(
    page.getByRole("heading", { name: "Manager-owned task" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Only the assigned team member or a project manager can change this task.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Mark complete", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Edit task", exact: true }),
  ).toHaveCount(0);
  // The server refuses it too.
  expect(
    (
      await page.request.patch(`/api/tasks/${taskId}`, {
        ...options,
        data: { status: "complete" },
      })
    ).status(),
  ).toBe(403);
});

test("background refresh failures preserve drafts and authentication rejection clears them", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/projects");
  await page
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await page
    .getByLabel("Project name", { exact: true })
    .fill("Unsaved refresh regression");
  for (const failure of ["json", "html", "network"]) {
    await page.route("**/api/operations", (route) =>
      failure === "network"
        ? route.abort("failed")
        : route.fulfill({
            status: 503,
            contentType: failure === "json" ? "application/json" : "text/html",
            body:
              failure === "json"
                ? JSON.stringify({ error: "Temporary outage" })
                : "Unavailable",
          }),
    );
    const failed =
      failure === "network"
        ? page.waitForEvent("requestfailed", {
            predicate: (request) => request.url().endsWith("/api/operations"),
          })
        : page.waitForResponse(
            (response) =>
              response.url().endsWith("/api/operations") &&
              response.status() === 503,
          );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await failed;
    await expect(page.locator(".workspace-refresh-error")).toContainText(
      "Showing last loaded data",
    );
    await expect(page.getByLabel("Project name", { exact: true })).toHaveValue(
      "Unsaved refresh regression",
    );
    await page.unroute("**/api/operations");
  }
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Retry workspace refresh", exact: true })
    .click();
  await expect(page.locator(".workspace-refresh-error")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await page.route("**/api/operations", (route) =>
    route.fulfill({
      status: 401,
      contentType: "text/plain",
      body: "Session expired",
    }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("heading", { name: "Welcome to APEX", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("successful sign-out clears cached workspace across tabs during an outage", async ({
  page,
}) => {
  await signIn(page);
  const other = await page.context().newPage();
  await other.goto("/today");
  await expect(
    other.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await page
    .context()
    .route("**/api/operations", (route) =>
      route.fulfill({ status: 503, json: { error: "Temporary outage" } }),
    );
  await page
    .getByRole("button", {
      name: "Open account menu for FI Fixture Manager",
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to APEX", exact: true }),
  ).toBeVisible();
  await expect(
    other.getByRole("heading", { name: "Welcome to APEX", exact: true }),
  ).toBeVisible();
  expect((await page.request.get("/api/operations")).status()).toBe(401);
  await other.close();
});

test("operations namespaces keep authentication and workspace not-found recovery", async ({
  page,
}) => {
  const hydrationErrors: string[] = [];
  page.on("pageerror", (error) => hydrationErrors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|server rendered/i.test(message.text())
    )
      hydrationErrors.push(message.text());
  });
  for (const path of [
    "/today",
    "/tasks",
    "/projects",
    "/calendar",
    "/more",
    "/opportunities",
    "/calendar/missing",
    "/projects/missing/deep",
  ]) {
    const response = await page.goto(path);
    if (path.endsWith("/missing") || path.endsWith("/missing/deep")) {
      expect(response?.status()).toBe(404);
      expect(await response!.text()).not.toContain('class="marketing-site"');
    }
    await expect(
      page.getByRole("heading", { name: "Welcome to APEX", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".app-frame")).toBeVisible();
    await expect(page.locator(".marketing-header")).toHaveCount(0);
  }
  await signIn(page);
  for (const path of ["/calendar/missing", "/projects/missing/deep"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    expect(await response!.text()).not.toContain('class="marketing-site"');
    await expect(
      page.getByRole("heading", { name: "Page not found", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Return to Today", exact: true }),
    ).toHaveAttribute("href", "/today");
  }
  await page
    .getByRole("link", { name: "Return to Today", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await page.goto("/pools");
  await expect(
    page.getByRole("link", { name: "Back to APEX", exact: true }),
  ).toHaveAttribute("href", "/");
  await expect(page.locator(".app-frame")).toHaveCount(0);
  expect(hydrationErrors).toEqual([]);
});

test("late sign-out after returning to the public site clears the other tab during an outage", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Staff sign-in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const other = await page.context().newPage();
  await other.goto("/today");
  await expect(
    other.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await page
    .context()
    .route("**/api/operations", (route) =>
      route.fulfill({ status: 503, json: { error: "Temporary outage" } }),
    );
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let signedOut!: () => void;
  const serverSignedOut = new Promise<void>((resolve) => {
    signedOut = resolve;
  });
  await page.route("**/api/auth/sign-out", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    signedOut();
    await released;
    await route.fulfill({ response });
  });
  await page
    .getByRole("button", {
      name: "Open account menu for FI Fixture Manager",
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await serverSignedOut;
  try {
    await page.goBack();
    await expect(page).toHaveURL("http://127.0.0.1:3100/");
    await expect(page.locator(".marketing-header")).toBeVisible();
  } finally {
    release();
  }
  await expect(
    other.getByRole("heading", { name: "Welcome to APEX", exact: true }),
  ).toBeVisible();
  expect((await page.request.get("/api/operations")).status()).toBe(401);
  await other.close();
});
test("studio pages mark More, never Today, and name themselves in the page context", async ({
  page,
}) => {
  await signIn(page);
  for (const [path, name] of [
    ["/proposal-studio", "Proposal Studio"],
    ["/design-studio", "Design Studio"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    const current = page.locator('[aria-current="page"]');
    await expect(current.filter({ hasText: "Today" })).toHaveCount(0);
    await expect(current.first()).toHaveText(/More/);
    const context = page.getByRole("navigation", { name: "Page context" });
    await expect(context.getByRole("link", { name: "More" })).toBeVisible();
    await expect(context.getByText(name, { exact: true })).toBeVisible();
  }
});
