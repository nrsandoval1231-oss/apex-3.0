import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { localDateKey } from "../lib/local-date";
import { mkdirSync } from "node:fs";

test("marketing studio persists campaign creative through review and schedule", async ({
  page,
  browser,
}, info) => {
  const suffix = `Studio ${info.project.name} ${Date.now()}`;
  await signIn(page);
  await page.goto("/marketing-studio");
  await expect(
    page.getByRole("heading", { name: "Marketing Studio" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /New campaign/ })
    .first()
    .click();
  await page.getByLabel("Campaign name").fill(`${suffix} campaign`);
  await page
    .getByLabel("Objective")
    .fill("Showcase thoughtful backyard design.");
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page.getByRole("status")).toContainText("Saved");

  await page.getByRole("button", { name: /Create content/ }).click();
  await page.getByLabel("Content title").fill(`${suffix} content`);
  await page
    .getByLabel("Campaign")
    .selectOption({ label: `${suffix} campaign` });
  await page.getByLabel("Headline").fill("A calm place to come home to");
  await page
    .getByLabel("Caption")
    .fill("Designed for slow mornings and long evenings.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(
    page.getByRole("heading", { name: `${suffix} content` }),
  ).toBeVisible();
  const contentRow = page
    .locator(".studio-record")
    .filter({ hasText: `${suffix} content` });
  await contentRow.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Headline").fill("A considered place to come home to");
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(
    contentRow.getByText("A considered place to come home to", { exact: true }),
  ).toBeVisible();

  // Review and scheduling use in-page dialogs; a native browser dialog fails the test.
  const nativeDialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    nativeDialogs.push(dialog.message());
    await dialog.dismiss();
  });

  await contentRow.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(
    contentRow.getByText("in review", { exact: true }),
  ).toBeVisible();
  await contentRow
    .getByRole("button", { name: "Request changes", exact: true })
    .click();
  const review = page.getByRole("dialog", { name: "Request changes" });
  await expect(review).toBeVisible();
  await review.getByRole("button", { name: "Send back for changes" }).click();
  await expect(review.getByRole("alert")).toHaveText(
    "Enter the changes this content needs.",
  );
  await review
    .getByLabel("Reason for requesting changes")
    .fill("Use the approved twilight photography.");
  await review.getByRole("button", { name: "Send back for changes" }).click();
  await expect(review).toHaveCount(0);
  await expect(contentRow.getByText("rejected", { exact: true })).toBeVisible();
  await contentRow
    .getByRole("button", { name: "Resubmit", exact: true })
    .click();
  await expect(
    contentRow.getByText("in review", { exact: true }),
  ).toBeVisible();
  // Separation of duties: the author cannot approve their own revision.
  const ownApprove = contentRow.getByRole("button", {
    name: "Approve",
    exact: true,
  });
  await expect(ownApprove).toBeDisabled();
  await expect(ownApprove).toHaveAccessibleDescription(
    "You wrote this revision, so another manager or administrator must approve it.",
  );
  // A second reviewer (the workspace administrator) approves it.
  const reviewer = await browser.newPage({
    viewport: page.viewportSize() ?? undefined,
  });
  try {
    await signIn(reviewer, "admin@apex.local");
    await reviewer.goto("/marketing-studio");
    await reviewer.getByRole("tab", { name: "Approval queue" }).click();
    const reviewerRow = reviewer
      .locator(".studio-record")
      .filter({ hasText: `${suffix} content` });
    const approve = reviewerRow.getByRole("button", {
      name: "Approve",
      exact: true,
    });
    await expect(approve).toBeEnabled();
    await approve.click();
    // Approved content leaves the approval queue.
    await expect(reviewerRow).toHaveCount(0);
  } finally {
    await reviewer.close();
  }
  // The author's studio shows the approval once it reloads.
  await page.reload();
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(contentRow.getByText("approved", { exact: true })).toBeVisible();

  await contentRow
    .getByRole("button", { name: "Schedule", exact: true })
    .click();
  const schedule = page.getByRole("dialog", { name: "Schedule content" });
  await expect(schedule).toBeVisible();
  await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(schedule.getByRole("alert")).toHaveText(
    "Choose a valid date and time.",
  );
  const yesterday = new Date(Date.now() - 86_400_000);
  await schedule
    .getByLabel("Date and time")
    .fill(`${localDateKey(yesterday)}T10:00`);
  await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(schedule.getByRole("alert")).toHaveText(
    "Choose a date and time in the future.",
  );
  const tomorrow = new Date(Date.now() + 86_400_000);
  const tomorrowLocal = `${localDateKey(tomorrow)}T10:30`;
  await schedule.getByLabel("Date and time").fill(tomorrowLocal);
  await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(schedule.getByRole("alert")).toHaveText("Choose a channel.");
  await expect(schedule.getByLabel("Channel").locator("option")).toHaveText([
    "Choose a channel",
    "Instagram",
    "Facebook",
  ]);
  await schedule.getByLabel("Channel").selectOption("instagram");
  const [scheduled] = await Promise.all([
    page.waitForRequest(
      (request) =>
        request.url().endsWith("/api/marketing") &&
        request.method() === "POST" &&
        request.postDataJSON()?.action === "scheduleContent",
    ),
    schedule.getByRole("button", { name: "Schedule", exact: true }).click(),
  ]);
  // The local wall-clock time is sent as the matching ISO instant.
  expect(scheduled.postDataJSON()).toMatchObject({
    channel: "instagram",
    scheduledAt: new Date(tomorrowLocal).toISOString(),
  });
  await expect(schedule).toHaveCount(0);
  await expect(
    contentRow.getByText("scheduled", { exact: true }),
  ).toBeVisible();
  expect(nativeDialogs).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  if (info.project.name === "1440px" || info.project.name === "390px") {
    mkdirSync("tests/screenshots/studio", { recursive: true });
    await page.screenshot({
      path: `tests/screenshots/studio/marketing-studio-${info.project.name}.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
});

test("an administrator approves their own revision only as a recorded owner exception", async ({
  page,
}, info) => {
  const title = `Owner exception ${info.project.name} ${Date.now()}`;
  await signIn(page, "admin@apex.local");
  await page.goto("/marketing-studio");
  await page.getByRole("button", { name: /Create content/ }).click();
  await page.getByLabel("Content title").fill(title);
  await page.getByLabel("Headline").fill("A place the family returns to");
  await page.getByLabel("Caption").fill("An original architectural concept.");
  await page.getByRole("button", { name: "Save draft" }).click();
  const row = page.locator(".studio-record").filter({ hasText: title });
  await row.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(row.getByText("in review", { exact: true })).toBeVisible();
  // No plain Approve for the author: only the explicit, described exception.
  await expect(
    row.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  const exception = row.getByRole("button", {
    name: "Approve as owner exception",
    exact: true,
  });
  await expect(exception).toHaveAccessibleDescription(
    "You wrote this revision. Approving it yourself is recorded as an owner exception to separation of duties.",
  );
  const [request] = await Promise.all([
    page.waitForRequest(
      (r) =>
        r.url().endsWith("/api/marketing") &&
        r.method() === "POST" &&
        r.postDataJSON()?.action === "approveContent",
    ),
    exception.click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ selfApproval: true });
  await expect(row.getByText("approved", { exact: true })).toBeVisible();
});
