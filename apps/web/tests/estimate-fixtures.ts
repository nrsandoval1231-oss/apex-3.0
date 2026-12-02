import { randomUUID } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import { signIn } from "./helpers";

/** The row labels of the estimate totals preview, top to bottom. */
export function previewLabels(page: Page) {
  return page
    .locator(".estimate-summary dl")
    .first()
    .locator("dt")
    .allTextContents();
}

/**
 * Builds the same priced estimate as verifiedManual() through the Proposal Studio form,
 * the way staff do: no JSON. Totals: direct 1000.00 + allowance 200.00, 15% fee on both
 * (180.00), tax 50.00 = 1430.00. Leaves the estimate saved.
 */
export async function fillEstimateForm(page: Page) {
  const exact = { exact: true } as const;
  await page.getByLabel("Pool title", exact).fill("Independent rectangle");
  await page
    .getByLabel("Pool description", exact)
    .fill("Fictional measured rectangle");
  await page.getByLabel("Pool length", exact).fill("20");
  await page.getByLabel("Pool width", exact).fill("10");
  await page
    .getByRole("button", { name: "Add a depth section", ...exact })
    .click();
  const section = page.getByRole("group", {
    name: "Depth section 1",
    ...exact,
  });
  await section.getByLabel("Section length", exact).fill("20");
  await section.getByLabel("Start depth", exact).fill("4");
  await section.getByLabel("End depth", exact).fill("4");

  const lines = [
    ["CONFIDENTIAL-SUPPLIER-NAME", "Direct cost", "1000.00"],
    ["Finish allowance", "Allowance", "200.00"],
    ["Verified tax allowance", "Tax", "50.00"],
  ] as const;
  for (const [index, [description, type, price]] of lines.entries()) {
    await page
      .getByRole("button", { name: "Add a cost line", ...exact })
      .click();
    const line = page.getByRole("group", {
      name: `Cost line ${index + 1}`,
      ...exact,
    });
    await line.getByLabel("Description", exact).fill(description);
    await line.getByLabel("Type").selectOption({ label: type });
    await line.getByLabel("Quantity", exact).fill("1");
    await line.getByLabel("Unit", exact).fill("lump sum");
    await line.getByLabel("Price per unit ($)", exact).fill(price);
    if (type === "Allowance")
      await line
        .getByLabel("What this allowance covers", exact)
        .fill("Subject to verified selection");
  }
  await page
    .getByLabel("Price source for all lines", exact)
    .fill("CONFIDENTIAL-QUOTE-FIXTURE");
  await page
    .getByLabel("Prices apply from (all lines)", exact)
    .fill("2020-01-01");
  await page
    .getByLabel("Prices apply until (all lines)", exact)
    .fill("2099-01-01");
  await page
    .getByRole("button", {
      name: "Apply this price source and date to all lines",
      ...exact,
    })
    .click();

  await page.getByLabel("Builder fee percentage", exact).fill("15");
  await page.getByLabel("Direct costs", exact).check();
  await page.getByLabel("Allowances", exact).check();
  await page
    .getByLabel("Fee agreement ID", exact)
    .fill("fixture-contract-terms");
  await page.getByLabel("Fee agreement revision", exact).fill("1");
  await page
    .getByLabel("Where the fee terms are documented", exact)
    .fill("Fictional verified fee agreement");
  await page
    .getByLabel("What the customer sees of the price")
    .selectOption({ label: "A summary of costs, fee and taxes" });
  await page
    .getByLabel("Proposal expires on (optional)", exact)
    .fill("2099-01-01");

  await page
    .getByRole("button", { name: "Add an inclusion", ...exact })
    .click();
  await page
    .getByLabel("Inclusion 1", exact)
    .fill("Scope supplied in independent fixture");
  await page
    .getByRole("button", { name: "Add an exclusion", ...exact })
    .click();
  await page
    .getByLabel("Exclusion 1", exact)
    .fill("No permit approval or construction contract");

  await page.getByRole("button", { name: "Add a material", ...exact }).click();
  const material = page.getByRole("group", { name: "Material 1", ...exact });
  await material.getByLabel("Name", exact).fill("Fictional test finish");
  await material.getByLabel("Category", exact).fill("interior");
  await material.getByLabel("Manufacturer", exact).fill("Fictional supplier");
  await material.getByLabel("SKU", exact).fill("TEST-ONLY");
  await material
    .getByLabel("Description", exact)
    .fill("Explicit nonproduction acceptance fixture");

  await page
    .getByLabel("Where the quantities came from", exact)
    .fill("Independent fictional takeoff sheet");
  for (const label of [
    "I have checked the pool measurements against the plans or site measurements.",
    "I have checked the quantities.",
    "I have checked the prices against their sources.",
    "I have checked the builder fee and the fee agreement terms.",
    "I have checked the material selections (or that none apply).",
  ])
    await page.getByLabel(label, exact).check();

  await expect(
    page.getByText("Estimated total", exact).locator("xpath=.."),
  ).toContainText("$1,430.00");
  // The preview rows are the ones the generated proposal prints (summary disclosure).
  await expect
    .poll(() => previewLabels(page))
    .toEqual([
      "Estimated cost of the work",
      "Estimated APEX fee",
      "Taxes",
      "Estimated total",
    ]);
  await expect(
    page.getByRole("heading", {
      name: "Ready for a contract-ready proposal",
      ...exact,
    }),
  ).toBeVisible();
  // The builder never makes the page scroll sideways at any supported width.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Save estimate", ...exact }).click();
  await expect(page.getByText("Saved · version 1", exact)).toBeVisible();
}

/**
 * A staff-created opportunity with its own customer. Staff creation, not the public form:
 * the form accepts 30 unidentified inquiries an hour, which a full browser run already uses.
 */
export async function createFixtureOpportunity(
  page: Page,
  origin: string,
  name: string,
) {
  const headers = { Origin: origin };
  const customer = await page.request.post("/api/customers", {
    headers,
    data: { name },
  });
  expect(customer.ok()).toBe(true);
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: `${randomUUID()}@example.test`,
      phone: "512-555-0100",
      division: "designer-pools",
      serviceInterest: "Pool proposal",
      details: "Fictional estimate brief",
      source: "website",
      customerId: (await customer.json()).id,
    },
  });
  expect(created.ok()).toBe(true);
  return (await created.json()) as { id: string; version: number };
}

/** A fresh opportunity with a linked site and a proposal made from the CRM page. */
export async function startEstimateProposal(page: Page, origin: string) {
  await signIn(page);
  const lead = await createFixtureOpportunity(
    page,
    origin,
    `Fictional Reticks ${randomUUID().slice(0, 8)}`,
  );
  const operations = await (await page.request.get("/api/operations")).json();
  const linked = await page.request.patch(`/api/opportunities/${lead.id}`, {
    headers: { Origin: origin },
    data: {
      version: lead.version,
      newProperty: {
        street: "12 Fictional Reticks Way",
        city: "Lubbock",
        state: "TX",
        postalCode: "79401",
      },
    },
  });
  expect(linked.ok()).toBe(true);
  await page.goto(`/opportunities/${lead.id}`);
  await page
    .getByRole("button", { name: "Generate Proposal", exact: true })
    .click();
  await expect(page).toHaveURL(/\/proposal-studio\?id=/);
  return {
    leadId: lead.id,
    proposalId: new URL(page.url()).searchParams.get("id")!,
    me: operations.currentUser.id as string,
  };
}

/** Submits, approves (as the administrator) and shares the current version. */
export async function shareCurrentVersion(
  page: Page,
  browser: Browser,
  origin: string,
  proposalId: string,
) {
  const detail = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  const act = (target: Page, data: Record<string, unknown>) =>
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
  const shareResponse = await act(page, {
    action: "share",
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  });
  expect(shareResponse.ok()).toBe(true);
  const { reviewUrl } = (await shareResponse.json()) as { reviewUrl: string };
  const shared = await (
    await page.request.get(`/api/proposals/${proposalId}`)
  ).json();
  expect(shared.shareActive).toBe(true);
  expect(shared.validation.state).toBe("Ready");
  return { ...shared, reviewUrl };
}

/** The homeowner acknowledges the shared version, which accepts it (a private session). */
export async function acknowledgeSharedVersion(
  browser: Browser,
  origin: string,
  reviewUrl: string,
  version: number,
) {
  const context = await browser.newContext();
  try {
    const customerPage = await context.newPage();
    await customerPage.goto(new URL(reviewUrl, origin).href);
    await customerPage
      .getByLabel(new RegExp(`I have reviewed proposal version ${version}`))
      .check();
    await customerPage
      .getByRole("button", { name: "Acknowledge this proposal", exact: true })
      .click();
    await expect(customerPage.getByRole("status")).toContainText(
      "Acknowledgment recorded for this proposal version.",
    );
  } finally {
    await context.close();
  }
}
