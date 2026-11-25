import { test, expect } from "@playwright/test";

test("three scenes, deliberate selection, pause, reduced motion and keyboard navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const hero = page.getByRole("region", { name: "APEX possibilities" });
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Build the Backyard. Create the Memories.",
  );
  await expect(
    hero.getByRole("button", { name: "Play slideshow" }),
  ).toBeVisible();
  await expect(hero.locator(".scene-selector button")).toHaveCount(3);
  await expect(
    hero.getByRole("button", { name: "Show APEX scene" }),
  ).toHaveCount(0);
  const activeImage = hero.locator(".hero-image.is-active img");
  await expect(activeImage).toHaveAttribute("alt", "");
  const mobileViewport = page.viewportSize()!.width <= 760;
  await expect
    .poll(() =>
      activeImage.evaluate((image: HTMLImageElement) => image.currentSrc),
    )
    .toContain(
      mobileViewport
        ? "sunset-backyard-pool-portrait-"
        : "sunset-backyard-pool-",
    );
  if (!mobileViewport) {
    await expect
      .poll(() =>
        activeImage.evaluate((image: HTMLImageElement) => image.currentSrc),
      )
      .not.toContain("-portrait-");
  } else {
    await expect
      .poll(() =>
        activeImage.evaluate(
          (image: HTMLImageElement) => getComputedStyle(image).objectPosition,
        ),
      )
      .toBe("50% 50%");
  }
  for (const [name, heading] of [
    ["Pools", "Build the Backyard. Create the Memories."],
    ["Coatings", "Exceptional Surfaces. Built for Real Life."],
    ["Renovation", "Reimagine What’s Possible."],
  ]) {
    await hero
      .getByRole("button", { name: `Show ${name} scene`, exact: true })
      .click();
    await expect(hero.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(
      hero.getByRole("button", { name: `Show ${name} scene`, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    if (name === "Pools") {
      await expect
        .poll(() =>
          hero
            .locator(".hero-image.is-active img")
            .evaluate((image: HTMLImageElement) => image.currentSrc),
        )
        .toContain("sunset-backyard-pool-");
      await expect(hero.locator(".hero-stock-label")).toHaveText(
        "Illustrative imagery \u00b7 Supplied image",
      );
    } else if (name === "Coatings") {
      await expect(hero.locator(".hero-stock-label")).toContainText(
        "Supplied image",
      );
    } else {
      await expect(hero.locator(".hero-stock-label")).toHaveText(
        "Architectural inspiration \u00b7 Stock photography",
      );
    }
    if (["1440px", "390px"].includes(test.info().project.name)) {
      await hero.screenshot({
        path: `tests/screenshots/marketing/scene-${name.toLowerCase()}-${test.info().project.name}.jpg`,
        quality: 85,
        scale: "css",
      });
    }
  }
  await hero
    .getByRole("button", { name: "Show Pools scene", exact: true })
    .focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Exceptional Surfaces. Built for Real Life.",
  );
  await page.keyboard.press("End");
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Reimagine What\u2019s Possible.",
  );
  await page.keyboard.press("ArrowRight");
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Build the Backyard. Create the Memories.",
  );
  await page.keyboard.press("ArrowLeft");
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Reimagine What\u2019s Possible.",
  );
});

test("mobile hero stock disclosure stays readable and clear of controls", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 950 });
    await page.goto("/");
    const hero = page.getByRole("region", { name: "APEX possibilities" });
    const disclosure = hero.locator(".hero-stock-label");
    const sceneHeights: number[] = [];
    for (const scene of ["Pools", "Coatings", "Renovation"]) {
      await hero.getByRole("button", { name: `Show ${scene} scene` }).click();
      sceneHeights.push(
        await hero.evaluate(
          (element) => element.getBoundingClientRect().height,
        ),
      );
      await expect(disclosure).toBeVisible();
      await expect
        .poll(() =>
          disclosure.evaluate((element) =>
            Number.parseFloat(getComputedStyle(element).fontSize),
          ),
        )
        .toBeGreaterThanOrEqual(10);

      for (const selector of [
        ".hero-actions",
        ".scene-selector",
        ".carousel-controls",
      ]) {
        const overlaps = await disclosure.evaluate((label, controlSelector) => {
          const labelBounds = label.getBoundingClientRect();
          const controlBounds = document
            .querySelector(controlSelector)!
            .getBoundingClientRect();
          return (
            labelBounds.left < controlBounds.right &&
            labelBounds.right > controlBounds.left &&
            labelBounds.top < controlBounds.bottom &&
            labelBounds.bottom > controlBounds.top
          );
        }, selector);
        expect(
          overlaps,
          `${scene} disclosure overlaps ${selector} at ${width}px`,
        ).toBe(false);
      }
    }
    expect(
      Math.max(...sceneHeights) - Math.min(...sceneHeights),
      `hero height changes between scenes at ${width}px`,
    ).toBeLessThanOrEqual(1);
  }
});

test("public routes, local imagery, stock disclosure and responsive layout", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const remoteImages: string[] = [];
  page.on("request", (request) => {
    if (
      request.resourceType() === "image" &&
      !request.url().startsWith("http://127.0.0.1:3100/") &&
      !request.url().startsWith("data:")
    )
      remoteImages.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of [
    "/",
    "/designer-pools",
    "/concrete-coating",
    "/design-renovation",
    "/inspiration",
    "/company",
    "/contact",
  ]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page.locator("main h1")).toHaveCount(1);
    if (path === "/concrete-coating") {
      await expect(page.locator(".division-hero-image img")).toHaveAttribute(
        "src",
        /surface-preparation/,
      );
      await expect(page.locator(".hero-stock-label")).toContainText(
        "Supplied image",
      );
      await expect(
        page.locator(".division-service-cards > a").nth(0).locator("img"),
      ).toHaveAttribute("src", /finished-garage/);
      await expect(
        page.locator(".division-service-cards > a").nth(1).locator("img"),
      ).toHaveAttribute("src", /covered-patio/);
    }
    if (path === "/designer-pools") {
      const imagery = page.locator("main picture img");
      await expect(imagery).toHaveCount(5);
      await expect(imagery.nth(0)).toHaveAttribute("src", /golden-hour-pool/);
      await expect(imagery.nth(1)).toHaveAttribute("src", /pool-design-sketch/);
      await expect(imagery.nth(2)).toHaveAttribute(
        "src",
        /modern-ranch-poolside/,
      );
      await expect(imagery.nth(3)).toHaveAttribute(
        "src",
        /sunset-backyard-pool/,
      );
      await expect(imagery.nth(4)).toHaveAttribute("src", /night-pool-retreat/);
      await expect(page.locator(".hero-stock-label")).toContainText(
        "Supplied images",
      );
    }
    for (const image of await page.locator("img").all()) {
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          image.evaluate(
            (element) =>
              element instanceof HTMLImageElement &&
              element.complete &&
              element.naturalWidth > 0,
          ),
        )
        .toBe(true);
    }
    await page.locator("footer").scrollIntoViewIfNeeded();
    await expect(
      page.getByText(
        "Illustrative imagery for inspiration. See photography credits for sources.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator("img")
          .evaluateAll((images) =>
            images.every(
              (image) =>
                image instanceof HTMLImageElement &&
                image.complete &&
                image.naturalWidth > 0,
            ),
          ),
      )
      .toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  expect(errors).toEqual([]);
  expect(remoteImages).toEqual([]);
  // Full-page captures must load below-the-fold photography before capture.
  async function preparePhotographyCapture() {
    for (const image of await page.locator("img").all()) {
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          image.evaluate(async (element: HTMLImageElement) => {
            try {
              await element.decode();
              return element.complete && element.naturalWidth > 0;
            } catch {
              // A browser may replace its responsive request while the page settles.
              return false;
            }
          }),
        )
        .toBe(true);
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  }
  await page.goto("/");
  await expect(page.locator(".division-card")).toHaveCount(3);
  await expect(
    page.locator(".inspiration-tile").first().locator("img"),
  ).toHaveAttribute("src", /modern-ranch-poolside/);
  await preparePhotographyCapture();
  await page.screenshot({
    path: `tests/screenshots/marketing/home-${test.info().project.name}.jpg`,
    fullPage: true,
    quality: 85,
    scale: "css",
  });
  for (const path of [
    "designer-pools",
    "concrete-coating",
    "design-renovation",
  ]) {
    await page.goto(`/${path}`);
    await preparePhotographyCapture();
    await page.screenshot({
      path: `tests/screenshots/marketing/${path}-${test.info().project.name}.jpg`,
      fullPage: true,
      quality: 85,
      scale: "css",
    });
  }
});

test("mobile menu closes on selection and inquiry submits to APEX", async ({
  page,
}) => {
  await page.goto("/");
  if (page.viewportSize()!.width < 1100) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Open navigation", exact: true }),
    ).toBeFocused();
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("link", { name: "Inspiration & Possibilities", exact: true })
      .click();
    await expect(page).toHaveURL(/\/inspiration$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.goto("/contact?division=designer-pools");
  await expect(page.getByLabel("Interested in")).toHaveValue("designer-pools");
  await page.getByLabel("Your name").fill("Browser Test");
  await page.getByLabel("Email address").fill("test@example.com");
  await page
    .getByLabel("Tell us about your project")
    .fill("A pool and outdoor living space.");
  await page
    .getByLabel("Service interest", { exact: true })
    .fill("Pool consultation");
  await page.getByRole("checkbox").check();
  // Submit stays disabled until the external security check issues a token;
  // wait for it, so the request timeout below measures only the submission.
  await expect(page.getByText("Security check complete.")).toBeVisible({
    timeout: 30_000,
  });
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) =>
        result.url().endsWith("/api/inquiries") &&
        result.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Submit inquiry", exact: true }).click(),
  ]);
  expect(response.ok()).toBe(true);
  await expect(page.getByRole("status")).toContainText(
    "Your inquiry has been received.",
  );
  await expect(
    page.getByRole("button", { name: "Start another inquiry", exact: true }),
  ).toBeVisible();
});

test("autoplay advances, pauses, and manual navigation stops rotation", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  const hero = page.getByRole("region", { name: "APEX possibilities" });
  await expect(
    hero.getByRole("button", { name: "Pause slideshow" }),
  ).toBeVisible();
  await page.mouse.move(0, 900);
  await page.clock.fastForward(7100);
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Exceptional Surfaces. Built for Real Life.",
  );
  await hero.getByRole("button", { name: "Pause slideshow" }).click();
  await page.mouse.move(0, 900);
  await page.clock.fastForward(15000);
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Exceptional Surfaces. Built for Real Life.",
  );
  await hero
    .getByRole("button", { name: "Show Renovation scene", exact: true })
    .click();
  await page.clock.fastForward(15000);
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Reimagine What’s Possible.",
  );
});

test("landscape mobile navigation keeps the final link reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  // Wait for Radix's initial focus before scrolling away from that control.
  await expect(
    dialog.getByRole("button", { name: "Close navigation" }),
  ).toBeFocused();
  const start = dialog.getByRole("link", {
    name: "Start a Project",
    exact: true,
  });
  await start.scrollIntoViewIfNeeded();
  const box = await start.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(375);
  await start.click();
  await expect(page).toHaveURL(/\/contact$/);
});

test("same-page mobile navigation reaches the APEX Difference", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 950 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "Close navigation" }),
  ).toBeFocused();
  await dialog
    .getByRole("link", { name: "The APEX Difference", exact: true })
    .click();
  await expect(page).toHaveURL(/\/#difference$/);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("#difference")).toBeInViewport();
});

test("desktop service navigation reaches a division and its consultation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("/");
  await page.getByRole("button", { name: "Our Services", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Designer Pools", exact: true })
    .click();
  await expect(page).toHaveURL(/\/designer-pools$/);
  await page
    .getByRole("link", { name: "Schedule a Consultation", exact: true })
    .click();
  await expect(page).toHaveURL(/\/contact\?division=designer-pools$/);
  await expect(page.getByLabel("Interested in")).toHaveValue("designer-pools");
});

test("public pages expose no staff workspace link or loading text, and the process CTA keeps its division", async ({
  page,
}) => {
  await page.goto("/designer-pools");
  await expect(page.getByRole("link", { name: "Team Workspace" })).toHaveCount(
    0,
  );
  await expect(page.getByText("Loading workspace")).toHaveCount(0);
  await expect(page.getByText("Preparing your workspace")).toHaveCount(0);
  await expect(
    page
      .locator("#process")
      .getByRole("link", { name: /talk about your project/i }),
  ).toHaveAttribute("href", "/contact?division=designer-pools");
  await page.goto("/");
  await expect(
    page
      .locator("#process")
      .getByRole("link", { name: /talk about your project/i }),
  ).toHaveAttribute("href", "/contact");
  await expect(
    page.getByRole("contentinfo").getByRole("link", { name: "Staff sign-in" }),
  ).toHaveAttribute("href", "/today");
});
