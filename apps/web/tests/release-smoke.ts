import { chromium, expect, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { signIn } from "./helpers";
import { localDateKey } from "../lib/local-date";

// Requires the real integrated app, migrated PostgreSQL, and disposable seed users.
// APEX_ALLOW_DEV_FIXTURES=1 APEX_RELEASE_ORIGIN=http://127.0.0.1:3100
// pnpm --filter @apex/web exec tsx tests/release-smoke.ts
type Content = {
  id: string;
  title: string;
  headline: string;
  caption: string;
  version: number;
  status: string;
  assetIds: string[];
  scheduledAt: string | null;
  channel: string | null;
};
type Revision = {
  id: string;
  contentId: string;
  contentHash: string;
  assetHashes: Record<string, string>;
  payload: { title: string };
};
type Approval = {
  id: string;
  contentId: string;
  revisionId: string;
  contentHash: string;
  assetHashes: Record<string, string>;
  decision: string;
};
type Marketing = {
  campaigns: { id: string; name: string }[];
  assets: { id: string; name: string }[];
  contents: Content[];
  revisions: Revision[];
  approvals: Approval[];
  events: { entityId: string; eventType: string }[];
};
type Design = {
  id: string;
  designId: string;
  opportunityId: string;
  title: string;
  revision: number;
  version: number;
  measurementsVerified: false;
};

async function main() {
  assert.equal(
    process.env.APEX_ALLOW_DEV_FIXTURES,
    "1",
    "Opt into disposable local fixtures",
  );
  const origin = new URL(
    process.env.APEX_RELEASE_ORIGIN ?? "http://127.0.0.1:3100",
  ).origin;
  assert(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
    "Release smoke is local only",
  );
  const suffix = randomUUID();
  const title = `Release pool concept ${suffix}`;
  const campaignName = `Release campaign ${suffix}`;
  const assetName = `Release owned asset ${suffix}`;
  const designTitle = `Release sourced design ${suffix}`;
  const screenshots =
    process.env.APEX_RELEASE_SCREENSHOTS ??
    join("/tmp", `apex-release-${suffix}`);
  await mkdir(screenshots, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1440, height: 950 },
  });
  context.on("page", (page) => {
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (["http:", "https:"].includes(url.protocol) && url.origin !== origin)
        externalRequests.push(url.origin);
    });
  });
  const page = await context.newPage();
  async function call<T>(
    actor: Page,
    path: string,
    method = "GET",
    data?: unknown,
    status = 200,
    key?: string,
  ): Promise<T> {
    const response = await actor.request.fetch(path, {
      method,
      headers: { Origin: origin, ...(key ? { "Idempotency-Key": key } : {}) },
      ...(data === undefined ? {} : { data }),
    });
    const body: unknown = await response.json();
    assert.equal(
      response.status(),
      status,
      `${method} ${path}: ${JSON.stringify(body)}`,
    );
    return body as T;
  }
  const snapshot = () => call<Marketing>(page, "/api/marketing");
  const command = (
    data: Record<string, unknown>,
    status = 200,
    key = randomUUID(),
    actor = page,
  ) => call<Marketing>(actor, "/api/marketing", "POST", data, status, key);
  const item = (data: Marketing) => {
    const content = data.contents.find((row) => row.title === title);
    assert(content, "Created marketing content persists");
    return content;
  };
  const card = () =>
    page
      .locator("article.studio-record")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  async function capture(
    path: string,
    name: string,
    heading: string,
    select?: () => Promise<void>,
  ) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 950 });
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: heading, exact: true, level: 1 }),
      ).toBeVisible();
      if (select) await select();
      await expect(page.locator(".studio-alert, .design-error")).toHaveCount(0);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${name} overflows at ${width}`,
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: join(screenshots, `${name}-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  try {
    await call(page, "/api/marketing", "GET", undefined, 401);
    await call(page, "/api/designs", "GET", undefined, 401);
    await signIn(page);

    // Optional: use the same LOCAL HMAC secret configured on this app process.
    // The fixture tenant must have no unrelated queued jobs; never consume one.
    const automationSecret = process.env.APEX_AUTOMATION_HMAC_SECRET;
    if (automationSecret) {
      assert(
        automationSecret.length >= 32,
        "Automation fixture secret must have at least 32 characters",
      );
      async function automate<T>(
        data: Record<string, unknown>,
        status = 200,
        invalidSignature = false,
      ): Promise<T> {
        const body = JSON.stringify(data);
        const timestamp = String(Date.now());
        const signature = createHmac("sha256", automationSecret!)
          .update(`${timestamp}.${body}`)
          .digest("hex");
        const response = await page.request.post("/api/automation/jobs", {
          headers: {
            "Content-Type": "application/json",
            "X-APEX-Timestamp": timestamp,
            "X-APEX-Signature": invalidSignature ? "0".repeat(64) : signature,
          },
          data: body,
        });
        const result: unknown = await response.json();
        assert.equal(
          response.status(),
          status,
          `Automation ${String(data.action)}: ${JSON.stringify(result)}`,
        );
        return result as T;
      }
      type JobReceipt = {
        job: { id: string; kind: string; status: string };
        duplicate: boolean;
      };
      await automate(
        { action: "claim", workerId: "release-invalid-signature" },
        401,
        true,
      );
      await automate(
        {
          action: "claim",
          workerId: "release-forged-tenant",
          tenantId: randomUUID(),
        },
        400,
      );
      await automate(
        {
          action: "enqueue",
          idempotencyKey: randomUUID(),
          kind: "meta_publish",
          payload: {},
        },
        400,
      );
      const enqueue = {
        action: "enqueue",
        idempotencyKey: randomUUID(),
        kind: "weekly_planning",
        payload: { fixture: suffix, publish: false },
      };
      const queued = await automate<JobReceipt>(enqueue);
      assert.equal(queued.duplicate, false);
      assert.equal(queued.job.status, "queued");
      const queueReplay = await automate<JobReceipt>(enqueue);
      assert.equal(queueReplay.duplicate, true);
      assert.equal(queueReplay.job.id, queued.job.id);
      await automate(
        {
          ...enqueue,
          payload: { fixture: suffix, publish: false, changed: true },
        },
        409,
      );
      const claimed = await automate<{
        job: { id: string; kind: string; lease_token: string } | null;
      }>({ action: "claim", workerId: `release-${suffix}` });
      assert(claimed.job, "Created weekly planning fixture is claimable");
      assert.equal(
        claimed.job.id,
        queued.job.id,
        "Automation fixture tenant must have no unrelated queued jobs",
      );
      assert.equal(claimed.job.kind, "weekly_planning");
      const receipt = {
        action: "complete",
        jobId: queued.job.id,
        leaseToken: claimed.job.lease_token,
        outcome: "succeeded",
        result: { fixture: suffix, published: false },
      };
      await automate({ ...receipt, leaseToken: randomUUID() }, 409);
      const completed = await automate<JobReceipt>(receipt);
      assert.equal(completed.job.status, "succeeded");
      assert.equal(completed.duplicate, false);
      assert.equal((await automate<JobReceipt>(receipt)).duplicate, true);
      await automate(
        { ...receipt, result: { fixture: suffix, changed: true } },
        409,
      );
      const persistedReceipt = await automate<JobReceipt>(enqueue);
      assert.equal(persistedReceipt.job.id, queued.job.id);
      assert.equal(persistedReceipt.job.status, "succeeded");
      console.log(
        "Automation smoke PASS: real signed local HTTP enqueue/replay/claim/lease/complete/receipt persistence; forged tenant, invalid signature and meta_publish refused. No external connectivity exercised.",
      );
    } else {
      console.log(
        "Automation smoke SKIPPED: APEX_AUTOMATION_HMAC_SECRET absent; no signed automation connectivity claimed.",
      );
    }

    // Public intake must reach the same persisted opportunity used by Design Studio.
    const inquiryName = `Fictional release customer ${suffix}`;
    await call(
      page,
      "/api/inquiries",
      "POST",
      {
        submissionId: suffix,
        name: inquiryName,
        email: `release-${suffix}@example.test`,
        phone: "512-555-0100",
        division: "designer-pools",
        serviceInterest: "Pool design",
        details: "Disposable release verification inquiry.",
        consent: false,
        landingPage: "/contact",
        attribution: {},
        // Local smoke only: the target server must use Cloudflare's always-pass Turnstile test secret.
        turnstileToken: "XXXX.DUMMY.TOKEN.XXXX",
      },
      201,
    );
    const operations = await call<{
      crm: { leads: { id: string; name: string }[] };
    }>(page, "/api/operations");
    const opportunity = operations.crm.leads.find(
      (lead) => lead.name === inquiryName,
    );
    assert(opportunity, "Public inquiry became a persisted opportunity");

    await page.goto("/marketing-studio");
    await expect(
      page.getByRole("heading", { name: "Marketing Studio", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /New campaign/ })
      .first()
      .click();
    await page.getByLabel("Campaign name").fill(campaignName);
    await page
      .getByLabel("Objective")
      .fill("Verify sourced creative review and internal scheduling.");
    await page
      .getByRole("button", { name: "Create campaign", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Saved");
    const campaign = (await snapshot()).campaigns.find(
      (row) => row.name === campaignName,
    );
    assert(campaign);
    const assetCommand = {
      action: "registerAsset",
      name: assetName,
      division: "designer-pools",
      sourceUrl: "https://example.test/disposable-release-asset.png",
      sha256: "a".repeat(64),
      rights: "owned",
      consent: true,
    };
    const assetKey = randomUUID();
    const registered = await command(assetCommand, 200, assetKey);
    const asset = registered.assets.find((row) => row.name === assetName);
    assert(asset);
    const replay = await command(assetCommand, 200, assetKey);
    assert.equal(
      replay.assets.filter((row) => row.name === assetName).length,
      1,
      "Idempotency replay created no duplicate asset",
    );
    await command(
      { ...assetCommand, name: `${assetName} conflict` },
      409,
      assetKey,
    );
    await page.reload();
    await page.getByRole("button", { name: /Create content/ }).click();
    await page.getByLabel("Content title").fill(title);
    await page.getByLabel("Campaign").selectOption(campaign.id);
    await page
      .getByLabel("Creative topic")
      .fill("Fictional poolside relaxation");
    await page
      .getByRole("button", { name: "Generate concept copy", exact: true })
      .click();
    await expect(page.getByLabel("Headline")).not.toHaveValue("");
    await page
      .getByLabel("Caption")
      .fill("A fictional local release concept for a welcoming backyard.");
    await page.getByLabel(`${assetName} · owned`, { exact: true }).check();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(card()).toBeVisible();
    const original = item(await snapshot());
    assert.deepEqual(original.assetIds, [asset.id]);
    await card().getByRole("button", { name: "Edit", exact: true }).click();
    await page
      .getByLabel("Headline")
      .fill("A sourced concept ready for review");
    await page
      .getByRole("button", { name: "Save revision", exact: true })
      .click();
    await expect(card()).toContainText("A sourced concept ready for review");
    await command(
      {
        action: "reviseContent",
        id: original.id,
        version: original.version,
        title,
        headline: "Stale overwrite",
        caption: "Stale",
        assetIds: [asset.id],
      },
      409,
    );
    assert.equal(
      item(await snapshot()).headline,
      "A sourced concept ready for review",
    );
    await card().getByRole("button", { name: "Submit", exact: true }).click();
    await expect(card()).toContainText("in review");
    // Separation of duties: the author's Approve is disabled and the API refuses
    // it; the workspace administrator approves instead.
    const reviewerContext = await browser.newContext({ baseURL: origin });
    const reviewer = await reviewerContext.newPage();
    await signIn(reviewer, "admin@apex.local");
    const approveAsReviewer = async () => {
      await expect(
        card().getByRole("button", { name: "Approve", exact: true }),
      ).toBeDisabled();
      const inReview = item(await snapshot());
      await command(
        {
          action: "approveContent",
          id: inReview.id,
          version: inReview.version,
        },
        403,
      );
      await command(
        {
          action: "approveContent",
          id: inReview.id,
          version: inReview.version,
        },
        200,
        randomUUID(),
        reviewer,
      );
      // Studio reopens on Overview; the content card lives on the Library tab.
      await page.reload();
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await expect(card()).toContainText("approved");
    };
    await approveAsReviewer();
    const approved = await snapshot();
    const approval = approved.approvals.find(
      (row) => row.contentId === original.id && row.decision === "approved",
    );
    assert(approval);
    const approvedRevision = approved.revisions.find(
      (row) => row.id === approval.revisionId,
    );
    assert(approvedRevision);
    assert.equal(approval.contentHash, approvedRevision.contentHash);
    assert.deepEqual(approval.assetHashes, { [asset.id]: "a".repeat(64) });
    assert.deepEqual(approval.assetHashes, approvedRevision.assetHashes);

    // Changing approved copy must preserve its old approval without authorizing the new revision.
    await card().getByRole("button", { name: "Edit", exact: true }).click();
    await page
      .getByLabel("Headline")
      .fill("A revised concept needs its own approval");
    await page
      .getByRole("button", { name: "Save revision", exact: true })
      .click();
    await expect(card()).toContainText("draft");
    const revised = await snapshot();
    assert.deepEqual(
      revised.approvals.find((row) => row.id === approval.id),
      approval,
      "Original approval is immutable",
    );
    assert.deepEqual(
      revised.revisions.find((row) => row.id === approvedRevision.id),
      approvedRevision,
      "Approved revision is immutable",
    );
    // The schedule dialog takes minute-precision local time (datetime-local).
    const scheduleAt = new Date(Date.now() + 86_400_000);
    scheduleAt.setSeconds(0, 0);
    const scheduleLocal = `${localDateKey(scheduleAt)}T${String(scheduleAt.getHours()).padStart(2, "0")}:${String(scheduleAt.getMinutes()).padStart(2, "0")}`;
    const schedule = {
      action: "scheduleContent",
      id: original.id,
      version: item(revised).version,
      scheduledAt: scheduleAt.toISOString(),
      channel: "instagram",
    };
    await command(schedule, 409);
    assert.equal(
      item(await snapshot()).status,
      "draft",
      "Old approval did not authorize revised copy",
    );
    await card().getByRole("button", { name: "Submit", exact: true }).click();
    await expect(card()).toContainText("in review");
    await approveAsReviewer();
    await reviewerContext.close();
    await card().getByRole("button", { name: "Schedule", exact: true }).click();
    const scheduleDialog = page.getByRole("dialog", {
      name: "Schedule content",
    });
    await scheduleDialog.getByLabel("Date and time").fill(scheduleLocal);
    await scheduleDialog.getByLabel("Channel").selectOption("instagram");
    await scheduleDialog
      .getByRole("button", { name: "Schedule", exact: true })
      .click();
    await expect(scheduleDialog).toHaveCount(0);
    await expect(card()).toContainText("scheduled");
    await capture(
      "/marketing-studio",
      "marketing-studio",
      "Marketing Studio",
      async () => {
        await page.getByRole("tab", { name: "Scheduled", exact: true }).click();
        await expect(card()).toContainText("scheduled");
      },
    );
    const scheduled = item(await snapshot());
    assert.equal(scheduled.scheduledAt, schedule.scheduledAt);
    assert.equal(scheduled.channel, "instagram");
    await command(
      { action: "publishContent", id: original.id, version: scheduled.version },
      400,
    );
    await card()
      .getByRole("button", { name: "Cancel schedule", exact: true })
      .click();
    await page.getByRole("tab", { name: "Library", exact: true }).click();
    await expect(card()).toContainText("approved");
    const finalMarketing = await snapshot();
    assert.equal(item(finalMarketing).scheduledAt, null);
    const contentEvents = finalMarketing.events.filter(
      (event) => event.entityId === original.id,
    );
    assert(
      contentEvents.some((event) => event.eventType === "content.scheduled"),
    );
    assert(
      contentEvents.some(
        (event) => event.eventType === "content.schedule_cancelled",
      ),
    );
    assert(
      contentEvents.every((event) => !/publish|deliver/i.test(event.eventType)),
      "Workflow recorded no publication or delivery",
    );

    await page.goto("/design-studio");
    await page.getByLabel("Existing opportunity").selectOption(opportunity.id);
    await page.getByLabel("Design title").fill(designTitle);
    await page
      .getByLabel("Description")
      .fill("Initial concept from a fictional customer brief.");
    await page
      .getByLabel("Source reference")
      .fill("Disposable release brief version one");
    await page
      .getByLabel("Measurements (optional JSON)")
      .fill('{"length":"32 ft"}');
    await page
      .getByRole("button", { name: "Create design", exact: true })
      .click();
    await expect(
      page.getByText(`Revision 1: ${designTitle}`, { exact: true }),
    ).toBeVisible();
    const initialDesign = (await call<Design[]>(page, "/api/designs")).find(
      (row) => row.title === designTitle,
    );
    assert(initialDesign);
    const nextDesignTitle = `${designTitle} revised`;
    await page.getByLabel("Design title").fill(nextDesignTitle);
    await page
      .getByLabel("Description")
      .fill("Revision from additional fictional customer direction.");
    await page
      .getByLabel("Source reference")
      .fill("Disposable release brief version two");
    await page.getByLabel("Measurements (optional JSON)").fill("");
    await page
      .getByRole("button", { name: "Append revision", exact: true })
      .click();
    await expect(
      page.getByText(`Revision 2: ${nextDesignTitle}`, { exact: true }),
    ).toBeVisible();
    const staleDesign = {
      version: initialDesign.version,
      title: "Stale design overwrite",
      description: "Stale",
      sourceReference: "Stale",
    };
    await call(
      page,
      `/api/designs?id=${initialDesign.designId}`,
      "PATCH",
      staleDesign,
      409,
    );
    await capture(
      "/design-studio",
      "design-studio",
      "Design Studio",
      async () => {
        await page
          .getByRole("button")
          .filter({ has: page.getByText(nextDesignTitle, { exact: true }) })
          .click();
        await expect(
          page.getByText(`Revision 1: ${designTitle}`, { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(`Revision 2: ${nextDesignTitle}`, { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(/Unverified/, { exact: false }).last(),
        ).toBeVisible();
      },
    );
    const history = (await call<Design[]>(page, "/api/designs")).filter(
      (row) => row.designId === initialDesign.designId,
    );
    assert.deepEqual(history.map((row) => row.revision).sort(), [1, 2]);
    assert(
      history.every(
        (row) =>
          row.measurementsVerified === false &&
          row.opportunityId === opportunity.id,
      ),
    );
    assert.equal(
      history.find((row) => row.revision === 1)?.id,
      initialDesign.id,
    );

    const memberContext = await browser.newContext({ baseURL: origin });
    const outsiderContext = await browser.newContext({ baseURL: origin });
    try {
      const member = await memberContext.newPage();
      await signIn(member, "member@apex.local");
      await call(member, "/api/marketing", "GET", undefined, 403);
      await call(member, "/api/designs", "GET", undefined, 403);
      await command(
        {
          action: "approveContent",
          id: original.id,
          version: scheduled.version,
        },
        403,
        randomUUID(),
        member,
      );
      await call(
        member,
        "/api/designs",
        "POST",
        {
          opportunityId: opportunity.id,
          title,
          description: "Denied",
          sourceReference: "Denied",
        },
        403,
      );
      await call(
        member,
        `/api/designs?id=${initialDesign.designId}`,
        "PATCH",
        staleDesign,
        403,
      );
      await member.goto("/marketing-studio");
      await expect(
        member.getByText(
          "Marketing Studio is available to managers and admins.",
          { exact: true },
        ),
      ).toBeVisible();
      await member.goto("/design-studio");
      await expect(
        member.getByText("Design Studio access restricted", { exact: true }),
      ).toBeVisible();
      const outsider = await outsiderContext.newPage();
      await signIn(outsider, "outsider@apex.local");
      const isolatedMarketing = await call<Marketing>(
        outsider,
        "/api/marketing",
      );
      assert(!isolatedMarketing.contents.some((row) => row.id === original.id));
      assert(!isolatedMarketing.assets.some((row) => row.id === asset.id));
      assert(
        !isolatedMarketing.campaigns.some((row) => row.id === campaign.id),
      );
      assert(
        !isolatedMarketing.revisions.some(
          (row) => row.contentId === original.id,
        ),
      );
      assert(
        !isolatedMarketing.approvals.some(
          (row) => row.contentId === original.id,
        ),
      );
      const isolatedDesigns = await call<Design[]>(outsider, "/api/designs");
      assert(
        !isolatedDesigns.some((row) => row.designId === initialDesign.designId),
      );
      await command(
        {
          action: "reviseContent",
          id: original.id,
          version: item(finalMarketing).version,
          title,
          headline: "Denied",
          caption: "Denied",
          assetIds: [],
        },
        404,
        randomUUID(),
        outsider,
      );
      await command(
        {
          action: "createContent",
          title,
          division: "designer-pools",
          format: "static",
          headline: "Denied",
          caption: "Denied",
          campaignId: campaign.id,
          assetIds: [asset.id],
        },
        400,
        randomUUID(),
        outsider,
      );
      await call(
        outsider,
        `/api/designs?id=${initialDesign.designId}`,
        "PATCH",
        staleDesign,
        404,
      );
      await call(
        outsider,
        "/api/designs",
        "POST",
        {
          opportunityId: opportunity.id,
          title,
          description: "Denied",
          sourceReference: "Denied",
        },
        404,
      );
    } finally {
      await memberContext.close();
      await outsiderContext.close();
    }
    assert.deepEqual(
      (await call<Design[]>(page, "/api/designs")).filter(
        (row) => row.designId === initialDesign.designId,
      ),
      history,
      "Denied writes changed no design history",
    );
    assert.deepEqual(
      item(await snapshot()),
      item(finalMarketing),
      "Denied writes changed no manager content",
    );
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(
      externalRequests,
      [],
      "Browser made no external network requests",
    );
    console.log(
      `Integrated release smoke PASS: real signed sessions/API/UI; inquiry→opportunity→sourced design history; campaign/assets/creative→exact-revision approval→internal schedule/cancel; persisted reloads; stale409; idempotency; member/tenant denial; no published state/events or browser external requests. Four screenshots: ${screenshots}`,
    );
  } catch (error) {
    console.error("Release smoke diagnostics:", {
      url: page.url(),
      alerts: await page.getByRole("alert").allTextContents(),
      pageErrors,
      externalRequests,
    });
    await page
      .screenshot({
        path: join(screenshots, "failure.png"),
        fullPage: true,
        animations: "disabled",
      })
      .catch(() => undefined);
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
