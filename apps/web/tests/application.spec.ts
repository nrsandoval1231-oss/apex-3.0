import { expect, test } from "@playwright/test";

test("approved brand kit loads local fonts, division logo, and palette", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const heading = getComputedStyle(document.querySelector("h1")!);
    const body = getComputedStyle(document.body);
    await Promise.all([
      document.fonts.load(
        `${heading.fontWeight} ${heading.fontSize} ${heading.fontFamily}`,
      ),
      document.fonts.load(
        `${body.fontWeight} ${body.fontSize} ${body.fontFamily}`,
      ),
    ]);
    await document.fonts.ready;
  });
  await expect(
    page.getByRole("img", { name: "APEX Designer Pools", exact: true }),
  ).toBeVisible();
  const brand = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return {
      blue: root.getPropertyValue("--brand-blue").trim().toLowerCase(),
      charcoal: root.getPropertyValue("--brand-charcoal").trim().toLowerCase(),
      body: getComputedStyle(document.body).fontFamily,
      background: getComputedStyle(document.body).backgroundColor,
      heading: getComputedStyle(document.querySelector("h1")!).fontFamily,
      navigation: getComputedStyle(document.querySelector("nav")!).fontFamily,
      bodyLoaded: document.fonts.check('14px "Open Sans"'),
      headingLoaded: document.fonts.check("500 32px Montserrat"),
    };
  });
  expect(brand.blue).toBe("#078ccc");
  expect(brand.charcoal).toBe("#2b2b2b");
  expect(brand.background).toBe("rgb(43, 43, 43)");
  expect(brand.body).toContain("Open Sans");
  expect(brand.heading).toContain("Montserrat");
  expect(brand.navigation).toContain("Montserrat");
  expect(brand.bodyLoaded && brand.headingLoaded).toBe(true);
  const artwork = await page.request.get("/brand/apex-brand-kit.jpg");
  expect(artwork.ok()).toBe(true);
  expect(artwork.headers()["content-type"]).toContain("image/jpeg");
});

test("primary destinations, demonstration disclosure and responsive layout", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  for (const [route, heading] of [
    ["/", /Today|Good morning|Your day/i],
    ["/opportunities", "Opportunities"],
    ["/projects", "Projects"],
    ["/calendar", "Calendar"],
    ["/more", "More"],
  ] as const) {
    await page.goto(route);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      heading,
    );
    if (route === "/") {
      await expect(
        page.locator(".work-section .section-count").first(),
      ).toHaveText("4");
      await expect(page.locator(".attention-list")).toContainText(
        "Finish sample sign-off pending",
      );
    }
    await expect(
      page.getByText("DEMONSTRATION MODE", { exact: false }),
    ).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(
      dimensions.document,
      `${route} fits ${dimensions.viewport}px`,
    ).toBeLessThanOrEqual(dimensions.viewport);
    const navigation = page.getByRole("navigation", {
      name:
        testInfo.project.name === "1440px"
          ? "Primary navigation"
          : "Mobile primary navigation",
      exact: true,
    });
    await expect(
      navigation.getByRole("link", {
        name: route === "/" ? "Today" : (heading as string),
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "page");
    await page.screenshot({
      path: testInfo.outputPath(
        `${route === "/" ? "today" : route.slice(1)}.png`,
      ),
      fullPage: true,
    });
  }
  expect(errors).toEqual([]);
});

test("opportunity search, combined filters, empty state, sorting and detail", async ({
  page,
}) => {
  await page.goto("/opportunities");
  await page
    .getByRole("textbox", { name: "Search opportunities", exact: true })
    .fill("Mara");
  await expect(
    page.getByRole("link", { name: /Courtyard Plunge Pool/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Hill Country Lap Pool/ }),
  ).toHaveCount(0);
  await page.getByLabel("Stage", { exact: true }).selectOption("Estimate");
  expect(
    await page
      .getByLabel("Stage", { exact: true })
      .evaluate((element) => getComputedStyle(element).fontFamily),
  ).toContain("Montserrat");
  await expect(
    page.getByRole("heading", { name: "No opportunities match" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(
    page.getByRole("link", { name: /Family Garden Pool/ }),
  ).toBeVisible();
  // Desktop header sort and mobile sort affordances both remain keyboard accessible.
  const sort = page.getByRole("button", {
    name: "Sort by Est. value",
    exact: true,
  });
  if ((page.viewportSize()?.width ?? 1440) <= 700) {
    await page
      .getByRole("button", { name: "Sort descending", exact: true })
      .focus();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: /Courtyard Plunge Pool/ }),
    ).toBeFocused();
  } else {
    await expect(sort).toHaveAttribute("tabindex", "0");
  }
  if ((page.viewportSize()?.width ?? 1440) > 700) {
    await sort.click();
    await expect(page.locator("tbody tr").first()).toContainText(
      "Family Garden Pool",
    );
    await sort.click();
    await expect(page.locator("tbody tr").first()).toContainText(
      "Terrace Edge Pool",
    );
  } else {
    await page
      .getByRole("combobox", { name: "Sort by", exact: true })
      .selectOption("valueCents");
    await expect(page.locator("tbody tr").first()).toContainText(
      "Family Garden Pool",
    );
    await page
      .getByRole("button", { name: "Sort descending", exact: true })
      .click();
    await expect(page.locator("tbody tr").first()).toContainText(
      "Terrace Edge Pool",
    );
  }
  await page.getByRole("link", { name: /Courtyard Plunge Pool/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Courtyard Plunge Pool",
  );
  await expect(
    page.getByText("Confirm site visit window", { exact: true }),
  ).toBeVisible();
});

test("project filters, detail sections and unknown record handling", async ({
  page,
}) => {
  await page.goto("/projects");
  await page.getByLabel("Status", { exact: true }).selectOption("Blocked");
  await expect(
    page.getByRole("link", { name: /Live Oak Residence/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Mesa Ridge Retreat/ }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Search projects", exact: true })
    .fill("no matching property");
  await expect(
    page.getByRole("heading", { name: "No projects match" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByRole("link", { name: /Live Oak Residence/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Live Oak Residence",
  );
  await page.goto("/projects");
  if ((page.viewportSize()?.width ?? 1440) > 700) {
    await page
      .getByRole("button", { name: "Sort by Blockers", exact: true })
      .click();
  } else {
    await page
      .getByRole("combobox", { name: "Sort by", exact: true })
      .selectOption("blockers");
  }
  const sortedProjects = await page.locator("tbody tr").allTextContents();
  expect(sortedProjects[2]).toContain("Live Oak Residence");
  expect(sortedProjects[3]).toContain("Willow Bend Garden");
  if ((page.viewportSize()?.width ?? 1440) > 700) {
    await page
      .getByRole("button", { name: "Sort by Blockers", exact: true })
      .click();
  } else {
    await page
      .getByRole("button", { name: "Sort descending", exact: true })
      .click();
  }
  await expect(page.locator("tbody tr").first()).toContainText(
    "Willow Bend Garden",
  );
  await page.getByRole("link", { name: /Live Oak Residence/ }).click();
  const projectTabs = page.getByRole("navigation", {
    name: "Project sections",
    exact: true,
  });
  await projectTabs
    .getByRole("link", { name: "Schedule", exact: true })
    .click();
  await expect(page).toHaveURL(/\/projects\/pr-001\?tab=schedule$/);
  await expect(
    page.getByRole("heading", { name: "Project schedule", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    "Utility locate confirmed",
  );
  const scheduleLink = page.getByRole("link", {
    name: "Open this date in Calendar",
    exact: true,
  });
  const contrast = await scheduleLink.evaluate((element) => {
    const luminance = (color: string) => {
      const channels = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number)
        .map((value) => {
          const channel = value / 255;
          return channel <= 0.04045
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4;
        });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const text = luminance(getComputedStyle(element).color);
    const panel = luminance(
      getComputedStyle(element.closest(".panel")!).backgroundColor,
    );
    return (Math.max(text, panel) + 0.05) / (Math.min(text, panel) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  expect(
    await projectTabs.evaluate(
      (element) => getComputedStyle(element).fontFamily,
    ),
  ).toContain("Montserrat");
  await projectTabs
    .getByRole("link", { name: "Documents", exact: true })
    .click();
  await expect(page.getByRole("main")).toContainText(
    /unavailable|No documents|not available|No project documents/i,
  );
  await page.goto("/projects/does-not-exist");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    /not found|not available/i,
  );
});

test("calendar date navigation, view switching and keyboard event inspection", async ({
  page,
}) => {
  await page.goto("/calendar");
  await expect(
    page.getByRole("heading", { level: 2, name: "November 2026" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next month", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "December 2026" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Week", exact: true }).click();
  expect(
    await page
      .getByRole("button", { name: "Week", exact: true })
      .evaluate((element) => getComputedStyle(element).fontFamily),
  ).toContain("Montserrat");
  await expect(
    page.getByRole("button", { name: "Week", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  await page
    .getByRole("button", { name: "Previous week", exact: true })
    .click();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  const event = page
    .getByRole("button", { name: /Mara Ellison.*Confirm site visit window/ })
    .last();
  await event.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText(
    "Thursday, November 5, 2026",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(event).toBeFocused();
  await page.goto("/calendar?date=2026-11-30");
  await page.getByRole("button", { name: "Next month", exact: true }).click();
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".calendar-day.is-selected")).toHaveCount(1);
});

test("global search, account menu and reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Search records", exact: true })
    .click();
  expect(
    await page
      .getByRole("dialog")
      .evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).animationDuration),
      ),
  ).toBeLessThan(0.01);
  await page
    .getByRole("textbox", {
      name: "Search opportunities and projects",
      exact: true,
    })
    .fill("  Mesa Ridge Retreat  ");
  await expect(page.getByRole("dialog").getByRole("link")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Search records", exact: true }),
  ).toBeFocused();
  expect(
    await page
      .getByRole("button", { name: "Search records", exact: true })
      .evaluate((element) => getComputedStyle(element).outlineStyle),
  ).not.toBe("none");
  await page
    .getByRole("button", { name: "Open account menu", exact: true })
    .click();
  await expect(page.getByText("No live account is connected.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => document.activeElement !== document.body),
  ).toBe(true);
});

test("navigation links, mobile menu, record deep links and pointer event controls", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  const mobile = (page.viewportSize()?.width ?? 1440) <= 1000;
  if (mobile) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Mobile navigation", exact: true })
      .getByRole("link", { name: "Projects", exact: true })
      .click();
    await expect(
      page.getByRole("navigation", { name: "Mobile navigation", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page
      .getByRole("navigation", {
        name: "Mobile primary navigation",
        exact: true,
      })
      .getByRole("link", { name: "Calendar", exact: true })
      .click();
    await expect(page).toHaveURL(/\/calendar$/);
    await expect(
      page.getByRole("navigation", { name: "Mobile navigation", exact: true }),
    ).toHaveCount(0);
    await page.goto("/projects");
  } else {
    await page
      .getByRole("navigation", { name: "Primary navigation", exact: true })
      .getByRole("link", { name: "Projects", exact: true })
      .click();
  }
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto("/projects/pr-004?tab=schedule");
  await page
    .getByRole("link", { name: "Open this date in Calendar", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 2, name: "December 2026" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Thursday, December 3, 2026" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Cypress Hollow Pool.*Equipment orientation/ })
    .last()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("event-dialog.png") });
  await page.getByRole("link", { name: "Open project", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/pr-004$/);
  await page
    .getByRole("navigation", { name: "Project sections", exact: true })
    .getByRole("link", { name: "Schedule", exact: true })
    .click();
  await expect(page).toHaveURL(/\/projects\/pr-004\?tab=schedule$/);
  await expect(
    page.getByRole("heading", { name: "Project schedule", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Project sections", exact: true })
    .getByRole("link", { name: "Activity", exact: true })
    .click();
  await expect(page).toHaveURL(/\/projects\/pr-004\?tab=activity$/);
  await expect(
    page.getByRole("heading", { name: "Project activity", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/projects\/pr-004\?tab=schedule$/);
  await expect(
    page
      .getByRole("navigation", { name: "Project sections", exact: true })
      .getByRole("link", { name: "Schedule", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("calendar follows same-route date changes and browser history", async ({
  page,
}) => {
  await page.goto("/calendar?date=2026-12-03");
  await expect(
    page.getByRole("heading", {
      name: "Thursday, December 3, 2026",
      exact: true,
    }),
  ).toBeVisible();
  const navigation = page.getByRole("navigation", {
    name:
      (page.viewportSize()?.width ?? 1440) > 1000
        ? "Primary navigation"
        : "Mobile primary navigation",
    exact: true,
  });
  await navigation.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(
    page.getByRole("heading", {
      name: "Thursday, November 5, 2026",
      exact: true,
    }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/calendar\?date=2026-12-03$/);
  await expect(
    page.getByRole("heading", {
      name: "Thursday, December 3, 2026",
      exact: true,
    }),
  ).toBeVisible();
  await page.goForward();
  await expect(
    page.getByRole("heading", {
      name: "Thursday, November 5, 2026",
      exact: true,
    }),
  ).toBeVisible();
});

test("tablet navigation breakpoint does not overflow", async ({ page }) => {
  for (const width of [851, 1000, 1001, 1024, 1440]) {
    await page.setViewportSize({ width, height: 950 });
    await page.goto("/");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      `Header and page fit at ${width}px`,
    ).toBe(true);
  }
});
