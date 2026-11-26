import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers";
import { turnstileTest } from "./test-env";
import { serializeJob } from "../../../packages/designer-engine/src/jobFile";
import { geometryEnvelope } from "../lib/designer-editor/api";
import { starterJob } from "../lib/designer-editor/job-edit";

async function createOpportunity(page: Page) {
  const id = randomUUID();
  const name = `Fictional Designer ${id.slice(0, 8)}`;
  const intake = await page.request.post("/api/inquiries", {
    headers: { Origin: "http://127.0.0.1:3100" },
    data: {
      submissionId: id,
      name,
      email: `designer-${id}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool design",
      details: "Fictional Designer editor browser acceptance inquiry.",
      consent: false,
      landingPage: "/contact",
      attribution: {},
      turnstileToken: turnstileTest.token,
    },
  });
  expect(intake.ok()).toBe(true);
  await signIn(page);
  const snapshot = await (await page.request.get("/api/operations")).json();
  const opportunity = snapshot.crm.leads.find(
    (lead: { name: string }) => lead.name === name,
  );
  expect(opportunity).toBeTruthy();
  return { id: opportunity.id as string, name };
}

const poolLength = (page: Page) => page.getByLabel("Pool length");

test("edit the 20 x 10 x 4 ft fixture, save, reload, and hand off to estimating", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const opportunity = await createOpportunity(page);

  // Start from the opportunity's design page.
  await page.goto("/design-studio");
  await page.getByLabel("Existing opportunity").selectOption(opportunity.id);
  await page
    .getByRole("link", { name: "Model this pool in the Designer" })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/design-studio/editor\\?opportunityId=${opportunity.id}`),
  );
  await expect(page.getByTestId("template-notice")).toContainText(
    "Starting template",
  );
  await expect(page.getByTestId("template-notice")).toContainText(
    "placeholder plumbing runs",
  );

  // The page is stacked at phone width (drawing, inputs, quantities) and
  // side by side on a wide screen.
  const width = page.viewportSize()!.width;
  const plan = await page.getByTestId("plan-drawing").boundingBox();
  const lengthBox = await poolLength(page).boundingBox();
  const heading = await page
    .getByRole("heading", { name: "Quantities" })
    .boundingBox();
  expect(plan && lengthBox && heading).toBeTruthy();
  if (width < 1100) {
    expect(plan!.y).toBeLessThan(lengthBox!.y);
    expect(lengthBox!.y).toBeLessThan(heading!.y);
  } else {
    expect(plan!.x).toBeLessThan(lengthBox!.x);
  }
  // No sideways scroll at any width.
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);

  // The starting template calculates and has nothing blocking.
  await expect(page.getByTestId("quantity-table")).toBeVisible();
  await expect(page.getByTestId("quantities-blocked")).toHaveCount(0);

  // Dragging a pool wall changes the length (pointer), then arrow buttons undo it.
  const before = Number(await poolLength(page).inputValue());
  const grab = page.locator('[data-resize-wall="deep"]').first();
  const box = await grab.boundingBox();
  expect(box).toBeTruthy();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 25, y, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await poolLength(page).inputValue()))
    .toBeGreaterThan(before);
  // Keyboard-operable equivalent: shorten by 6 in with a button.
  const dragged = Number(await poolLength(page).inputValue());
  await page.getByRole("button", { name: "Shorter 6 in" }).click();
  await expect
    .poll(async () => Number(await poolLength(page).inputValue()))
    .toBe(dragged - 0.5);

  // Move an object without dragging: the plan changes.
  const planHtml = await page.getByTestId("plan-drawing").innerHTML();
  await page.getByLabel("Object to move").selectOption({ label: "Steps S1" });
  await page.getByRole("button", { name: "Move down 6 in" }).click();
  await expect
    .poll(async () => page.getByTestId("plan-drawing").innerHTML())
    .not.toBe(planHtml);

  // Build the 20 x 10 x 4 ft fixture: no spa, steps or bench, 4 ft flat.
  await page.getByLabel("Spa", { exact: true }).selectOption("none");
  await page.getByRole("button", { name: "Remove steps S1" }).click();
  await page.getByRole("button", { name: "Remove B1" }).click();
  await poolLength(page).fill("20");
  await page.getByLabel("Pool width").fill("10");
  for (const n of [1, 2, 3, 4])
    await page.getByLabel(`Station ${n} depth`).fill("4");

  // Hand values: 20 x 10 x 4 = 800 cf; floor 200 + sides 2 x 80 + ends 2 x 40 = 440 sf.
  await expect(page.getByTestId("summary-water-cf")).toContainText("800 cf");
  await expect(page.getByTestId("summary-wetted-sf")).toContainText("440 sf");
  await expect(page.getByTestId("summary-plan-sf")).toContainText("200 sf");

  // Blocked, in plain words, with no way to hand it to estimating.
  const blocked = page.getByTestId("quantities-blocked");
  await expect(blocked).toContainText("means of entry and exit");
  await expect(blocked).toContainText("Engineering review required");
  await expect(page.getByTestId("quantity-table")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Create estimate" }),
  ).toBeDisabled();

  // Clear an input: the quantities disappear and saving is refused.
  await poolLength(page).fill("");
  await expect(page.getByTestId("quantities-hidden")).toContainText(
    "Pool length",
  );
  await expect(page.getByTestId("summary-water-cf")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save revision" }),
  ).toBeDisabled();

  // Start again from the template, change one thing, save.
  await page.reload();
  await expect(poolLength(page)).toHaveValue("30");
  await poolLength(page).fill("32");
  await expect(page.getByTestId("quantity-table")).toBeVisible();
  await expect(page.getByTestId("quantities-blocked")).toHaveCount(0);
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(page).toHaveURL(/\/design-studio\/[0-9a-f-]{36}\/editor$/);
  const designId = page.url().split("/").at(-2)!;

  // Reload shows the exact saved geometry and the revision history.
  await page.reload();
  await expect(poolLength(page)).toHaveValue("32");
  await expect(page.getByLabel("Pool width")).toHaveValue("15");
  await expect(page.getByText("Revision 1", { exact: true })).toBeVisible();
  await expect(page.getByTestId("template-notice")).toHaveCount(0);

  // A second save appends revision 2; the first is unchanged.
  await poolLength(page).fill("33");
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(page.getByTestId("save-message")).toContainText(
    "Saved as revision 2",
  );
  await expect(page.getByText("Revision 2", { exact: true })).toBeVisible();

  // A stale save is reported truthfully: someone else saved in between.
  const listed = await (await page.request.get("/api/designs")).json();
  const current = listed.find(
    (r: { designId: string; revision: number }) =>
      r.designId === designId && r.revision === 2,
  );
  const other = await page.request.patch(`/api/designs?id=${designId}`, {
    headers: { Origin: "http://127.0.0.1:3100" },
    data: {
      version: current.version,
      title: "Saved elsewhere",
      description: "Another manager saved a revision.",
      sourceReference: "Second browser",
      geometryEnvelope: geometryEnvelope(serializeJob(starterJob("Elsewhere"))),
    },
  });
  expect(other.ok()).toBe(true);
  await poolLength(page).fill("34");
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(page.getByTestId("save-message")).toContainText(
    "Someone else saved",
  );

  // Hand off: reload at the newest revision (the one saved elsewhere), create the
  // estimate source and go to estimating.
  await page.reload();
  await expect(page.getByText("Revision 3", { exact: true })).toBeVisible();
  const create = page.getByRole("button", { name: "Create estimate" });
  await expect(create).toBeEnabled();
  await create.click();
  await page.waitForURL(/\/estimates\/new\?/, { waitUntil: "commit" });
  const target = new URL(page.url());
  expect(target.pathname).toBe("/estimates/new");
  expect(target.searchParams.get("opportunityId")).toBe(opportunity.id);
  const estimateId = target.searchParams.get("designerEstimateId");
  expect(estimateId).toMatch(/^[0-9a-f-]{36}$/);
  const estimates = await (
    await page.request.get(
      `/api/designer-estimates?opportunityId=${opportunity.id}`,
    )
  ).json();
  expect(
    estimates.find((e: { id: string }) => e.id === estimateId),
  ).toMatchObject({ status: "unapproved", designRevision: 3 });
});
