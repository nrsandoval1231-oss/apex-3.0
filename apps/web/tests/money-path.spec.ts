import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { verifiedManual } from "./proposal-fixtures";
import { turnstileTest } from "./test-env";

test("money path: accepted proposal becomes an executed contract, a billing schedule and a project invoice request", async ({
  page,
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(180_000);
  const id = randomUUID();
  const name = `Fictional Money Path ${id.slice(0, 8)}`;

  // Public inquiry -> lead/customer, exactly as the proposal acceptance spec.
  const intake = await page.request.post("/api/inquiries", {
    headers: { Origin: origin },
    data: {
      submissionId: id,
      name,
      email: `${id}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool proposal",
      details: "Fictional money path acceptance brief",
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
  // A contract-ready proposal needs a linked project site.
  const linked = await page.request.patch(`/api/opportunities/${lead.id}`, {
    headers: { Origin: origin },
    data: {
      version: lead.version,
      newProperty: {
        street: "10 Fictional Money Path Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
      },
    },
  });
  expect(linked.ok()).toBe(true);

  // Generate the preliminary proposal, then the verified contract-ready revision.
  await page.goto(`/opportunities/${lead.id}`);
  const generationResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/proposals" &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Generate Proposal", exact: true })
    .click();
  expect((await generationResponse).ok()).toBe(true);
  await expect(page).toHaveURL(/\/proposal-studio\?id=/);
  await expect(
    page.getByRole("heading", { name: "Proposal Studio", exact: true }),
  ).toBeVisible();
  const proposalId = new URL(page.url()).searchParams.get("id")!;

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

  // Internal review: the submitter cannot approve the exact version.
  await page
    .getByRole("button", { name: "Submit for internal review", exact: true })
    .click();
  const reviewer = await browser.newPage({
    viewport: page.viewportSize() ?? undefined,
  });
  try {
    await signIn(reviewer, "admin@apex.local");
    await reviewer.goto(`/proposal-studio?id=${proposalId}`);
    await reviewer
      .getByRole("button", { name: "Approve exact version", exact: true })
      .click();
    await expect(
      reviewer.getByLabel("Private review link expires", { exact: true }),
    ).toBeVisible();
  } finally {
    await reviewer.close();
  }

  // The customer acknowledges the exact approved version, which accepts it.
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
  try {
    const customerPage = await privateContext.newPage();
    await customerPage.goto(new URL(reviewUrl, origin).href);
    await expect(
      customerPage
        .getByText(
          /not a signed|not a construction contract|not legally binding|not an electronic signature/i,
        )
        .first(),
    ).toBeVisible();
    await customerPage.getByLabel(/I have reviewed proposal version 2/).check();
    await customerPage
      .getByRole("button", { name: "Acknowledge this proposal", exact: true })
      .click();
    await expect(customerPage.getByRole("status")).toContainText(
      "Acknowledgment recorded for this proposal version.",
    );
  } finally {
    await privateContext.close();
  }

  // Step 2: the accepted proposal now offers contract creation, pinned to it.
  await page.reload();
  const createContract = page.getByRole("button", {
    name: "Create contract",
    exact: true,
  });
  await expect(createContract).toBeVisible();
  await createContract.click();
  await expect(
    page.getByText("Pending signature", { exact: true }),
  ).toBeVisible();
  const contractResponse = await page.request.get(
    `/api/contracts?proposalId=${proposalId}`,
  );
  expect(contractResponse.ok()).toBe(true);
  const contractBody = await contractResponse.json();
  // The list endpoint may return the row directly or under `contract`.
  const contract = contractBody.contract ?? contractBody;
  expect(contract.state).toBe("pending-signature");
  expect(contract.versionId).toBe(revised.versionId);
  await expect(page.getByText("$1,430.00", { exact: true })).toBeVisible();
  // The panel pins and displays the short form of the contract content hash.
  await expect(
    page.locator(`code[title="${contract.contentHash}"]`),
  ).toHaveText(contract.contentHash.slice(0, 12));

  // Step 3: record customer click-acceptance, freezing the executed contract.
  await page
    .getByLabel("Signer name", { exact: true })
    .fill("Fictional Homeowner");
  await page
    .getByLabel("Acceptance method", { exact: true })
    .selectOption("click-accept");
  await page
    .getByLabel("Accepted at (UTC)", { exact: true })
    .fill(new Date().toISOString().slice(0, 16));
  await page
    .getByRole("button", { name: "Record acceptance", exact: true })
    .click();
  // The state badge (the "Executed" term label also exists in the details list).
  await expect(
    page.locator(".badge").getByText("Executed", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Signer evidence", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Immutable record: this executed contract cannot be edited. It can only be voided with a documented reason.",
      { exact: true },
    ),
  ).toBeVisible();

  // Step 4: the default 30/40/30 schedule sums to the contract total.
  await expect(
    page.getByRole("heading", { name: "Billing schedule", exact: true }),
  ).toBeVisible();
  const termRows = page.locator(".billing-schedule-row");
  await expect(termRows).toHaveCount(3);
  await expect(
    termRows.nth(0).getByLabel("Percent", { exact: true }),
  ).toHaveValue("30");
  await expect(
    termRows.nth(1).getByLabel("Percent", { exact: true }),
  ).toHaveValue("40");
  await expect(
    termRows.nth(2).getByLabel("Percent", { exact: true }),
  ).toHaveValue("30");
  const preview = page.getByLabel("Schedule preview");
  await expect(preview.getByText("$429.00", { exact: true })).toHaveCount(2);
  await expect(preview.getByText("$572.00", { exact: true })).toHaveCount(1);
  await page
    .getByRole("button", { name: "Create billing schedule", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Billing schedule created",
      exact: true,
    }),
  ).toBeVisible();
  const createdSchedule = page.locator(
    'section[aria-labelledby="billing-schedule-heading"]',
  );
  await expect(
    createdSchedule.getByText("$429.00", { exact: true }),
  ).toHaveCount(2);
  await expect(
    createdSchedule.getByText("$572.00", { exact: true }),
  ).toHaveCount(1);

  // Step 5: the executed contract minted exactly one job and one project.
  const jobsResponse = await page.request.get(
    `/api/jobs?contractId=${contract.id}`,
  );
  expect(jobsResponse.ok()).toBe(true);
  const jobs = await jobsResponse.json();
  expect(jobs).toHaveLength(1);
  const job = jobs[0];
  expect(job.contractId).toBe(contract.id);
  const projectId = job.project.id as string;
  const projectName = job.project.name as string;

  await page.goto("/projects");
  await page.getByRole("link", { name: projectName, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(
    page.getByRole("heading", {
      name: "Billing and change orders",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "QuickBooks is not connected — invoices are queued, not issued",
      { exact: true },
    ),
  ).toBeVisible();

  const depositRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "Deposit", exact: true }) });
  const progressRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "Progress", exact: true }) });
  const finalRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "Final", exact: true }) });
  await expect(depositRow).toBeVisible();
  await expect(progressRow).toBeVisible();
  await expect(finalRow).toBeVisible();
  // Only the deposit is eligible until substantial completion.
  await expect(
    page.getByRole("button", { name: "Request invoice", exact: true }),
  ).toHaveCount(1);
  await depositRow
    .getByRole("button", { name: "Request invoice", exact: true })
    .click();
  await expect(
    depositRow.getByText("Invoice requested", { exact: true }),
  ).toBeVisible();

  // Step 6: the project-scoped job endpoint returns that single job.
  const projectJobResponse = await page.request.get(
    `/api/jobs?projectId=${projectId}`,
  );
  expect(projectJobResponse.ok()).toBe(true);
  const projectJob = await projectJobResponse.json();
  expect(projectJob.job.contractId).toBe(contract.id);
  expect(projectJob.job.project.id).toBe(projectId);
});
