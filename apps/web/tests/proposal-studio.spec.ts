import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PDFDocument } from "pdf-lib";
import { signIn } from "./helpers";
import {
  createFixtureOpportunity,
  fillEstimateForm,
  previewLabels,
  shareCurrentVersion,
  startEstimateProposal,
} from "./estimate-fixtures";
import { turnstileTest } from "./test-env";
import { customerTextProblems } from "../lib/proposal-test-support";

test("CRM one-click creates a private preliminary proposal and a verified revision preserves the exact customer review version", async ({
  page,
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(120_000);
  const id = randomUUID();
  const name = `Fictional Proposal ${id.slice(0, 8)}`;
  const intake = await page.request.post("/api/inquiries", {
    headers: { Origin: origin },
    data: {
      submissionId: id,
      name,
      email: `${id}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool proposal",
      details: "Fictional proposal acceptance brief",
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
  // A contract review packet needs a Ready proposal, which names its project site.
  const linked = await page.request.patch(`/api/opportunities/${lead.id}`, {
    headers: { Origin: origin },
    data: {
      version: lead.version,
      newProperty: {
        street: "10 Fictional Proposal Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
      },
    },
  });
  expect(linked.ok()).toBe(true);
  await page.goto(`/opportunities/${lead.id}`);
  const generationStarted = Date.now();
  const generationResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/proposals" &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Generate Proposal", exact: true })
    .click();
  expect((await generationResponse).ok()).toBe(true);
  const generationElapsedMs = Date.now() - generationStarted;
  await expect(page).toHaveURL(/\/proposal-studio\?id=/);
  await expect(
    page.getByRole("heading", { name: "Proposal Studio", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/ready for review|Version 1/).first(),
  ).toBeVisible();
  const proposalId = new URL(page.url()).searchParams.get("id")!;
  const first = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  expect(first.validation.state).toBe("Preliminary");
  expect(first.document.investment).toBeNull();
  const preview = page.frameLocator("iframe.proposal-preview");
  for (const heading of [
    "The Invitation",
    "The Vision",
    "The Design",
    "The Material Atelier",
    "The Craft",
    "The Investment",
    "The Next Chapter",
  ])
    await expect(
      preview.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
  // Nothing is priced yet: each empty part says so once, in plain words.
  await expect(
    preview.getByText("To be confirmed with your APEX team.").last(),
  ).toBeVisible();
  await expect(preview.getByText(/Investment unavailable/)).toHaveCount(0);
  await page.getByLabel("Proposal opportunity").selectOption(lead.id);
  await page
    .getByRole("button", {
      name: "Generate contract-ready proposal",
      exact: true,
    })
    .click();
  await expect(
    page.locator(".proposal-studio").getByRole("alert"),
  ).toBeVisible();
  await fillEstimateForm(page);
  await page
    .getByRole("button", { name: "Generate revised proposal", exact: true })
    .click();
  await expect(
    page.getByText(
      "Version 2 is ready for review. Nothing has been sent to the homeowner.",
      { exact: true },
    ),
  ).toBeVisible();
  const revised = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  expect(revised.document.investment.totalMinor).toBe(143000);
  expect(revised.versions).toHaveLength(2);
  // The operational shell owns the one main landmark; preview accessibility is checked directly, not hidden by iframe exclusion.
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.locator("main main")).toHaveCount(0);
  const staffAccessibility = await new AxeBuilder({ page })
    .exclude("iframe")
    .analyze();
  expect(staffAccessibility.violations).toEqual([]);
  const documentPage = await page.context().newPage();
  await documentPage.goto(
    `${origin}/api/proposals/${proposalId}/preview?versionId=${revised.versionId}`,
  );
  await expect(
    documentPage.getByRole("heading", { name: "The Invitation", exact: true }),
  ).toBeVisible();
  const documentAccessibility = await new AxeBuilder({
    page: documentPage,
  }).analyze();
  expect(documentAccessibility.violations).toEqual([]);
  await documentPage.close();
  const currentPreview = page.frameLocator("iframe.proposal-preview");
  await expect(
    currentPreview.getByText("USD 1,430.00", { exact: true }).last(),
  ).toBeVisible();
  const pdfResponse = await page.request.get(
    `/api/proposals/${proposalId}/pdf?versionId=${revised.versionId}`,
  );
  expect(pdfResponse.ok()).toBe(true);
  expect(pdfResponse.headers()["content-type"]).toContain("application/pdf");
  expect(pdfResponse.headers()["cache-control"]).toContain("no-store");
  const pdfBytes = await pdfResponse.body();
  const pdf = await PDFDocument.load(pdfBytes);
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(7);
  expect(pdf.getSubject()).toContain(revised.document.contentHash);
  await page
    .getByRole("button", { name: "Submit for internal review", exact: true })
    .click();
  // Separation of duties: the submitter cannot approve; the workspace
  // administrator approves the exact version in a separate session.
  const reviewer = await browser.newPage({
    viewport: page.viewportSize() ?? undefined,
  });
  try {
    await signIn(reviewer, "admin@apex.local");
    await reviewer.goto(`/proposal-studio?id=${proposalId}`);
    await reviewer
      .getByRole("button", { name: "Approve this version", exact: true })
      .click();
    await expect(
      reviewer.getByLabel("Private review link expires", { exact: true }),
    ).toBeVisible();
  } finally {
    await reviewer.close();
  }
  await page.reload();
  await page
    .getByLabel("Private review link expires", { exact: true })
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  await page
    .getByRole("button", { name: "Create private review link", exact: true })
    .click();
  const reviewUrl = await page
    .getByLabel("Private homeowner review link", { exact: true })
    .inputValue();
  expect(reviewUrl).toContain("/proposal-review/");
  const privateContext = await browser.newContext();
  const customerPage = await privateContext.newPage();
  await customerPage.goto(new URL(reviewUrl, origin).href);
  await expect(
    customerPage
      .getByText(
        /not a signed|not a construction contract|not legally binding|not an electronic signature/i,
      )
      .first(),
  ).toBeVisible();
  const token = new URL(reviewUrl, origin).pathname.split("/").pop()!;
  const customerResponse = await customerPage.request.get(
    `${origin}/api/proposal-review/${token}`,
  );
  expect(customerResponse.ok()).toBe(true);
  const customer = await customerResponse.json();
  expect(customer.versionId).toBe(revised.versionId);
  expect(customer.document.investment.totalMinor).toBe(143000);
  expect(JSON.stringify(customer)).not.toContain("CONFIDENTIAL");
  expect(
    (
      await customerPage.request.get(`${origin}/api/proposals/${proposalId}`)
    ).status(),
  ).toBe(401);
  expect(
    (
      await customerPage.request.get(
        `${origin}/api/proposal-review/${randomUUID().replaceAll("-", "")}`,
      )
    ).ok(),
  ).toBe(false);
  const accessibility = await new AxeBuilder({ page: customerPage })
    .exclude("iframe")
    .analyze();
  expect(accessibility.violations).toEqual([]);
  expect(
    await customerPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  // A homeowner reads plain wording on the page and in the document it frames.
  expect(
    customerTextProblems(
      await customerPage.locator("main.proposal-customer").innerText(),
    ),
  ).toEqual([]);
  expect(
    customerTextProblems(
      await customerPage
        .frameLocator("iframe.proposal-preview")
        .locator("body")
        .innerText(),
    ),
  ).toEqual([]);
  if (process.env.APEX_PROPOSAL_EVIDENCE_DIR)
    await customerPage.screenshot({
      path: `${process.env.APEX_PROPOSAL_EVIDENCE_DIR}/apex-proposal-customer-${test.info().project.name}.png`,
      fullPage: true,
    });
  let commentPosts = 0,
    failCommentHistory = true;
  const reviewApi = `**/api/proposal-review/${token}`;
  await customerPage.route(reviewApi, async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postDataJSON().action === "comment"
    )
      commentPosts++;
    if (
      route.request().method() === "GET" &&
      commentPosts > 0 &&
      failCommentHistory
    ) {
      failCommentHistory = false;
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Fictional history refresh outage" }),
      });
    }
    return route.continue();
  });
  await customerPage
    .getByLabel("Your comments or requested changes", { exact: true })
    .fill("Please confirm the sample before construction.");
  await customerPage
    .getByRole("button", { name: "Add comment", exact: true })
    .click();
  await expect(customerPage.getByRole("status")).toContainText(
    "Your comment has been recorded.",
  );
  await expect(
    customerPage.locator(".proposal-customer").getByRole("alert"),
  ).toContainText("Your response was recorded");
  await expect(
    customerPage.getByLabel("Your comments or requested changes", {
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    customerPage.getByRole("button", { name: "Add comment", exact: true }),
  ).toBeDisabled();
  await customerPage
    .getByRole("button", { name: "Refresh proposal history", exact: true })
    .click();
  await expect(
    customerPage.getByLabel("Your comments or requested changes", {
      exact: true,
    }),
  ).toBeEnabled();
  expect(commentPosts).toBe(1);
  await customerPage.unroute(reviewApi);
  let acknowledgmentPosts = 0,
    failAcknowledgmentHistory = true;
  await customerPage.route(reviewApi, async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postDataJSON().action === "acknowledge"
    )
      acknowledgmentPosts++;
    if (
      route.request().method() === "GET" &&
      acknowledgmentPosts > 0 &&
      failAcknowledgmentHistory
    ) {
      failAcknowledgmentHistory = false;
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: "Fictional acknowledgment history outage",
        }),
      });
    }
    return route.continue();
  });
  await customerPage.getByLabel(/I have reviewed proposal version 2/).check();
  const acknowledgmentRequest = customerPage.waitForRequest(
    (request) =>
      request.url().includes(`/api/proposal-review/${token}`) &&
      request.method() === "POST" &&
      request.postDataJSON().action === "acknowledge",
  );
  await customerPage
    .getByRole("button", { name: "Acknowledge this proposal", exact: true })
    .click();
  const acknowledgedInput = (await acknowledgmentRequest).postDataJSON();
  await expect(customerPage.getByRole("status")).toContainText(
    "Acknowledgment recorded for this proposal version.",
  );
  await expect(
    customerPage.locator(".proposal-customer").getByRole("alert"),
  ).toContainText("Your response was recorded");
  await expect(
    customerPage.getByRole("button", {
      name: "Acknowledge this proposal",
      exact: true,
    }),
  ).toHaveCount(0);
  await customerPage
    .getByRole("button", { name: "Refresh proposal history", exact: true })
    .click();
  await expect(
    customerPage.getByRole("button", {
      name: "Refresh proposal history",
      exact: true,
    }),
  ).toHaveCount(0);
  expect(acknowledgmentPosts).toBe(1);
  await customerPage.unroute(reviewApi);
  const replay = await customerPage.request.post(
    `${origin}/api/proposal-review/${token}`,
    { headers: { Origin: origin }, data: acknowledgedInput },
  );
  expect(replay.ok()).toBe(true);
  const approvedSnapshot = await (
    await page.request.get(
      `/api/proposals/${proposalId}?versionId=${revised.versionId}`,
    )
  ).json();
  expect(approvedSnapshot.document).toEqual(revised.document);
  await page.reload();
  await page
    .getByRole("button", {
      name: "Prepare contract review packet",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(
      "Contract review packet · no contract signed or project created",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Revoke customer access", exact: true })
    .click();
  await expect(page.getByRole("status")).toHaveText(
    "Done. This change applies to this version only.",
  );
  expect(
    (
      await customerPage.request.get(`${origin}/api/proposal-review/${token}`)
    ).status(),
  ).toBe(410);
  await page.getByLabel("Proposal version").selectOption(first.versionId);
  await expect(
    page.getByText(
      "You are viewing an older version. Approving and sharing apply only to the current version.",
      { exact: true },
    ),
  ).toBeVisible();
  const retained = await (
    await page.request.get(
      `/api/proposals/${proposalId}?versionId=${first.versionId}`,
    )
  ).json();
  expect(retained.document).toEqual(first.document);
  expect(retained.status).toBe("superseded");
  await expect(
    page.getByText(
      "Contract review packet · no contract signed or project created",
      { exact: true },
    ),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  if (process.env.APEX_PROPOSAL_EVIDENCE_DIR)
    await page.screenshot({
      path: `${process.env.APEX_PROPOSAL_EVIDENCE_DIR}/apex-proposal-${test.info().project.name}.png`,
      fullPage: true,
    });
  if (process.env.APEX_PROPOSAL_EVIDENCE_DIR)
    await writeFile(
      `${process.env.APEX_PROPOSAL_EVIDENCE_DIR}/apex-proposal-performance-${testInfo.project.name}.json`,
      JSON.stringify(
        {
          environment: "disposable local Next production build",
          width: testInfo.project.use.viewport?.width,
          generationActionToResponseMs: generationElapsedMs,
          privatePdfBytes: pdfBytes.length,
          privatePdfPages: pdf.getPageCount(),
          productionPerformanceProven: false,
        },
        null,
        2,
      ),
    );
  await privateContext.close();
});

test("the estimate builder survives a reload at ?id=, clears stale confirmations, and never loses typing", async ({
  page,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(240_000);
  const stamp = randomUUID().slice(0, 8);
  const names = [
    `Fictional Estimate A ${stamp}`,
    `Fictional Estimate B ${stamp}`,
  ];
  await signIn(page);
  const leadA = await createFixtureOpportunity(page, origin, names[0]);
  const leadB = await createFixtureOpportunity(page, origin, names[1]);
  const operations = await (await page.request.get("/api/operations")).json();
  const linked = await page.request.patch(`/api/opportunities/${leadA.id}`, {
    headers: { Origin: origin },
    data: {
      version: leadA.version,
      newProperty: {
        street: "11 Fictional Estimate Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
      },
    },
  });
  expect(linked.ok()).toBe(true);
  const exact = { exact: true } as const;

  // Open the proposal by link (?id=): the estimate belongs to its opportunity.
  await page.goto(`/opportunities/${leadA.id}`);
  await page
    .getByRole("button", { name: "Generate Proposal", ...exact })
    .click();
  await expect(page).toHaveURL(/\/proposal-studio\?id=/);
  const proposalId = new URL(page.url()).searchParams.get("id")!;

  // A failed load shows only an error with Retry, and nothing can be generated.
  await page.route("**/api/estimates?*", (route) => route.abort());
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Retry loading the estimate", ...exact }),
  ).toBeVisible();
  await expect(page.getByLabel("Pool title", exact)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Generate Proposal", ...exact }),
  ).toBeDisabled();
  await page.unroute("**/api/estimates?*");
  await page
    .getByRole("button", { name: "Retry loading the estimate", ...exact })
    .click();
  await expect(page.getByLabel("Pool title", exact)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate Proposal", ...exact }),
  ).toBeEnabled();

  await fillEstimateForm(page);
  const pricesBox = page.getByLabel(
    "I have checked the prices against their sources.",
    exact,
  );
  const termsBox = page.getByLabel(
    "I have checked the builder fee and the fee agreement terms.",
    exact,
  );
  await expect(pricesBox).toBeChecked();

  // Editing a price clears exactly the confirmation that covered it.
  const line1 = page.getByRole("group", { name: "Cost line 1", ...exact });
  await line1.getByLabel("Price per unit ($)", exact).fill("1001.00");
  await expect(pricesBox).not.toBeChecked();
  await expect(termsBox).toBeChecked();
  await expect(page.getByText(/Cleared the confirmation/)).toBeVisible();
  await line1.getByLabel("Price per unit ($)", exact).fill("1000.00");
  await pricesBox.check();
  // The description is covered by both the prices and the quantities confirmations.
  const quantitiesBox = page.getByLabel(
    "I have checked the quantities.",
    exact,
  );
  await line1
    .getByLabel("Description", exact)
    .fill("CONFIDENTIAL-SUPPLIER-NAME changed");
  await expect(pricesBox).not.toBeChecked();
  await expect(quantitiesBox).not.toBeChecked();
  await expect(termsBox).toBeChecked();
  await line1
    .getByLabel("Description", exact)
    .fill("CONFIDENTIAL-SUPPLIER-NAME");
  await pricesBox.check();
  await quantitiesBox.check();
  // Back to exactly what was saved: nothing is left unsaved.
  await expect(page.getByText("Saved · version 1", exact)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save estimate", ...exact }),
  ).toBeDisabled();

  // Revise, then reload at ?id= and revise again: the saved estimate is used both times.
  const revise = async (expectedVersion: number) => {
    await page
      .getByRole("button", { name: "Generate revised proposal", ...exact })
      .click();
    await expect(
      page.getByText(
        `Version ${expectedVersion} is ready for review. Nothing has been sent to the homeowner.`,
        exact,
      ),
    ).toBeVisible();
    const latest = await (
      await page.request.get(`/api/proposals/${proposalId}`)
    ).json();
    expect(latest.document.investment.totalMinor).toBe(143000);
  };
  await revise(2);
  await page.goto(`/proposal-studio?id=${proposalId}`);
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "Independent rectangle",
  );
  await revise(3);

  // A concurrent change: Save says so, typing stays, and reload asks before replacing it.
  const current = await (
    await page.request.get(`/api/estimates?opportunityId=${leadA.id}`)
  ).json();
  const other = { ...current.estimate.content };
  other.design = { ...other.design, title: "Changed by someone else" };
  const overwritten = await page.request.put("/api/estimates", {
    headers: { Origin: origin },
    data: {
      opportunityId: leadA.id,
      version: current.estimate.version,
      content: other,
    },
  });
  expect(overwritten.ok()).toBe(true);
  await page.getByLabel("Pool title", exact).fill("My unsaved title");
  await page.getByRole("button", { name: "Save estimate", ...exact }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Someone else changed this estimate" }),
  ).toBeVisible();
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "My unsaved title",
  );
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("unsaved edits");
    void dialog.accept();
  });
  await page
    .getByRole("button", { name: "Reload the latest version", ...exact })
    .click();
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "Changed by someone else",
  );

  // Edits kept for an older version are offered back, never dropped silently.
  const me = operations.currentUser.id;
  const keptKey = `apex-estimate-draft:${me}|${current.tenantId}|${leadA.id}|1`;
  const keptDraft = JSON.stringify({
    ...other,
    design: { ...other.design, title: "Kept from an older version" },
  });
  await page.evaluate(
    ([key, value]) => window.sessionStorage.setItem(key, value),
    [keptKey, keptDraft],
  );
  await page.goto(`/proposal-studio?id=${proposalId}`);
  const keptBanner = page.getByRole("group", { name: "Kept edits", ...exact });
  await expect(keptBanner).toContainText("version 1 of this estimate");
  await keptBanner
    .getByRole("button", { name: "Discard them", ...exact })
    .click();
  await expect(keptBanner).toHaveCount(0);
  expect(
    await page.evaluate((key) => window.sessionStorage.getItem(key), keptKey),
  ).toBeNull();
  await page.evaluate(
    ([key, value]) => window.sessionStorage.setItem(key, value),
    [keptKey, keptDraft],
  );
  await page.goto(`/proposal-studio?id=${proposalId}`);
  await keptBanner
    .getByRole("button", { name: "View them as unsaved edits", ...exact })
    .click();
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "Kept from an older version",
  );
  await expect(page.getByText("Unsaved changes", exact)).toBeVisible();
  // Older edits come back unticked: their confirmations covered older content.
  const allBoxes = page.locator('input[id^="est-confirmations-"]');
  await expect(allBoxes).toHaveCount(5);
  for (const box of await allBoxes.all()) await expect(box).not.toBeChecked();
  // Ticking them again by hand and typing the saved title back leaves nothing unsaved.
  for (const box of await allBoxes.all()) await box.check();
  await page.getByLabel("Pool title", exact).fill("Changed by someone else");
  await expect(page.getByText(/Saved · version/)).toBeVisible();

  // Leaving with unsaved edits asks first: declining keeps the opportunity and the typing.
  await page.getByLabel("Pool title", exact).fill("Typed but unsaved");
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("unsaved estimate changes");
    void dialog.dismiss();
  });
  await page.getByLabel("Proposal opportunity").selectOption(leadB.id);
  await expect(page.getByLabel("Proposal opportunity")).toHaveValue(leadA.id);
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "Typed but unsaved",
  );
  // Accepting switches to the other opportunity, whose estimate is empty.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByLabel("Proposal opportunity").selectOption(leadB.id);
  await expect(page.getByLabel("Proposal opportunity")).toHaveValue(leadB.id);
  await expect(page.getByLabel("Pool title", exact)).toHaveValue("");
  // Having left on purpose, the discarded typing does not come back: the saved values do.
  await page.getByLabel("Proposal opportunity").selectOption(leadA.id);
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "Changed by someone else",
  );
  await expect(page.getByText(/Restored your unsaved edits/)).toHaveCount(0);
  await page.getByLabel("Proposal opportunity").selectOption(leadB.id);
  await expect(page.getByLabel("Pool title", exact)).toHaveValue("");

  // Following an in-app link with unsaved edits asks first.
  await page
    .getByLabel("Pool title", exact)
    .fill("Kept through a session expiry");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await page
    .getByRole("link", { name: "Open the opportunity", ...exact })
    .click();
  await expect(page).toHaveURL(/\/proposal-studio/);

  // An expired session keeps the typing in this tab, and it comes back after sign-in.
  await page.route("**/api/estimates", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Sign in to continue" }),
        })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Save estimate", ...exact }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Your session has ended" }),
  ).toBeVisible();
  await page.unroute("**/api/estimates");
  await page.goto(`/proposal-studio?opportunityId=${leadB.id}`);
  await expect(page.getByLabel("Pool title", exact)).toHaveValue(
    "Kept through a session expiry",
  );
  await expect(page.getByText(/Restored your unsaved edits/)).toBeVisible();
  // Generating from restored, unsaved edits asks first; declining saves and generates nothing.
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("restored from an earlier session");
    void dialog.dismiss();
  });
  await page
    .getByRole("button", { name: "Generate Proposal", ...exact })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "no proposal was generated" }),
  ).toBeVisible();
  await expect(page.getByText("Unsaved changes", exact)).toBeVisible();
});

const CONFIRMATION_LABELS = {
  prices: "I have checked the prices against their sources.",
  materials: "I have checked the material selections (or that none apply).",
} as const;

test("re-ticking a confirmation after an edit confirms again, so the revision of a shared version stays Ready", async ({
  page,
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(240_000);
  const exact = { exact: true } as const;
  const { leadId, proposalId, me } = await startEstimateProposal(page, origin);
  await fillEstimateForm(page);
  const revise = async (version: number) => {
    await page
      .getByRole("button", { name: "Generate revised proposal", ...exact })
      .click();
    await expect(
      page.getByText(
        `Version ${version} is ready for review. Nothing has been sent to the homeowner.`,
        exact,
      ),
    ).toBeVisible();
    return (await page.request.get(`/api/proposals/${proposalId}`)).json();
  };
  expect((await revise(2)).validation.state).toBe("Ready");
  await shareCurrentVersion(page, browser, origin, proposalId);
  const evidence = async () =>
    (
      await (
        await page.request.get(`/api/estimates?opportunityId=${leadId}`)
      ).json()
    ).estimate.confirmationEvidence;
  const before = (await evidence()).prices;
  expect(before.by).toBe(me);

  // A price that really changes the total: the tick clears, the person ticks it again.
  const line1 = page.getByRole("group", { name: "Cost line 1", ...exact });
  const pricesBox = page.getByLabel(CONFIRMATION_LABELS.prices, exact);
  await line1.getByLabel("Price per unit ($)", exact).fill("1100.00");
  await expect(pricesBox).not.toBeChecked();
  await pricesBox.check();
  const third = await revise(3);
  expect(third.validation.state).toBe("Ready");
  // direct 1100.00 + allowance 200.00, 15% fee (195.00), tax 50.00
  expect(third.document.investment.totalMinor).toBe(154500);
  const after = (await evidence()).prices;
  expect(after.by).toBe(me);
  // A fresh stamp. Not "later": the host clock can step back between two saves.
  expect(after.at).not.toBe(before.at);
});

test("a failed save keeps the ticks, a tick made during a save is kept, and a tick the server did not keep stops generation", async ({
  page,
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(300_000);
  const exact = { exact: true } as const;
  const { leadId, proposalId, me } = await startEstimateProposal(page, origin);
  await fillEstimateForm(page);
  await page
    .getByRole("button", { name: "Generate revised proposal", ...exact })
    .click();
  await expect(
    page.getByText(
      "Version 2 is ready for review. Nothing has been sent to the homeowner.",
      exact,
    ),
  ).toBeVisible();
  await shareCurrentVersion(page, browser, origin, proposalId);
  const evidence = async () =>
    (
      await (
        await page.request.get(`/api/estimates?opportunityId=${leadId}`)
      ).json()
    ).estimate.confirmationEvidence;
  const line1 = page.getByRole("group", { name: "Cost line 1", ...exact });
  const pricesBox = page.getByLabel(CONFIRMATION_LABELS.prices, exact);
  const materialsBox = page.getByLabel(CONFIRMATION_LABELS.materials, exact);
  const save = page.getByRole("button", { name: "Save estimate", ...exact });
  const first = (await evidence()).prices;

  // 1. Re-tick after a failed save: the retry still confirms it.
  let failures = 0;
  await page.route("**/api/estimates", (route) => {
    if (route.request().method() === "PUT" && failures++ === 0)
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Fictional outage" }),
      });
    return route.continue();
  });
  await line1.getByLabel("Price per unit ($)", exact).fill("1100.00");
  await pricesBox.check();
  await save.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Fictional outage" }),
  ).toBeVisible();
  await save.click();
  await expect(page.getByText(/Saved · version/)).toBeVisible();
  const second = (await evidence()).prices;
  expect(second.by).toBe(me);
  expect(second.at).not.toBe(first.at);
  await page.unroute("**/api/estimates");

  // 2. A tick made while a save is in flight is not dropped by that save.
  await materialsBox.uncheck();
  await save.click();
  await expect(page.getByText(/Saved · version/)).toBeVisible();
  expect((await evidence()).materials).toBeUndefined();
  await page.route("**/api/estimates", async (route) => {
    if (route.request().method() === "PUT")
      await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await line1.getByLabel("Price per unit ($)", exact).fill("1200.00");
  await pricesBox.check();
  await save.click();
  await page.waitForTimeout(400);
  await materialsBox.check();
  await expect(page.getByText("Unsaved changes", exact)).toBeVisible();
  await page.unroute("**/api/estimates");
  await save.click();
  await expect(page.getByText(/Saved · version/)).toBeVisible();
  const kept = await evidence();
  expect(kept.materials.by).toBe(me);
  expect(kept.prices.at).not.toBe(second.at);
  await expect(materialsBox).toBeChecked();

  // 3. The stored copy comes back without a tick that was sent: generation stops.
  await page.route("**/api/estimates", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.estimate.content.confirmations.prices = false;
    return route.fulfill({ response, json: body });
  });
  await line1.getByLabel("Price per unit ($)", exact).fill("1300.00");
  await pricesBox.check();
  const versionBefore = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  await page
    .getByRole("button", { name: "Generate revised proposal", ...exact })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "prices confirmation" }),
  ).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "no proposal was generated" }),
  ).toBeVisible();
  await expect(pricesBox).not.toBeChecked();
  await page.unroute("**/api/estimates");
  const versionAfter = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  expect(versionAfter.currentVersion).toBe(versionBefore.currentVersion);
  expect(versionAfter.versionId).toBe(versionBefore.versionId);
  expect(versionAfter.shareActive).toBe(true);
  expect(versionAfter.status).toBe(versionBefore.status);
});

test("a preliminary proposal reads as plain English on the homeowner review page", async ({
  page,
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(120_000);
  const { proposalId } = await startEstimateProposal(page, origin);
  const detail = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  expect(detail.validation.state).toBe("Preliminary");
  // Staff keep every issue in the validation receipt.
  expect(detail.validation.issues.length).toBeGreaterThan(0);
  const act = (target: typeof page, data: Record<string, unknown>) =>
    target.request.post(`${origin}/api/proposals/${proposalId}/actions`, {
      headers: { Origin: origin },
      data: {
        versionId: detail.versionId,
        idempotencyKey: randomUUID(),
        ...data,
      },
    });
  expect((await act(page, { action: "submit" })).ok()).toBe(true);
  const reviewer = await browser.newPage();
  try {
    await signIn(reviewer, "admin@apex.local");
    expect((await act(reviewer, { action: "approve" })).ok()).toBe(true);
  } finally {
    await reviewer.close();
  }
  const shared = await act(page, {
    action: "share",
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  });
  expect(shared.ok()).toBe(true);
  const { reviewUrl } = await shared.json();
  const privateContext = await browser.newContext({
    viewport: page.viewportSize() ?? undefined,
  });
  const customerPage = await privateContext.newPage();
  try {
    await customerPage.goto(new URL(reviewUrl, origin).href);
    await expect(customerPage.getByRole("heading", { level: 1 })).toBeVisible();
    const frame = customerPage.frameLocator("iframe.proposal-preview");
    await expect(
      frame.getByRole("heading", { name: "The Invitation", exact: true }),
    ).toBeVisible();
    const frameText = await frame.locator("body").innerText();
    expect(frameText).toContain(
      "This is a preliminary, nonbinding proposal. Some information may be missing, and details and assumptions are still being confirmed with your APEX team.",
    );
    expect(customerTextProblems(frameText)).toEqual([]);
    const pageText = await customerPage
      .locator("main.proposal-customer")
      .innerText();
    expect(customerTextProblems(pageText)).toEqual([]);
    expect(pageText).toMatch(/Version \d+ · Ref [a-f0-9]{8}/);
    const token = new URL(reviewUrl, origin).pathname.split("/").pop()!;
    const customer = await (
      await customerPage.request.get(`${origin}/api/proposal-review/${token}`)
    ).json();
    const { contentHash, ...visible } = customer.document;
    expect(contentHash).toMatch(/^[a-f0-9]{64}$/);
    const strings = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : Array.isArray(value)
          ? value.flatMap(strings)
          : value && typeof value === "object"
            ? Object.values(value).flatMap(strings)
            : [];
    // Every string the private link returns is plain wording (its keys are not read by anyone).
    expect(customerTextProblems(strings(visible).join(" "))).toEqual([]);
    expect(customer.document.disclosures).toHaveLength(2);
    const accessibility = await new AxeBuilder({ page: customerPage })
      .exclude("iframe")
      .analyze();
    expect(accessibility.violations).toEqual([]);
    expect(
      await customerPage.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (process.env.APEX_PROPOSAL_EVIDENCE_DIR)
      await customerPage.screenshot({
        path: `${process.env.APEX_PROPOSAL_EVIDENCE_DIR}/apex-proposal-customer-preliminary-${testInfo.project.name}.png`,
        fullPage: true,
      });
  } finally {
    await privateContext.close();
  }
});

test("the estimate preview shows the rows the proposal prints, in both disclosure modes, in plain staff wording", async ({
  page,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(240_000);
  const exact = { exact: true } as const;
  const { proposalId } = await startEstimateProposal(page, origin);
  // Staff copy says what happens next and keeps the meaning of each action.
  await expect(
    page.getByRole("heading", { name: "Create a proposal", ...exact }),
  ).toBeVisible();
  await expect(
    page.getByText(/Nothing is sent to the homeowner either way/),
  ).toBeVisible();
  await expect(page.getByText("Create an invitation")).toHaveCount(0);
  await fillEstimateForm(page);
  const printed = async () =>
    (await (await page.request.get(`/api/proposals/${proposalId}`)).json())
      .document.investment as {
      rows: { label: string; amountMinor: number }[];
      totalMinor: number;
      notes?: string[];
    };
  const regenerate = async (version: number) => {
    await page
      .getByRole("button", { name: "Generate revised proposal", ...exact })
      .click();
    await expect(
      page.getByText(
        `Version ${version} is ready for review. Nothing has been sent to the homeowner.`,
        exact,
      ),
    ).toBeVisible();
  };

  // Total only: one row, then the total.
  await page
    .getByLabel("What the customer sees of the price")
    .selectOption({ label: "The total only" });
  await expect
    .poll(() => previewLabels(page))
    .toEqual(["Estimate for your project", "Estimated total"]);
  await regenerate(2);
  const totalOnly = await printed();
  expect(totalOnly.rows.map((row) => row.label)).toEqual([
    "Estimate for your project",
  ]);
  expect(totalOnly.totalMinor).toBe(143000);
  expect((totalOnly.notes ?? []).filter((n) => /tax/i.test(n))).toEqual([]);

  // Summary: cost, fee and (above zero) taxes, as the proposal prints them.
  await page
    .getByLabel("What the customer sees of the price")
    .selectOption({ label: "A summary of costs, fee and taxes" });
  const labels = await (async () => {
    await expect
      .poll(() => previewLabels(page))
      .toEqual([
        "Estimated cost of the work",
        "Estimated APEX fee",
        "Taxes",
        "Estimated total",
      ]);
    return previewLabels(page);
  })();
  await regenerate(3);
  const summary = await printed();
  expect([...summary.rows.map((row) => row.label), "Estimated total"]).toEqual(
    labels,
  );
  expect((summary.notes ?? []).filter((n) => /tax/i.test(n))).toEqual([]);
  for (const row of summary.rows)
    await expect(
      page
        .locator(".estimate-summary dl")
        .first()
        .getByText(row.label, exact)
        .locator("xpath=.."),
    ).toContainText(
      `$${(row.amountMinor / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
    );
  expect(
    (await new AxeBuilder({ page }).exclude("iframe").analyze()).violations,
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
