import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { signIn } from "./helpers";
import { turnstileTest } from "./test-env";
import { STANDARD_MODEL } from "../../../packages/designer-engine/src/standardModel";
import { serializeJob } from "../../../packages/designer-engine/src/jobFile";
import { DESIGNER_ENGINE_VERSION } from "../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../packages/designer-engine/src/approvedTakeoff";

const origin = "http://127.0.0.1:3100";
const headers = { Origin: origin };

async function fitsViewport(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

/** Proposal approval needs a second person: the workspace administrator approves the exact version. */
async function approveAsAdmin(
  browser: import("@playwright/test").Browser,
  proposalId: string,
  versionId: string,
) {
  const context = await browser.newContext({ baseURL: origin });
  const adminPage = await context.newPage();
  await signIn(adminPage, "admin@apex.local");
  const response = await adminPage.request.post(
    `${origin}/api/proposals/${proposalId}/actions`,
    {
      headers,
      data: { action: "approve", versionId, idempotencyKey: randomUUID() },
    },
  );
  expect(response.ok()).toBe(true);
  await context.close();
}

test("a saved design becomes a priced estimate, a second approver approves it, and only the priced proposal can be shared", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const id = randomUUID();
  const name = `Fictional Estimate ${id.slice(0, 8)}`;
  const intake = await page.request.post("/api/inquiries", {
    headers,
    data: {
      submissionId: id,
      name,
      email: `${id}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool estimate",
      details: "Fictional estimating acceptance brief",
      consent: false,
      landingPage: "/contact",
      attribution: {},
      turnstileToken: turnstileTest.token,
    },
  });
  expect(intake.ok()).toBe(true);
  await signIn(page);
  const operations = await (await page.request.get("/api/operations")).json();
  const lead = operations.crm.leads.find(
    (entry: { name: string }) => entry.name === name,
  );
  expect(lead.customerId).toBeTruthy();

  // A saved design revision and its unpriced Designer quantity source, made through the API.
  const design = await page.request.post("/api/designs", {
    headers,
    data: {
      opportunityId: lead.id,
      title: "Estimated rectangle",
      description: "Saved geometry for the estimating acceptance test",
      sourceReference: "Fictional owner-supplied geometry",
      geometryEnvelope: {
        schemaVersion: 1,
        engineVersion: DESIGNER_ENGINE_VERSION,
        quantityModelVersion: QUANTITY_MODEL_VERSION,
        jobFile: serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
      },
    },
  });
  expect(design.ok()).toBe(true);
  const revision = await design.json();
  const source = await page.request.post("/api/designer-estimates", {
    headers,
    data: { designRevisionId: revision.id, idempotencyKey: randomUUID() },
  });
  expect(source.status()).toBe(201);
  const designerEstimate = await source.json();

  // The Designer editor hands off to this route.
  await page.goto(
    `/estimates/new?opportunityId=${lead.id}&designerEstimateId=${designerEstimate.id}`,
  );
  await expect(
    page.getByRole("heading", { name: "New estimate", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Designer quantities")).toHaveValue(
    designerEstimate.id,
  );
  const chosen = designerEstimate.quantities.slice(0, 2);
  for (const quantity of chosen)
    await page
      .getByRole("checkbox", {
        name: new RegExp(quantity.code.replace(/\./g, "\\.")),
      })
      .check();
  await page
    .getByRole("button", { name: /Create estimate from chosen quantities/ })
    .click();
  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}$/, {
    timeout: 30_000,
  });
  const estimateId = page.url().split("/").pop()!;
  await expect(
    page.getByRole("heading", { name: "Estimate revision 1" }),
  ).toBeVisible();

  // Nothing is priced by default: totals are withheld and blockers explain why.
  await expect(page.getByTestId("estimate-blockers")).toContainText(
    "Enter an approved price",
  );
  await expect(page.getByTestId("estimate-total")).toHaveCount(0);

  // Price each Designer line with a documented basis.
  const designLines = page.locator(".estimate-line");
  await expect(designLines).toHaveCount(2);
  for (let index = 0; index < 2; index++) {
    const line = designLines.nth(index);
    await line.getByLabel("Price type").selectOption("unit");
    await line.getByLabel(/^Price per/).fill(index === 0 ? "42.50" : "785");
    await line
      .getByLabel(/^Price basis/)
      .fill("Fictional supplier quote Q-100");
    await expect(line.getByTestId("line-extended")).toBeVisible();
  }
  // A manual allowance, clearly labelled.
  await page.getByRole("button", { name: "Add manual line" }).click();
  const allowance = designLines.nth(2);
  await allowance.getByLabel("Description").fill("Landscape lighting");
  await allowance.getByLabel(/^Type/).selectOption("allowance");
  await allowance
    .getByLabel(/^Allowance label/)
    .fill("Landscape lighting allowance");
  await allowance
    .getByLabel("What the allowance assumes")
    .fill("Reconciled to the lighting selection");
  await allowance.getByLabel(/^Amount/).fill("2,500.00");
  await allowance.getByLabel(/^Price basis/).fill("Owner-approved budget");
  // Fee terms are explicit: nothing is defaulted.
  await expect(page.getByTestId("estimate-blockers")).toContainText(
    "fee terms",
  );
  await page.getByLabel("Fee type").selectOption("percentage");
  await page.getByLabel("Markup on cost (%)").fill("15");
  await page
    .getByLabel("Where these fee terms come from")
    .fill("Fictional fee terms FT-1");
  await expect(page.getByText("No blockers")).toBeVisible();
  await expect(
    page.getByText("Margin on price this markup earns"),
  ).toBeVisible();
  const shown = (await page.getByTestId("estimate-total").innerText()).replace(
    /[$,]/g,
    "",
  );
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/estimates/${estimateId}`)
  ).json();
  expect(saved.evaluation.blockers).toEqual([]);
  expect((saved.evaluation.totals.totalCents / 100).toFixed(2)).toBe(shown);
  expect(saved.evaluation.totals.markupBps).toBe(1500);
  expect(saved.evaluation.totals.allowanceCents).toBe(250000);

  // The author cannot approve their own estimate.
  await expect(
    page.getByRole("button", { name: "Approve estimate" }),
  ).toBeDisabled();
  await expect(
    page.getByText(/another manager or administrator must/),
  ).toBeVisible();
  const own = await page.request.post(`/api/estimates/${estimateId}/actions`, {
    headers,
    data: {
      action: "approve",
      version: saved.version,
      idempotencyKey: randomUUID(),
      quantitiesReviewed: true,
    },
  });
  expect(own.status()).toBe(403);
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
  await fitsViewport(page);

  // A second approver (the workspace administrator) approves with the quantity-review attestation.
  const adminContext = await browser.newContext({ baseURL: origin });
  const adminPage = await adminContext.newPage();
  await signIn(adminPage, "admin@apex.local");
  await adminPage.goto(`/estimates/${estimateId}`);
  await expect(adminPage.getByTestId("estimate-total")).toHaveText(
    `$${Number(shown).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
  );
  await adminPage.getByLabel(/I reviewed the calculated quantities/).check();
  await expect(
    adminPage.getByRole("button", { name: "Approve estimate" }),
  ).toBeEnabled();
  await adminPage.getByRole("button", { name: "Approve estimate" }).click();
  await expect(adminPage.getByText(/Estimate approved/)).toBeVisible();
  await expect(adminPage.getByTestId("estimate-digest")).toHaveText(
    /^[0-9a-f]{64}$/,
  );
  await expect(
    adminPage.getByRole("button", { name: "Create new revision" }),
  ).toBeVisible();
  await adminContext.close();
  const approved = await (
    await page.request.get(`/api/estimates/${estimateId}`)
  ).json();
  expect(approved).toMatchObject({ status: "approved" });
  expect(approved.approval).toMatchObject({
    role: "admin",
    selfApproved: false,
    quantitiesReviewed: true,
  });

  // The opportunity lists it, and the approved estimate is immutable.
  await page.goto(`/opportunities/${lead.id}`);
  await expect(
    page.getByRole("heading", { name: "Estimates", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Revision 1" })).toBeVisible();
  const frozen = await page.request.patch(`/api/estimates/${estimateId}`, {
    headers,
    data: {
      version: approved.version,
      idempotencyKey: randomUUID(),
      fee: null,
    },
  });
  expect(frozen.status()).toBe(409);

  // Proposal Studio: an unpriced proposal cannot be shared, a priced one can.
  await page.goto(`/proposal-studio?opportunityId=${lead.id}`);
  await expect(page.getByLabel("Proposal opportunity")).toHaveValue(lead.id);
  await page
    .getByRole("button", { name: "Generate Proposal", exact: true })
    .click();
  await expect(
    page.getByText(/Created immutable proposal version 1/),
  ).toBeVisible();
  await expect(page.getByTestId("proposal-priced-state")).toContainText(
    "Unpriced",
  );
  await page
    .getByRole("button", { name: "Submit for internal review" })
    .click();
  const unpricedPending = new URL(page.url()).searchParams.get("id")!;
  await expect(
    page.getByText("Another manager or administrator must approve it."),
  ).toBeVisible();
  await approveAsAdmin(
    browser,
    unpricedPending,
    (await (await page.request.get(`/api/proposals/${unpricedPending}`)).json())
      .versionId,
  );
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Create private review link" }),
  ).toBeDisabled();
  const unpricedId = new URL(page.url()).searchParams.get("id")!;
  const unpriced = await (
    await page.request.get(`/api/proposals/${unpricedId}`)
  ).json();
  expect(unpriced.priced).toBe(false);
  const refused = await page.request.post(
    `/api/proposals/${unpricedId}/actions`,
    {
      headers,
      data: {
        action: "share",
        versionId: unpriced.versionId,
        idempotencyKey: randomUUID(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      },
    },
  );
  expect(refused.status()).toBe(422);
  expect((await refused.json()).error).toMatch(/no approved pricing/);

  await page.goto(`/proposal-studio?opportunityId=${lead.id}`);
  await page.getByLabel("Approved priced estimate").selectOption(estimateId);
  await page
    .getByRole("button", { name: "Generate Proposal", exact: true })
    .click();
  await expect(
    page.getByText(/Created immutable proposal version 1/),
  ).toBeVisible();
  await expect(page.getByTestId("proposal-priced-state")).toContainText(
    "Priced from an approved estimate",
  );
  const pricedId = new URL(page.url()).searchParams.get("id")!;
  expect(pricedId).not.toBe(unpricedId);
  const priced = await (
    await page.request.get(`/api/proposals/${pricedId}`)
  ).json();
  expect(priced).toMatchObject({
    priced: true,
    estimateId,
    estimateDigest: approved.digest,
  });
  expect(priced.document.investment.totalMinor).toBe(
    approved.totals.totalCents,
  );
  await page
    .getByRole("button", { name: "Submit for internal review" })
    .click();
  const pricedPending = new URL(page.url()).searchParams.get("id")!;
  await approveAsAdmin(
    browser,
    pricedPending,
    (await (await page.request.get(`/api/proposals/${pricedPending}`)).json())
      .versionId,
  );
  await page.reload();
  await page
    .getByLabel("Private review link expires")
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  await page
    .getByRole("button", { name: "Create private review link" })
    .click();
  expect(
    await page.getByLabel("Private homeowner review link").inputValue(),
  ).toContain("/proposal-review/");
  await fitsViewport(page);
});
