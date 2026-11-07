import { test, expect } from "@playwright/test";
async function signIn(
  page: import("@playwright/test").Page,
  email = "manager@apex.local",
) {
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Apex-local-2026!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
}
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
    name: "Search records",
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
    .getByRole("button", { name: "Open account menu", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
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
