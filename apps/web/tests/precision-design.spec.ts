import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";

test("dimension change recalculates, appends a snapshot, and reloads exact geometry", async ({
  page,
}) => {
  const id = randomUUID();
  const intake = await page.request.post("/api/inquiries", {
    headers: { Origin: "http://127.0.0.1:3100" },
    data: {
      submissionId: id,
      name: `Precision fixture ${id}`,
      email: `${id}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool design",
      details: "Fictional precision acceptance fixture",
      consent: false,
      landingPage: "/contact",
      attribution: {},
    },
  });
  expect(intake.ok()).toBe(true);
  await signIn(page);
  const snapshot = await (await page.request.get("/api/operations")).json();
  const opportunity = snapshot.crm.leads.find(
    (lead: { name: string }) => lead.name === `Precision fixture ${id}`,
  );
  await page.goto("/design-studio");
  await page.getByRole("button", { name: "Add precision plan" }).click();
  await page.getByLabel("Pool length").fill("");
  await expect(page.getByTestId("quantity-water-volume")).toHaveCount(0);
  await page.getByLabel("Pool length").fill("0");
  await page.getByLabel("Pool length").fill("20");
  await page.getByLabel("Pool width").fill("10");
  await page.getByLabel("Start depth").fill("4");
  await page.getByLabel("End depth").fill("4");
  await expect(page.getByTestId("quantity-water-volume")).toContainText("800");
  await expect(page.getByTestId("quantity-interior-area")).toContainText("440");
  await page.getByLabel("Existing opportunity").selectOption(opportunity.id);
  await page.getByLabel("Design title").fill(`Precision ${id}`);
  await page.getByLabel("Description").fill("Fictional measured rectangle");
  await page
    .getByLabel("Source reference")
    .fill("Independent 20 × 10 × 4 reference fixture");
  let releaseSave!: () => void;
  const savedResponse = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route("**/api/designs", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    await savedResponse;
    await route.fulfill({ response });
  });
  await page
    .getByRole("button", { name: "Create design", exact: true })
    .click();
  await expect(page.getByLabel("Pool length")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Remove precision plan", exact: true }),
  ).toBeDisabled();
  releaseSave();
  await expect(
    page.getByText(`Revision 1: Precision ${id}`, { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Pool length").fill("25");
  await expect(page.getByTestId("quantity-water-volume")).toContainText(
    "1,000",
  );
  await page
    .getByRole("button", { name: "Undo geometry", exact: true })
    .click();
  await expect(page.getByTestId("quantity-water-volume")).toContainText("800");
  await page
    .getByRole("button", { name: "Redo geometry", exact: true })
    .click();
  await expect(page.getByTestId("quantity-water-volume")).toContainText(
    "1,000",
  );
  await page
    .getByRole("button", { name: "Append revision", exact: true })
    .click();
  await expect(
    page.getByText(`Revision 2: Precision ${id}`, { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: new RegExp(`Precision ${id}`) })
    .click();
  await expect(page.getByLabel("Pool length")).toHaveValue("25");
  await expect(page.getByLabel("Pool width")).toHaveValue("10");
  await expect(page.getByTestId("quantity-water-volume")).toContainText(
    "1,000",
  );
  await page
    .getByRole("button", { name: "View geometry revision 1", exact: true })
    .click();
  await expect(page.getByLabel("Pool length")).toHaveValue("20");
  await expect(page.getByTestId("quantity-water-volume")).toContainText("800");
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export calculation evidence", exact: true })
    .click();
  const download = await downloadPromise;
  const evidence = JSON.parse(await readFile((await download.path())!, "utf8"));
  const saved = await (await page.request.get("/api/designs")).json();
  const original = saved.find(
    (revision: { title: string; revision: number }) =>
      revision.title === `Precision ${id}` && revision.revision === 1,
  );
  expect(evidence.plan.length).toBe(20);
  expect(
    evidence.takeoff.lines.find(
      (line: { id: string }) => line.id === "water-volume",
    ),
  ).toMatchObject({
    quantity: 800,
    sourceRevision: `Revision 1 · ${original.id}`,
  });
});
