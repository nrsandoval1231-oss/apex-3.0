import { createHash, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import {
  acknowledgeSharedVersion,
  fillEstimateForm,
  shareCurrentVersion,
  startEstimateProposal,
} from "./estimate-fixtures";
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
      .getByRole("button", { name: "Approve this version", exact: true })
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
  await expect(
    page.locator(".contract-panel").getByText("$1,430.00", { exact: true }),
  ).toBeVisible();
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

test("demo fixes: wet-ink acceptance by choosing the file, a readable project, a won opportunity and change-order errors beside the order", async ({
  page,
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL!;
  test.setTimeout(300_000);
  const exact = { exact: true } as const;
  const shots = process.env.APEX_DEMOFIX_SHOTS;
  const shoot = async (name: string) => {
    if (shots && ["390px", "1440px"].includes(testInfo.project.name))
      await page.screenshot({
        path: `${shots}/${name}-${testInfo.project.name}.png`,
        fullPage: true,
      });
  };
  const clean = async () => {
    expect(
      (await new AxeBuilder({ page }).exclude("iframe").analyze()).violations,
    ).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  };

  // A staff-created opportunity (the public form is rate limited), priced and approved.
  const { leadId, proposalId } = await startEstimateProposal(page, origin);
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
  const shared = await shareCurrentVersion(page, browser, origin, proposalId);
  await acknowledgeSharedVersion(browser, origin, shared.reviewUrl, 2);

  // The contract panel: choose the signed file, never type a digest.
  await page.goto(`/proposal-studio?id=${proposalId}`);
  await page.getByRole("button", { name: "Create contract", ...exact }).click();
  await expect(page.getByText("Pending signature", exact)).toBeVisible();
  await page.getByLabel("Signer name", exact).fill("Fictional Homeowner");
  await page
    .getByLabel("Accepted at (UTC)", exact)
    .fill(new Date().toISOString().slice(0, 16));
  await page
    .getByLabel("Acceptance method", exact)
    .selectOption("wet-ink-upload");
  const record = page.getByRole("button", {
    name: "Record acceptance",
    ...exact,
  });
  await expect(page.getByLabel(/Evidence SHA-256/)).toHaveCount(0);
  // Nothing is said about the missing file until the form is submitted or the input used.
  await expect(
    page.getByText(
      "Choose the signed original so its fingerprint can be recorded.",
    ),
  ).toHaveCount(0);
  await expect(record).toBeEnabled();
  await record.click();
  await expect(
    page.getByText(
      "Choose the signed original so its fingerprint can be recorded.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Keep the signed original; only its fingerprint is recorded. The file is not uploaded or stored.",
    ),
  ).toBeVisible();
  const picker = page.getByLabel(/Signed original/);
  // No usable file: empty, then too large.
  await picker.setInputFiles({
    name: "empty.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(0),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "empty" }),
  ).toBeVisible();
  await picker.setInputFiles({
    name: "huge.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(26 * 1024 * 1024, 1),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "under 25.0 MB" }),
  ).toBeVisible();
  // A real file shows its name and a short fingerprint; a changed file replaces it.
  const first = Buffer.from(`fictional signed original A ${randomUUID()}`);
  const second = Buffer.from(`fictional signed original B ${randomUUID()}`);
  const digestOf = (bytes: Buffer) =>
    createHash("sha256").update(bytes).digest("hex");
  await picker.setInputFiles({
    name: "signed-a.pdf",
    mimeType: "application/pdf",
    buffer: first,
  });
  await expect(page.locator(`code[title="${digestOf(first)}"]`)).toHaveText(
    digestOf(first).slice(0, 12),
  );
  await picker.setInputFiles({
    name: "signed-b.pdf",
    mimeType: "application/pdf",
    buffer: second,
  });
  await expect(page.locator(`code[title="${digestOf(second)}"]`)).toBeVisible();
  await expect(page.locator(`code[title="${digestOf(first)}"]`)).toHaveCount(0);
  await expect(page.getByText("signed-b.pdf")).toBeVisible();
  // Changing the method drops the fingerprint: it belongs to one document and one method.
  await page
    .getByLabel("Acceptance method", exact)
    .selectOption("click-accept");
  await expect(page.getByLabel(/Signed original/)).toHaveCount(0);
  await page
    .getByLabel("Acceptance method", exact)
    .selectOption("wet-ink-upload");
  await expect(page.locator(`code[title="${digestOf(second)}"]`)).toHaveCount(
    0,
  );
  await expect(
    page.getByText(
      "Choose the signed original so its fingerprint can be recorded.",
    ),
  ).toBeVisible();
  await page.getByLabel(/Signed original/).setInputFiles({
    name: "signed-final.pdf",
    mimeType: "application/pdf",
    buffer: second,
  });
  await expect(page.locator(`code[title="${digestOf(second)}"]`)).toBeVisible();
  await clean();
  await shoot("contract-panel");
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      /\/api\/contracts\//.test(new URL(request.url()).pathname),
  );
  await record.click();
  const body = (await sent).postData() ?? "";
  // The fingerprint travels in the field the server expects; the file never does.
  expect(JSON.parse(body)).toMatchObject({
    method: "wet-ink-upload",
    evidenceSha256: digestOf(second),
  });
  expect(body).not.toContain("fictional signed original");
  await expect(
    page.getByRole("heading", { name: "Signer evidence", ...exact }),
  ).toBeVisible();
  await expect(page.locator(`code[title="${digestOf(second)}"]`)).toBeVisible();
  await clean();

  // The project made from the contract has a readable name, the site and its property.
  const contractBody = await (
    await page.request.get(`/api/contracts?proposalId=${proposalId}`)
  ).json();
  const contract = contractBody.contract ?? contractBody;
  const jobs = await (
    await page.request.get(`/api/jobs?contractId=${contract.id}`)
  ).json();
  expect(jobs).toHaveLength(1);
  expect(jobs[0].propertyId).toBeTruthy();
  expect(jobs[0].project.name).toMatch(
    /^Independent rectangle — Fictional Reticks [0-9a-f]{8}$/,
  );
  await page.goto(`/projects/${jobs[0].project.id}`);
  await expect(
    page.getByRole("heading", { name: jobs[0].project.name, ...exact }),
  ).toBeVisible();
  await expect(
    page.getByText("12 Fictional Reticks Way", { exact: false }).first(),
  ).toBeVisible();
  await shoot("project-header");

  // Executing the contract won the opportunity; the history reads in words.
  const opportunity = await (
    await page.request.get(`/api/opportunities/${leadId}`)
  ).json();
  expect(opportunity.lead.stage).toBe("won");
  const followUp = await page.request.patch(`/api/opportunities/${leadId}`, {
    headers: { Origin: origin },
    data: { version: opportunity.lead.version, nextFollowUp: "2026-12-20" },
  });
  expect(followUp.ok()).toBe(true);
  await page.goto(`/opportunities/${leadId}`);
  const activity = page.locator(".crm-activity");
  await expect(
    activity.getByText("Marked won: the customer's contract was executed"),
  ).toBeVisible();
  await expect(activity.getByText("Follow-up", exact).first()).toBeVisible();
  await expect(activity.getByText("Next Follow Up")).toHaveCount(0);
  await expect(activity.getByText("Project site", exact).first()).toBeVisible();
  await expect(
    activity.getByText(/12 Fictional Reticks Way/).first(),
  ).toBeVisible();
  await expect(activity.getByText("Customer", exact).first()).toBeVisible();
  // Ids never show (the fixture's own email address contains one, so it is set aside).
  expect(
    (await activity.innerText()).replace(/\S+@example\.test/g, ""),
  ).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  await clean();

  // The won opportunity links to its proposal (preselected) and its project.
  const related = page.getByRole("region", {
    name: "Related records",
    ...exact,
  });
  await expect(
    related.getByRole("link", { name: "Proposal and contract", ...exact }),
  ).toHaveAttribute("href", `/proposal-studio?id=${proposalId}`);
  await expect(
    related.getByRole("link", { name: /^Project: / }),
  ).toHaveAttribute("href", `/projects/${jobs[0].project.id}`);
  // The project links back to the customer's opportunity and its proposal.
  await page.goto(`/projects/${jobs[0].project.id}`);
  const projectRelated = page.getByRole("region", {
    name: "Related records",
    ...exact,
  });
  await expect(
    projectRelated.getByRole("link", {
      name: "Customer's opportunity",
      ...exact,
    }),
  ).toHaveAttribute("href", `/opportunities/${leadId}`);
  await expect(
    projectRelated.getByRole("link", {
      name: "Proposal and contract",
      ...exact,
    }),
  ).toHaveAttribute("href", `/proposal-studio?id=${proposalId}`);
  // An accepted proposal with an executed contract is read-only in Proposal Studio.
  await page.goto(`/proposal-studio?id=${proposalId}`);
  await expect(
    page.getByText(
      "This proposal was accepted and its contract executed; the estimate is locked.",
      exact,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save estimate", ...exact }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Generate revised proposal", ...exact }),
  ).toBeDisabled();

  // Change orders: a refused action reads beside its order, with plain button names.
  await page.goto(`/projects/${jobs[0].project.id}`);
  await page
    .getByRole("button", { name: "New change order", ...exact })
    .click();
  await page.getByLabel("Reason", exact).fill("Add a fictional spa bench");
  await page.getByLabel("Description", exact).fill("Spa bench");
  await page.getByLabel(/^Amount/).fill("500.00");
  await page
    .getByRole("button", { name: "Create change order", ...exact })
    .click();
  const order = page.locator(".billing-change-order").first();
  await expect(order.getByText("Add a fictional spa bench")).toBeVisible();
  const me = (await (await page.request.get("/api/operations")).json())
    .currentUser.name as string;
  await expect(order).toContainText(`Created by ${me}`);
  await order
    .getByRole("button", { name: /^Send for internal review/ })
    .click();
  await expect(order.getByText("Internal review", exact)).toBeVisible();
  // The creator cannot approve their own order: the refusal appears next to it.
  await order.getByRole("button", { name: /^Approve/ }).click();
  await expect(order.getByRole("alert")).toBeVisible();
  await expect(page.locator(".billing-panel > .billing-error")).toHaveText("");
  await shoot("change-order");
  // Rejecting asks first; keeping it cancels the move.
  await order.getByRole("button", { name: /^Reject/ }).click();
  await expect(
    order.getByRole("group", { name: /Confirm: Reject/ }),
  ).toBeVisible();
  await expect(
    order.getByText("Reject change order #1? This cannot be undone."),
  ).toBeVisible();
  // Focus moves to the safe choice, and returns to the trigger when it is kept.
  await expect(
    order.getByRole("button", { name: "Keep it", ...exact }),
  ).toBeFocused();
  await order.getByRole("button", { name: "Keep it", ...exact }).click();
  await expect(order.getByText("Internal review", exact)).toBeVisible();
  await expect(order.getByRole("button", { name: /^Reject/ })).toBeFocused();
  // Confirming goes through: the order is rejected and no further move is offered.
  await order.getByRole("button", { name: /^Reject/ }).click();
  await order.getByRole("button", { name: "Yes, reject", ...exact }).click();
  await expect(order.getByText("Rejected", exact)).toBeVisible();
  // Focus stays on the order instead of falling back to the top of the page.
  await expect(order).toBeFocused();
  await expect(order.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  // An administrator may approve their own change order; the page says so and records it.
  const adminPage = await browser.newPage();
  try {
    await signIn(adminPage, "admin@apex.local");
    const adminName = (
      await (await adminPage.request.get("/api/operations")).json()
    ).currentUser.name as string;
    await adminPage.goto(`/projects/${jobs[0].project.id}`);
    await adminPage
      .getByRole("button", { name: "New change order", ...exact })
      .click();
    await adminPage
      .getByLabel("Reason", exact)
      .fill("Add a fictional fire bowl");
    await adminPage.getByLabel("Description", exact).fill("Fire bowl");
    await adminPage.getByLabel(/^Amount/).fill("250.00");
    await adminPage
      .getByRole("button", { name: "Create change order", ...exact })
      .click();
    const own = adminPage
      .locator(".billing-change-order")
      .filter({ hasText: "Add a fictional fire bowl" });
    await expect(own).toContainText(`Created by ${adminName}`);
    await own
      .getByRole("button", { name: /^Send for internal review/ })
      .click();
    await expect(own.getByText("Internal review", exact)).toBeVisible();
    await expect(
      own.getByText(
        "This change order is yours; approving it is recorded as an administrator self-approval.",
      ),
    ).toBeVisible();
    await own.getByRole("button", { name: /^Approve/ }).click();
    await expect(own.getByText("Approved", exact)).toBeVisible();
    await expect(own).toContainText(
      `Approved by ${adminName} (administrator self-approval)`,
    );
    // The customer's acceptance is typed in the page, not a browser prompt.
    await own
      .getByRole("button", { name: /^Record customer acceptance/ })
      .click();
    const acceptedAs = own.getByLabel("Customer name as accepted", exact);
    await expect(acceptedAs).toBeFocused();
    await own.getByRole("button", { name: "Confirm", ...exact }).click();
    await expect(acceptedAs).toHaveAttribute("aria-invalid", "true");
    await expect(
      own.getByText("Enter the customer name as accepted."),
    ).toBeVisible();
    // Escape cancels the form and returns to the button.
    await acceptedAs.press("Escape");
    await expect(acceptedAs).toHaveCount(0);
    await expect(
      own.getByRole("button", { name: /^Record customer acceptance/ }),
    ).toBeFocused();
    await own
      .getByRole("button", { name: /^Record customer acceptance/ })
      .click();
    await own
      .getByLabel("Customer name as accepted", exact)
      .fill("Pat Customer");
    await own.getByRole("button", { name: "Confirm", ...exact }).click();
    await expect(own.getByText("Customer accepted", exact)).toBeVisible();
    await expect(own).toBeFocused();
  } finally {
    await adminPage.close();
  }
  const revised = page.getByText(/Revised contract total:/);
  await expect(revised).toContainText("$");
  await expect(revised).not.toContainText("+");
  await clean();
});
