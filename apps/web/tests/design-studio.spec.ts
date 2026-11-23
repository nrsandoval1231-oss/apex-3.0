import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { turnstileTest } from "./test-env";

test("manager creates a sourced design, appends a revision, and sees persisted history", async ({ page }) => {
  test.setTimeout(120_000);
  const id = randomUUID();
  const firstTitle = `Fictional family pool ${id.slice(0, 8)}`;
  const revisedTitle = `${firstTitle} update`;
  const payload = {
    submissionId: id,
    name: `Fictional Design ${id.slice(0, 8)}`,
    email: `design-${id}@example.test`,
    phone: "512-555-0100",
    division: "designer-pools",
    serviceInterest: "Pool design",
    details: "Fictional design studio browser acceptance inquiry.",
    consent: false,
    landingPage: "/contact",
    attribution: {},
  };
  const intake = await page.request.post("/api/inquiries", { headers: { Origin: "http://127.0.0.1:3100" }, data: { ...payload, turnstileToken: turnstileTest.token } });
  expect(intake.ok()).toBe(true);
  await signIn(page);
  const snapshot = await (await page.request.get("/api/operations")).json();
  const opportunity = snapshot.crm.leads.find((lead: { name: string }) => lead.name === payload.name);
  expect(opportunity).toBeTruthy();
  await page.goto("/design-studio");
  await expect(page.getByRole("heading", { name: "Design Studio" })).toBeVisible();
  await page.getByLabel("Existing opportunity").selectOption(opportunity.id);
  await page.getByLabel("Design title").fill(firstTitle);
  await page.getByLabel("Description").fill("Initial concept from customer supplied brief.");
  await page.getByLabel("Source reference").fill("Fictional brief received today");
  await page.getByLabel("Measurements (optional JSON)").fill('{"length":"32 ft"}');
  await page.getByRole("button", { name: "Create design" }).click();
  await expect(page.getByText(`Revision 1: ${firstTitle}`, { exact: true })).toBeVisible();
  await page.getByLabel("Design title").fill(revisedTitle);
  await page.getByLabel("Description").fill("Revision based on additional customer direction.");
  await page.getByLabel("Source reference").fill("Fictional follow-up conversation");
  await page.getByLabel("Measurements (optional JSON)").fill("");
  await page.getByRole("button", { name: "Append revision" }).click();
  await expect(page.getByText(`Revision 2: ${revisedTitle}`, { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: new RegExp(revisedTitle) }).click();
  await expect(page.getByText(`Revision 1: ${firstTitle}`, { exact: true })).toBeVisible();
  await expect(page.getByText(`Revision 2: ${revisedTitle}`, { exact: true })).toBeVisible();
  await expect(page.getByText(/Unverified/)).toBeVisible();
});
