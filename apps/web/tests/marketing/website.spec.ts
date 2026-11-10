import { test, expect } from "@playwright/test";

test("four scenes, deliberate selection, pause, reduced motion and keyboard navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const hero = page.getByRole("region", { name: "APEX possibilities" });
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Transforming Spaces. Enhancing Everyday Life.",
  );
  await expect(
    hero.getByRole("button", { name: "Play slideshow" }),
  ).toBeVisible();
  for (const [name, heading] of [
    ["Pools", "Build the Backyard. Create the Memories."],
    ["Coatings", "Exceptional Surfaces. Built for Real Life."],
    ["Renovation", "Reimagine What’s Possible."],
    ["APEX", "Transforming Spaces. Enhancing Everyday Life."],
  ]) {
    await hero
      .getByRole("button", { name: `Show ${name} scene`, exact: true })
      .click();
    await expect(hero.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(
      hero.getByRole("button", { name: `Show ${name} scene`, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    if (["1440px", "390px"].includes(test.info().project.name)) {
      await hero.screenshot({
        path: `tests/screenshots/marketing/scene-${name.toLowerCase()}-${test.info().project.name}.jpg`,
        quality: 85,
        scale: "css",
      });
    }
  }
  await hero
    .getByRole("button", { name: "Show APEX scene", exact: true })
    .focus();
  await page.keyboard.press("ArrowRight");
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Build the Backyard. Create the Memories.",
  );
  await page.keyboard.press("End");
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Reimagine What’s Possible.",
  );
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
        "Stock photography for inspiration. Not completed APEX projects.",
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
  await page.goto("/");
  await expect(page.locator(".division-card")).toHaveCount(3);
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
    await page.screenshot({
      path: `tests/screenshots/marketing/${path}-${test.info().project.name}.jpg`,
      fullPage: true,
      quality: 85,
      scale: "css",
    });
  }
});

test("mobile menu closes on selection and inquiry uses a real contact handoff", async ({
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
  await expect(page.getByLabel("Interested in")).toHaveValue("Designer Pools");
  await page.getByLabel("Your name").fill("Browser Test");
  await page.getByLabel("Email address").fill("test@example.com");
  await page
    .getByLabel("Tell us about your project")
    .fill("A pool and outdoor living space.");
  await page.getByRole("button", { name: "Prepare email inquiry" }).click();
  const send = page.getByRole("link", { name: "Open email app" });
  await expect(send).toHaveAttribute("href", /^mailto:/);
  await expect(page.getByRole("status")).toContainText("Your inquiry is ready");
  await expect(page.getByRole("status")).toContainText("has not been sent");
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
    "Build the Backyard. Create the Memories.",
  );
  await hero.getByRole("button", { name: "Pause slideshow" }).click();
  await page.mouse.move(0, 900);
  await page.clock.fastForward(15000);
  await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
    "Build the Backyard. Create the Memories.",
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
  await expect(page.getByLabel("Interested in")).toHaveValue("Designer Pools");
});
