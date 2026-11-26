import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PDFDocument } from "pdf-lib";
import { signIn } from "./helpers";
import { verifiedManual } from "./proposal-fixtures";
import { turnstileTest } from "./test-env";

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
    page.getByText(/Created immutable|Version 1/).first(),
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
  await expect(preview.getByText(/Investment unavailable/)).toBeVisible();
  await page.getByLabel("Proposal opportunity").selectOption(lead.id);
  await page
    .getByRole("button", {
      name: "Validate contract-ready proposal",
      exact: true,
    })
    .click();
  await expect(
    page.locator(".proposal-studio").getByRole("alert"),
  ).toBeVisible();
  await page
    .getByText("Verified manual source inputs", { exact: true })
    .click();
  await page
    .getByLabel("Manual source reference", { exact: true })
    .fill("Independent fictional verified source packet");
  await page
    .getByLabel(
      "I have verified these records against their documented sources.",
      { exact: true },
    )
    .check();
  await page
    .getByLabel("Manual source records (JSON)", { exact: true })
    .fill(JSON.stringify(verifiedManual()));
  await page
    .getByRole("button", { name: "Generate revised proposal", exact: true })
    .click();
  await expect(
    page.getByText(
      "Created immutable proposal version 2. Nothing has been sent.",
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
  // Separation of duties: the manager who authored and submitted this version cannot approve it.
  await expect(
    page.getByText("Another manager or administrator must approve it."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve exact version", exact: true }),
  ).toHaveCount(0);
  const selfApproval = await page.request.post(
    `/api/proposals/${proposalId}/actions`,
    {
      headers: { Origin: origin },
      data: {
        action: "approve",
        versionId: revised.versionId,
        idempotencyKey: randomUUID(),
      },
    },
  );
  expect(selfApproval.status()).toBe(403);
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await signIn(adminPage, "admin@apex.local");
  const adminApproval = await adminPage.request.post(
    `${origin}/api/proposals/${proposalId}/actions`,
    {
      headers: { Origin: origin },
      data: {
        action: "approve",
        versionId: revised.versionId,
        idempotencyKey: randomUUID(),
      },
    },
  );
  expect(adminApproval.ok()).toBe(true);
  await adminContext.close();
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
    "Exact-version action recorded.",
  );
  expect(
    (
      await customerPage.request.get(`${origin}/api/proposal-review/${token}`)
    ).status(),
  ).toBe(410);
  await page.getByLabel("Proposal version").selectOption(first.versionId);
  await expect(
    page.getByText(
      "Historical snapshot. Approval and sharing actions apply only to the current version.",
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
