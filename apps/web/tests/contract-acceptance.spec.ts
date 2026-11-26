import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { signIn } from "./helpers";
import { verifiedManual } from "./proposal-fixtures";
import { turnstileTest } from "./test-env";

test("a manager records the executed contract and gets exactly one linked job and project", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const origin = testInfo.project.use.baseURL!;
  const id = randomUUID();
  const name = `Fictional Contract ${id.slice(0, 8)}`;
  const intake = await page.request.post("/api/inquiries", {
    headers: { Origin: origin },
    data: {
      submissionId: id,
      name,
      email: `${id}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool and spa",
      details: "Fictional contract acceptance brief",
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
  const post = (path: string, data: unknown) =>
    page.request.post(path, { headers: { Origin: origin }, data });
  const generated = await (
    await post("/api/proposals", {
      opportunityId: lead.id,
      requestedType: "contract-ready",
      idempotencyKey: randomUUID(),
      manual: verifiedManual(),
    })
  ).json();
  expect(generated.readiness).toBe("Ready");
  expect(
    (
      await post(`/api/proposals/${generated.id}/actions`, {
        action: "submit",
        versionId: generated.versionId,
        idempotencyKey: randomUUID(),
      })
    ).ok(),
  ).toBe(true);
  // The submitter cannot approve; the workspace administrator approves in the Studio.
  const selfApproval = await post(`/api/proposals/${generated.id}/actions`, {
    action: "approve",
    versionId: generated.versionId,
    idempotencyKey: randomUUID(),
  });
  expect(selfApproval.status()).toBe(403);
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await signIn(adminPage, "admin@apex.local");
  await adminPage.goto(`/proposal-studio?id=${generated.id}`);
  await adminPage
    .getByRole("button", { name: "Approve exact version", exact: true })
    .click();
  await expect(
    adminPage.getByText("Exact-version action recorded."),
  ).toBeVisible();
  await adminContext.close();

  // The form states exactly what is being accepted before anything is recorded.
  await page.goto(`/proposal-studio?id=${generated.id}`);
  const form = page.getByRole("form", { name: "Record executed contract" });
  await expect(form).toBeVisible();
  await expect(form).toContainText("Version 1");
  await expect(form).toContainText(generated.contentHash.slice(0, 16));
  await expect(form).toContainText("USD 1,430.00");
  await expect(form).toContainText(name);
  await expect(form).toContainText("not a signed");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const studioAccessibility = await new AxeBuilder({ page })
    .exclude("iframe")
    .analyze();
  expect(studioAccessibility.violations).toEqual([]);

  const submit = form.getByRole("button", {
    name: "Record executed contract",
    exact: true,
  });
  await form.getByLabel("Signer name").fill("Fictional Homeowner");
  await form.getByLabel("Executed document reference").fill("Binder 4, tab 2");
  await expect(submit).toBeDisabled();
  await form.getByLabel(/I confirm the executed contract/).check();
  const recording = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/api/proposals/${generated.id}/contract` &&
      response.request().method() === "POST",
  );
  await submit.click();
  const response = await recording;
  expect(response.status()).toBe(201);
  const recorded = await response.json();
  const sent = response.request().postDataJSON();
  await expect(page.getByRole("status")).toContainText(
    `Contract ${recorded.contract.contractNumber} recorded`,
  );
  await expect(form).toHaveCount(0);
  await expect(page.getByText("This version is contracted")).toBeVisible();
  const origin1 = page.locator(".contract-origin");
  await expect(
    origin1.getByRole("link", { name: recorded.contract.contractNumber }),
  ).toBeVisible();
  await expect(origin1).toContainText(recorded.job.jobNumber);
  await expect(
    page.getByRole("button", { name: "Generate revised proposal" }),
  ).toHaveCount(0);

  // A repeat of the same request returns the same job and project, not a second one.
  const repeat = await post(`/api/proposals/${generated.id}/contract`, sent);
  expect(repeat.status()).toBe(200);
  const again = await repeat.json();
  expect(again.replayed).toBe(true);
  expect(again.job.id).toBe(recorded.job.id);
  expect(again.project.id).toBe(recorded.project.id);
  const conflicting = await post(`/api/proposals/${generated.id}/contract`, {
    ...sent,
    idempotencyKey: randomUUID(),
    signerName: "Someone Else",
  });
  expect(conflicting.status()).toBe(409);
  const after = await (await page.request.get("/api/operations")).json();
  expect(
    after.projects.filter(
      (project: { id: string }) => project.id === recorded.project.id,
    ),
  ).toHaveLength(1);
  expect(
    after.projects.filter((project: { name: string }) =>
      project.name.includes(name),
    ),
  ).toHaveLength(1);

  // The project links back to its job, contract and the accepted proposal version.
  await page.goto(`/projects/${recorded.project.id}`);
  const projectOrigin = page.locator(".contract-origin");
  await expect(
    page.getByRole("heading", { name: recorded.project.name, level: 1 }),
  ).toBeVisible();
  await expect(projectOrigin).toContainText(recorded.contract.contractNumber);
  await expect(projectOrigin).toContainText(recorded.job.jobNumber);
  await expect(
    projectOrigin.getByRole("link", { name: "Version 1" }),
  ).toHaveAttribute("href", `/proposal-studio?id=${generated.id}`);

  // The opportunity shows the outcome.
  await page.goto(`/opportunities/${lead.id}`);
  await expect(page.locator(".contract-origin")).toContainText(
    recorded.contract.contractNumber,
  );
  await expect(page.getByText("Won", { exact: true }).first()).toBeVisible();

  // The contract page shows the evidence, the pinned version read-only and change orders.
  await page.goto(`/contracts/${recorded.contract.id}`);
  await expect(
    page.getByRole("heading", {
      name: "Accepted proposal version (read-only)",
    }),
  ).toBeVisible();
  await expect(page.getByText("Fictional Homeowner · Owner")).toBeVisible();
  await expect(page.getByText("Binder 4, tab 2")).toBeVisible();
  await expect(page.getByText(generated.contentHash)).toBeVisible();
  const changeOrder = page.getByRole("form", {
    name: "Propose a change order",
  });
  await page.getByLabel("Title", { exact: true }).fill("Add an attached spa");
  await page
    .getByLabel("What changes")
    .fill("Customer requested an attached spa.");
  await page.getByLabel(/Price change/).fill("2500.50");
  await page.getByLabel("Supporting document reference").fill("Signed CR-1");
  await page.getByRole("button", { name: "Save change order draft" }).click();
  await expect(
    page.getByText("Change order 1: Add an attached spa"),
  ).toBeVisible();
  // The proposer cannot approve their own change order; the administrator approves it.
  await expect(
    page.getByRole("button", { name: "Approve change order 1" }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Another manager or administrator must approve it."),
  ).toBeVisible();
  const approverContext = await browser.newContext();
  const approverPage = await approverContext.newPage();
  await signIn(approverPage, "admin@apex.local");
  await approverPage.goto(`/contracts/${recorded.contract.id}`);
  await approverPage
    .getByRole("button", { name: "Approve change order 1", exact: true })
    .click();
  await expect(approverPage.getByText("USD 3,930.50").first()).toBeVisible();
  await approverContext.close();
  await page.reload();
  await expect(page.getByText("USD 3,930.50").first()).toBeVisible();
  await expect(changeOrder).toHaveCount(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const contractAccessibility = await new AxeBuilder({ page })
    .exclude("iframe")
    .analyze();
  expect(contractAccessibility.violations).toEqual([]);
  // The contract itself is untouched by the approved change order.
  const detail = await (
    await page.request.get(`/api/contracts/${recorded.contract.id}`)
  ).json();
  expect(detail.contract.totalMinor).toBe(143000);
  expect(detail.contract.adjustedTotalMinor).toBe(393050);

  // Members receive no commercial records and see no contract on the project.
  const memberContext = await browser.newContext();
  const memberPage = await memberContext.newPage();
  await signIn(memberPage, "member@apex.local");
  expect(
    (
      await memberPage.request.get(
        `${origin}/api/contracts/${recorded.contract.id}`,
      )
    ).status(),
  ).toBe(403);
  expect(
    (
      await memberPage.request.post(
        `${origin}/api/proposals/${generated.id}/contract`,
        { headers: { Origin: origin }, data: sent },
      )
    ).status(),
  ).toBe(403);
  await memberPage.goto(`/projects/${recorded.project.id}`);
  await expect(
    memberPage.getByRole("heading", { name: recorded.project.name, level: 1 }),
  ).toBeVisible();
  await expect(memberPage.locator(".contract-origin")).toHaveCount(0);
  await memberContext.close();
});
