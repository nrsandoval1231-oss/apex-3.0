import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";

test("a milestone completes only after its evidence is recorded, and the evidence is retained", async ({
  page,
}, info) => {
  const suffix = `${info.project.name}-${Date.now()}`;
  await signIn(page);
  const options = { headers: { Origin: "http://127.0.0.1:3100" } };
  const project = await (
    await page.request.post("/api/projects", {
      ...options,
      data: { name: `Construction ${suffix}`, status: "active" },
    })
  ).json();
  await page.goto(`/projects/${project.id}`);

  // The phase list comes from a versioned template that is flagged as unapproved.
  await page
    .getByRole("button", { name: "Apply construction template", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /1\. Layout and excavation/ }),
  ).toBeVisible();
  await expect(
    page
      .locator("p.operation-hint")
      .filter({ hasText: /placeholder awaiting owner approval/ }),
  ).toBeVisible();

  const milestone = page.locator("article.construction-milestone", {
    has: page.getByText("Excavation complete", { exact: true }),
  });
  await milestone.locator("summary").click();
  await expect(
    milestone.getByRole("button", { name: "Complete milestone", exact: true }),
  ).toBeDisabled();
  await expect(milestone.getByText(/Required before completion/)).toContainText(
    "Excavation inspection passed",
  );
  await page.screenshot({
    path: info.outputPath("construction-before.png"),
    fullPage: true,
    animations: "disabled",
  });

  for (const [gate, note] of [
    ["Layout confirmed with customer", "Customer approved the staked layout"],
    ["Excavation inspection passed", "City inspector passed the excavation"],
  ]) {
    await milestone
      .locator(".gate-list > li", { hasText: gate })
      .getByRole("button", { name: "Record evidence", exact: true })
      .click();
    await page
      .getByLabel("What was observed or decided", { exact: true })
      .fill(note);
    await page
      .getByLabel("Reference (optional)", { exact: false })
      .fill("Field note 14");
    await page
      .getByRole("button", { name: "Save evidence", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      milestone.locator(".gate-list > li", { hasText: gate }),
    ).toContainText("Met");
  }

  await milestone
    .getByRole("button", { name: "Complete milestone", exact: true })
    .click();
  await milestone
    .getByRole("button", { name: "Confirm completion", exact: true })
    .click();
  await expect(milestone.getByText("complete", { exact: true })).toBeVisible();
  await expect(milestone.getByText(/Evidence is retained/)).toBeVisible();
  await expect(
    milestone.getByRole("button", { name: "Reopen milestone", exact: true }),
  ).toBeVisible();
  // Evidence history stays visible and recorded evidence offers no edit action.
  await expect(
    milestone.getByText("Customer approved the staked layout", { exact: true }),
  ).toBeVisible();
  await expect(
    milestone.getByRole("button", { name: /Record|Add supporting/ }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("construction-after.png"),
    fullPage: true,
    animations: "disabled",
  });

  // The server agrees: completed with an actor, and billing is not implied.
  const view = await (
    await page.request.get(`/api/projects/${project.id}/construction`)
  ).json();
  const record = view.milestones.find(
    (m: { name: string }) => m.name === "Excavation complete",
  );
  expect(record).toMatchObject({ status: "complete", version: 2 });
  expect(record.completedBy).toBeTruthy();
  expect(view.evidence).toHaveLength(2);
  // The shared snapshot (Today and Calendar) no longer treats it as open work.
  const snapshot = await (await page.request.get("/api/operations")).json();
  expect(
    snapshot.milestones.find((m: { id: string }) => m.id === record.id).status,
  ).toBe("complete");
});
