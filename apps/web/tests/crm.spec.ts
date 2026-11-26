import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers";
import type { CrmSnapshot } from "../lib/crm";
import { localDateKey } from "../lib/local-date";

test.use({ actionTimeout: 10_000 });

const origin = "http://127.0.0.1:3100";
const headers = { Origin: origin };
async function snapshot(
  page: Page,
): Promise<{ projects: { id: string }[]; crm: CrmSnapshot }> {
  const response = await page.request.get("/api/operations");
  expect(response.ok()).toBe(true);
  return response.json();
}

// These are fictional acceptance records in the disposable local fixture database.
test("public division inquiries persist once with provenance and become actionable CRM follow-ups", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const suffix = `${info.project.name}-${Date.now()}`;
  // The browser shares this process's time zone; use its local calendar day.
  const today = localDateKey();
  const staffContext = await browser.newContext({ baseURL: origin });
  let projectIds: string[];
  try {
    const staff = await staffContext.newPage();
    await signIn(staff);
    projectIds = (await snapshot(staff)).projects
      .map((project) => project.id)
      .sort();
  } finally {
    await staffContext.close();
  }
  const submitted: {
    name: string;
    division: string;
    submissionId: string;
    landingPage: string;
  }[] = [];
  for (const division of [
    "designer-pools",
    "concrete-coating",
    "design-renovation",
  ]) {
    const name = `Fictional ${division} ${suffix}`;
    await page.goto(
      `/contact?division=${division}&utm_source=instagram&utm_medium=paid-social&utm_campaign=fictional-acceptance`,
    );
    await page.getByLabel("Your name", { exact: true }).fill(name);
    await page
      .getByLabel("Email address", { exact: true })
      .fill(`fictional-${division}-${Date.now()}@example.com`);
    await page
      .getByLabel("Phone number", { exact: false })
      .fill("512-555-0100");
    await page
      .getByLabel("Tell us about your project", { exact: true })
      .fill(
        "Fictional acceptance project: a family outdoor space consultation.",
      );
    await page
      .getByLabel("Service interest", { exact: true })
      .fill("Consultation");
    await page.getByRole("checkbox").check();
    // Submit stays disabled until the external security check issues a token;
    // wait for it, so the request timeout below measures only the submission.
    await expect(page.getByText("Security check complete.")).toBeVisible({
      timeout: 30_000,
    });
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/inquiries") && r.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Submit inquiry", exact: true }).click(),
    ]);
    expect(response.ok()).toBe(true);
    const receipt = { received: true };
    await expect(page.getByRole("status")).toContainText(/received|sent/i);
    const payload = response.request().postDataJSON();
    submitted.push({
      name,
      division,
      submissionId: payload.submissionId,
      landingPage: payload.landingPage,
    });
    // A browser/network retry must acknowledge the same receipt, without another lead.
    const retried = await page.request.post("/api/inquiries", {
      headers,
      data: payload,
    });
    expect(retried.ok()).toBe(true);
    expect(await retried.json()).toEqual(receipt);
    if (
      division === "designer-pools" &&
      [390, 1440].includes(info.project.use.viewport!.width)
    ) {
      await page.getByRole("heading", { level: 1 }).click();
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await page.screenshot({
        path: `tests/screenshots/crm-public-receipt-${info.project.name}.png`,
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  await signIn(page);
  const before = await snapshot(page);
  expect(before.projects.map((project) => project.id).sort()).toEqual(
    projectIds,
  );
  for (const inquiry of submitted) {
    const matches = before.crm.leads.filter(
      (lead) => lead.name === inquiry.name,
    );
    expect(matches).toHaveLength(1);
    const lead = matches[0];
    expect(lead.division).toBe(inquiry.division);
    expect(lead.source).toBe("instagram");
    const envelopes = before.crm.inquiries.filter(
      (item) => item.leadId === lead.id,
    );
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].payload).toMatchObject({
      submissionId: inquiry.submissionId,
      landingPage: inquiry.landingPage,
      attribution: {
        utm_source: "instagram",
        utm_medium: "paid-social",
        utm_campaign: "fictional-acceptance",
      },
    });
  }
  for (const submission of submitted) {
    const lead = before.crm.leads.find(
      (item) => item.name === submission.name,
    )!;
    const navigation = page.getByRole("navigation", {
      name:
        info.project.use.viewport!.width <= 1000
          ? "Mobile primary navigation"
          : "Primary navigation",
      exact: true,
    });
    await navigation
      .getByRole("link", { name: "Opportunities", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Opportunities", exact: true }),
    ).toBeVisible();

    await page
      .getByLabel("Search opportunities", { exact: true })
      .fill(lead.name);
    await expect(
      page
        .getByRole("list", { name: "Opportunities", exact: true })
        .getByRole("listitem"),
    ).toHaveCount(1);
    await page.getByRole("link", { name: lead.name, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: lead.name, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("combobox", { name: "Owner", exact: true })
      .selectOption({ label: "Fixture Manager" });
    await expect(
      page.getByRole("combobox", { name: "Owner", exact: true }),
    ).toHaveValue("dev-manager");
    await page.getByLabel("Next follow-up", { exact: true }).fill(today);
    await expect(
      page.getByRole("combobox", { name: "Owner", exact: true }),
    ).toHaveValue("dev-manager");
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Changes saved.");
    await page.goto("/today");
    await expect(
      page.getByRole("link", {
        name: `Follow up today: ${lead.name}`,
        exact: true,
      }),
    ).toBeVisible();

    await page
      .getByRole("link", { name: `Follow up today: ${lead.name}`, exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Stage", exact: true })
      .selectOption("contacted");
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Changes saved.");
    await page
      .getByLabel("Add a note", { exact: true })
      .fill("Fictional follow-up: consultation requested by email.");
    await page.getByRole("button", { name: "Add note", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Note added." }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText("Fictional follow-up: consultation requested by email.", {
        exact: true,
      }),
    ).toBeVisible();
    const after = await snapshot(page);
    expect(after.crm.leads.find((item) => item.id === lead.id)).toMatchObject({
      ownerId: "dev-manager",
      nextFollowUp: today,
      stage: "contacted",
      source: lead.source,
    });
    expect(after.crm.inquiries.find((item) => item.leadId === lead.id)).toEqual(
      before.crm.inquiries.find((item) => item.leadId === lead.id),
    );
    expect(
      after.crm.activities.filter((item) => item.leadId === lead.id).length,
    ).toBeGreaterThan(
      before.crm.activities.filter((item) => item.leadId === lead.id).length,
    );
    expect(after.projects.map((project) => project.id).sort()).toEqual(
      projectIds,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  if ([390, 1440].includes(info.project.use.viewport!.width)) {
    const target = before.crm.leads.find(
      (lead) => lead.name === submitted[0].name,
    )!;
    async function capture(name: string) {
      await page.getByRole("heading", { level: 1 }).click();
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
      await page.screenshot({
        path: `tests/screenshots/crm-${name}-${info.project.name}.png`,
        fullPage: true,
        animations: "disabled",
      });
    }
    await page.goto(`/opportunities/${target.id}`);
    await expect(
      page.getByRole("heading", { name: target.name, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Owner", exact: true }),
    ).toHaveValue("dev-manager");
    await expect(
      page.getByRole("combobox", { name: "Stage", exact: true }),
    ).toHaveValue("contacted");
    await capture("opportunity");
    await page.goto("/today");
    await expect(
      page.getByRole("heading", { name: "Today", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: `Follow up today: ${target.name}`,
        exact: true,
      }),
    ).toBeVisible();
    await capture("today");
    await page.goto("/opportunities");
    await expect(
      page.getByRole("heading", { name: "Opportunities", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("searchbox", { name: "Search opportunities", exact: true })
      .fill(suffix);
    await expect(
      page
        .getByRole("list", { name: "Opportunities", exact: true })
        .getByRole("listitem"),
    ).toHaveCount(3);
    await capture("opportunities");
  }
});

test("CRM mutation denies members and foreign tenant records", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  await signIn(page);
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name: `Fictional isolation ${info.project.name}-${randomUUID()}`,
      email: "fictional-isolation@example.com",
      division: "designer-pools",
      details: "Fictional authorization fixture",
    },
  });
  expect(created.ok()).toBe(true);
  const lead = await created.json();
  for (const email of ["member@apex.local", "outsider@apex.local"]) {
    const context = await browser.newContext({ baseURL: origin });
    try {
      const other = await context.newPage();
      await signIn(other, email);
      const mutation = await other.request.patch(
        `/api/opportunities/${lead.id}`,
        { headers, data: { version: lead.version, stage: "won" } },
      );
      expect(mutation.status()).toBe(email.startsWith("member") ? 403 : 404);
      if (email.startsWith("member")) {
        expect((await snapshot(other)).crm).toBeNull();
        expect((await other.request.get("/api/opportunities")).status()).toBe(
          403,
        );
        await expect(
          other
            .getByRole("navigation")
            .getByRole("link", { name: "Opportunities", exact: true }),
        ).toHaveCount(0);
        await other.goto("/opportunities");
        await expect(
          other.getByRole("button", { name: "Add opportunity", exact: true }),
        ).toHaveCount(0);
        const denied = await other.request.post("/api/opportunities", {
          headers,
          data: {
            name: "Denied fictional lead",
            email: "denied@example.com",
            division: "designer-pools",
            details: "Denied",
          },
        });
        expect(denied.status()).toBe(403);
      } else {
        expect(
          (await other.request.get(`/api/opportunities/${lead.id}`)).status(),
        ).toBe(404);
        const isolated = await snapshot(other);
        expect(isolated.crm.leads.some((item) => item.id === lead.id)).toBe(
          false,
        );
        expect(
          isolated.crm.activities.some((item) => item.leadId === lead.id),
        ).toBe(false);
        expect(
          isolated.crm.inquiries.some((item) => item.leadId === lead.id),
        ).toBe(false);
      }
    } finally {
      await context.close();
    }
  }
  expect(
    (await snapshot(page)).crm.leads.find((item) => item.id === lead.id),
  ).toMatchObject({ stage: "new", version: lead.version });
});

test("pending opportunity saves and notes preserve edits by disabling their submitted fields", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await signIn(page);
  const name = `Fictional pending save ${info.project.name}-${randomUUID()}`;
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: "fictional-pending@example.com",
      division: "concrete-coating",
      details: "Initial fictional consultation",
    },
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  await page.goto(`/opportunities/${id}`);

  async function holdSave(
    action: () => Promise<void>,
    assertPending: () => Promise<void>,
  ) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let intercepted!: () => void;
    const received = new Promise<void>((resolve) => {
      intercepted = resolve;
    });
    const routeUrl = `**/api/opportunities/${id}`;
    await page.route(routeUrl, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      intercepted();
      await released;
      await route.continue();
    });
    try {
      await action();
      await received;
      await assertPending();
    } finally {
      release();
    }
    await expect(
      page.getByRole("button", { name: /Saving…|Adding…/ }),
    ).toHaveCount(0);
    await page.unroute(routeUrl);
  }

  await page
    .getByRole("textbox", { name: "Inquiry details", exact: true })
    .fill("First fictional detail edit");
  await holdSave(
    () =>
      page.getByRole("button", { name: "Save changes", exact: true }).click(),
    async () => {
      for (const label of [
        "Name",
        "Email",
        "Inquiry details",
        "Owner",
        "Next follow-up",
        "Stage",
      ]) {
        await expect(
          ["Owner", "Stage"].includes(label)
            ? page.getByRole("combobox", { name: label, exact: true })
            : label === "Inquiry details"
              ? page.getByRole("textbox", { name: label, exact: true })
              : page.getByLabel(label, { exact: true }),
        ).toBeDisabled();
      }
    },
  );
  await expect(page.getByRole("status")).toContainText("Changes saved.");
  await expect(
    page.getByRole("textbox", { name: "Inquiry details", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("textbox", { name: "Inquiry details", exact: true })
    .fill("Second fictional detail edit after the save");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await snapshot(page)).crm.leads.find((lead) => lead.id === id)
          ?.details,
    )
    .toBe("Second fictional detail edit after the save");

  const note = "Fictional conversation: schedule a coating consultation.";
  await page.getByLabel("Add a note", { exact: true }).fill(note);
  await holdSave(
    () => page.getByRole("button", { name: "Add note", exact: true }).click(),
    async () => {
      await expect(
        page.getByLabel("Add a note", { exact: true }),
      ).toBeDisabled();
    },
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Note added." }),
  ).toBeVisible();
  await expect(page.getByLabel("Add a note", { exact: true })).toBeEnabled();
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Inquiry details", exact: true }),
  ).toHaveValue("Second fictional detail edit after the save");
  await expect(page.getByText(note, { exact: true })).toHaveCount(1);
});

test("an opportunity note waits for a pending local save and uses its returned version", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await signIn(page);
  const name = `Fictional queued note ${info.project.name}-${randomUUID()}`;
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: "fictional-queued-note@example.com",
      division: "concrete-coating",
      details: "Initial fictional consultation",
    },
  });
  expect(created.ok()).toBe(true);
  const { id, version } = await created.json();
  await page.goto(`/opportunities/${id}`);

  let releaseFirst!: () => void;
  const firstReleased = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let markFirstReceived!: () => void;
  const firstReceived = new Promise<void>((resolve) => {
    markFirstReceived = resolve;
  });
  const requests: { details?: string; note?: string; version: number }[] = [];
  await page.route(`**/api/opportunities/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      markFirstReceived();
      await firstReleased;
    }
    return route.continue();
  });

  try {
    await page
      .getByRole("textbox", { name: "Inquiry details", exact: true })
      .fill("Updated fictional consultation");
    const detailsResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH" &&
        response.request().postDataJSON().details ===
          "Updated fictional consultation",
    );
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await firstReceived;
    expect(requests).toEqual([
      { details: "Updated fictional consultation", version },
    ]);

    const note = "Fictional note queued behind the detail save.";
    await page.getByLabel("Add a note", { exact: true }).fill(note);
    const noteResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH" &&
        response.request().postDataJSON().note === note,
    );
    const noteClick = page
      .getByRole("button", { name: "Add note", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Adding…", exact: true }),
    ).toBeVisible();
    expect(requests).toHaveLength(1);

    releaseFirst();
    await noteClick;
    const [detailsSaved, noteSaved] = await Promise.all([
      detailsResponse,
      noteResponse,
    ]);
    expect(detailsSaved.ok()).toBe(true);
    expect(noteSaved.ok()).toBe(true);
    expect(requests).toEqual([
      { details: "Updated fictional consultation", version },
      { note, version: version + 1 },
    ]);
    await expect(
      page.locator(".crm-detail-grid > div > .crm-section").getByRole("status"),
    ).toContainText("Note added.");
    await page.reload();
    await expect(
      page.getByRole("textbox", { name: "Inquiry details", exact: true }),
    ).toHaveValue("Updated fictional consultation");
    await expect(page.getByText(note, { exact: true })).toHaveCount(1);
  } finally {
    releaseFirst();
    await page.unroute(`**/api/opportunities/${id}`);
  }
});

test("a queued dirty draft keeps its local version lineage across an external write", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await signIn(page);
  const name = `Fictional queued stale draft ${info.project.name}-${randomUUID()}`;
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: "fictional-queued-stale@example.com",
      division: "concrete-coating",
      details: "Initial fictional consultation",
    },
  });
  expect(created.ok()).toBe(true);
  const { id, version } = await created.json();
  await page.goto(`/opportunities/${id}`);

  const note = "Fictional local write before the queued draft.";
  let releaseNoteResponse!: () => void;
  const noteResponseReleased = new Promise<void>((resolve) => {
    releaseNoteResponse = resolve;
  });
  let markNoteCommitted!: () => void;
  const noteCommitted = new Promise<void>((resolve) => {
    markNoteCommitted = resolve;
  });
  let noteStatus = 0;
  await page.route(`**/api/opportunities/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    if (route.request().postDataJSON().note === note) {
      const upstream = await route.fetch();
      noteStatus = upstream.status();
      markNoteCommitted();
      await noteResponseReleased;
      return route.fulfill({ response: upstream });
    }
    return route.continue();
  });

  try {
    const noteResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH" &&
        response.request().postDataJSON().note === note,
    );
    const noteClick = page
      .getByLabel("Add a note", { exact: true })
      .fill(note)
      .then(() =>
        page.getByRole("button", { name: "Add note", exact: true }).click(),
      );
    await noteCommitted;
    expect(noteStatus).toBe(200);

    const draft = "My queued fictional detail draft.";
    await page
      .getByRole("textbox", { name: "Inquiry details", exact: true })
      .fill(draft);
    const draftResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH" &&
        response.request().postDataJSON().details === draft,
    );
    const draftClick = page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Saving…", exact: true }),
    ).toBeVisible();

    const external = await page.request.patch(`/api/opportunities/${id}`, {
      headers,
      data: {
        version: version + 1,
        details: "Coworker fictional update wins",
      },
    });
    expect(external.ok()).toBe(true);

    releaseNoteResponse();
    await Promise.all([noteClick, draftClick]);
    const [savedNote, conflictedDraft] = await Promise.all([
      noteResponse,
      draftResponse,
    ]);
    expect(savedNote.ok()).toBe(true);
    expect(savedNote.request().postDataJSON()).toEqual({ note, version });
    expect(conflictedDraft.status()).toBe(409);
    expect(conflictedDraft.request().postDataJSON()).toEqual({
      details: draft,
      version: version + 1,
    });
    await expect(
      page.getByRole("textbox", { name: "Inquiry details", exact: true }),
    ).toHaveValue(draft);
    await expect(
      page
        .locator(".crm-detail-grid > .crm-section")
        .getByRole("alert")
        .filter({
          hasText: "This opportunity changed. Refresh before saving.",
        }),
    ).toBeVisible();
    const persisted = (await snapshot(page)).crm.leads.find(
      (lead) => lead.id === id,
    );
    expect(persisted?.details).toBe("Coworker fictional update wins");
    await expect(page.getByText(note, { exact: true })).toHaveCount(1);
  } finally {
    releaseNoteResponse();
    await page.unroute(`**/api/opportunities/${id}`);
  }
});

test("an externally stale note keeps its draft until an authorized refresh", async ({
  page,
}, info) => {
  await signIn(page);
  const name = `Fictional stale note ${info.project.name}-${randomUUID()}`;
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: "fictional-stale-note@example.com",
      division: "concrete-coating",
      details: "Initial fictional consultation",
    },
  });
  expect(created.ok()).toBe(true);
  const { id, version } = await created.json();
  await page.goto(`/opportunities/${id}`);
  const note = "Keep this fictional note until the opportunity is refreshed.";
  const noteField = page.getByLabel("Add a note", { exact: true });
  await noteField.fill(note);

  const concurrent = await page.request.patch(`/api/opportunities/${id}`, {
    headers,
    data: { version, details: "Coworker fictional update" },
  });
  expect(concurrent.ok()).toBe(true);

  const [conflict] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH",
    ),
    page.getByRole("button", { name: "Add note", exact: true }).click(),
  ]);
  expect(conflict.status()).toBe(409);
  expect(conflict.request().postDataJSON()).toEqual({ note, version });
  await expect(noteField).toHaveValue(note);
  await expect(page.getByRole("status")).toContainText(
    "This opportunity changed. Refresh before saving.",
  );

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("This opportunity changed since you opened it.", {
      exact: false,
    }),
  ).toBeVisible();
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH",
    ),
    page.getByRole("button", { name: "Add note", exact: true }).click(),
  ]);
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toEqual({
    note,
    version: version + 1,
  });
  await expect(page.getByLabel("Add a note", { exact: true })).toHaveValue("");
  await expect(page.getByRole("status")).toContainText("Note added.");
  await page.reload();
  await expect(page.getByText(note, { exact: true })).toHaveCount(1);
});

test("stale opportunity edits preserve the draft until an explicit reload", async ({
  page,
}, info) => {
  await signIn(page);
  const name = `Fictional stale editor ${info.project.name}-${randomUUID()}`;
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: "stale-editor@example.com",
      division: "designer-pools",
      details: "Original fictional detail",
      source: "instagram",
    },
  });
  expect(created.ok()).toBe(true);
  const { id, version } = await created.json();
  await page.goto(`/opportunities/${id}`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const details = page.getByRole("textbox", {
    name: "Inquiry details",
    exact: true,
  });
  await details.fill("Unsaved local fictional draft");
  // Another editor commits while this form retains its original baseline.
  const concurrent = await page.request.patch(`/api/opportunities/${id}`, {
    headers,
    data: { version, details: "Coworker fictional detail" },
  });
  expect(concurrent.ok()).toBe(true);
  const [conflict] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH",
    ),
    page.getByRole("button", { name: "Save changes", exact: true }).click(),
  ]);
  expect(conflict.status()).toBe(409);
  await expect(details).toHaveValue("Unsaved local fictional draft");
  // Refreshing the snapshot exposes the conflict without discarding the draft.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("This opportunity changed since you opened it.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(details).toHaveValue("Unsaved local fictional draft");
  await expect(
    page.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Reload latest details", exact: true })
    .first()
    .click();
  await expect(details).toHaveValue("Coworker fictional detail");
  await page.getByLabel("Email", { exact: true }).fill("CHANGED@example.com");
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/opportunities/${id}`) &&
        response.request().method() === "PATCH",
    ),
    page.getByRole("button", { name: "Save changes", exact: true }).click(),
  ]);
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toEqual({
    email: "changed@example.com",
    version: version + 1,
  });
  await expect(page.getByRole("status")).toContainText("Changes saved.");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(
    "changed@example.com",
  );
  const final = (await snapshot(page)).crm.leads.find(
    (lead) => lead.id === id,
  )!;
  expect(final).toMatchObject({
    email: "changed@example.com",
    details: "Coworker fictional detail",
    source: "instagram",
  });
});

test("closed opportunities are found by server search and open on their own page", async ({
  page,
}, info) => {
  await signIn(page);
  const name = `Closed search ${info.project.name}-${randomUUID().slice(0, 8)}`;
  const created = await page.request.post("/api/opportunities", {
    headers,
    data: {
      name,
      email: "closed-search@example.com",
      division: "designer-pools",
      details: "Fictional closed-lead fixture",
    },
  });
  expect(created.ok()).toBe(true);
  const lead = await created.json();
  const won = await page.request.patch(`/api/opportunities/${lead.id}`, {
    headers,
    data: { version: lead.version, stage: "won" },
  });
  expect(won.ok()).toBe(true);
  await page.goto("/opportunities");
  const row = page.getByRole("listitem").filter({ hasText: name });
  // The won lead is not part of the open pipeline the Active view shows.
  await page.getByLabel("Search opportunities").fill(name);
  await expect(row).toHaveCount(0);
  // All opportunities searches the server, closed leads included.
  const [search] = await Promise.all([
    page.waitForRequest(
      (r) =>
        r.url().includes("/api/opportunities?") &&
        new URL(r.url()).searchParams.get("q") === name,
    ),
    page
      .getByRole("button", { name: "All opportunities", exact: true })
      .click(),
  ]);
  expect(new URL(search.url()).searchParams.get("view")).toBe("all");
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Won", { exact: true })).toBeVisible();
  // A lead created while All opportunities is open appears without changing
  // any filter (its name contains the current search term).
  const added = `${name} follow-up`;
  await page
    .getByRole("button", { name: "Add opportunity", exact: true })
    .click();
  const form = page
    .locator(".crm-section")
    .filter({ hasText: "New opportunity" });
  await form.getByLabel("Name", { exact: true }).fill(added);
  await form
    .getByLabel("Email", { exact: true })
    .fill("closed-follow-up@example.com");
  await form.getByLabel("Inquiry details").fill("Fictional follow-up fixture");
  await form
    .getByRole("button", { name: "Create opportunity", exact: true })
    .click();
  await expect(
    page.getByRole("listitem").filter({ hasText: added }),
  ).toHaveCount(1);
  // Its page loads the lead directly, and a note added there shows at once.
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.getByLabel("Add a note").fill("Closed-lead follow-up recorded");
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await expect(page.getByText("Note added.")).toBeVisible();
  await expect(
    page.getByText("Closed-lead follow-up recorded").first(),
  ).toBeVisible();
});
