// Run against the integrated production preview at PREVIEW_URL (defaults to 4178).
// Uses an externally available Playwright; adds no application dependency.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/nrsan/Nucleus/02_Projects/Apex/apex-website/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4178';
const output = process.env.SCREENSHOT_DIR || path.join(require('node:os').tmpdir(), 'apex-living-backyard-2');
const pause = p => p.waitForTimeout(350);
async function scrollTo(page, y) {
  await page.evaluate(y => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, y); }, y);
  await pause(page);
}
async function gesture(page, x, y, dx, dy) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 12, y: y + dy * i / 12 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pause(page); await cdp.detach();
}
async function comparison(page, mobile) {
  const slider = page.getByRole('slider', { name: 'Before and after comparison slider. Use left and right arrow keys.' });
  await slider.scrollIntoViewIfNeeded(); await pause(page);
  await slider.click();
  assert(await slider.evaluate(e => e === document.activeElement), 'mouse click must focus handle');
  for (const [key, value] of [['Home', '0'], ['End', '100'], ['ArrowLeft', '95'], ['ArrowRight', '100']]) {
    await page.keyboard.press(key); assert.equal(await slider.getAttribute('aria-valuenow'), value);
  }
  assert(await slider.evaluate(e => getComputedStyle(e).outlineStyle !== 'none'), 'keyboard focus visible');
  await slider.press('Home'); await slider.press('ArrowRight');
  const surface = slider.locator('..'); let box = await surface.boundingBox();
  await page.mouse.move(box.x + box.width * .2, box.y + box.height * .5);
  await page.mouse.down(); await page.mouse.move(box.x + box.width * .75, box.y + box.height * .5, { steps: 8 }); await page.mouse.up();
  assert(Math.abs(Number(await slider.getAttribute('aria-valuenow')) - 75) < 3);
  // Cancellation cannot leave subsequent unpressed moves dragging the divider.
  await page.mouse.move(box.x + box.width * .4, box.y + box.height * .5); await page.mouse.down();
  await surface.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse' });
  const cancelled = await slider.getAttribute('aria-valuenow');
  await page.mouse.move(box.x + box.width * .9, box.y + box.height * .5); await page.mouse.up();
  assert.equal(await slider.getAttribute('aria-valuenow'), cancelled);
  if (mobile) {
    await slider.scrollIntoViewIfNeeded(); await pause(page); box = await surface.boundingBox();
    await gesture(page, box.x + box.width * .2, box.y + box.height * .5, box.width * .5, 0);
    assert(Number(await slider.getAttribute('aria-valuenow')) > 60, 'touch drag');
    const oldY = await page.evaluate(() => scrollY); box = await surface.boundingBox();
    await gesture(page, box.x + box.width * .5, box.y + box.height * .6, 0, -100);
    assert((await page.evaluate(() => scrollY)) > oldY + 25, 'native vertical touch scrolling');
  }
}
async function plannerAndContact(page) {
  const posts = []; page.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
  await page.goto(base + '/planner', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  assert(await page.getByText('Choose a project type to continue.', { exact: true }).count());
  for (const [choice, role] of [['New custom pool', 'radio'], ['Urban / courtyard', 'radio'], ['Modern', 'radio'], ['Family recreation', 'checkbox'], ['Family', 'radio'], ['Integrated spa', 'checkbox'], ['I need guidance', 'radio']]) {
    await page.getByRole(role, { name: choice, exact: false }).first().click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  }
  await page.getByLabel('Your name').fill('Browser Regression');
  await page.getByLabel('ZIP code').fill('79401');
  await page.getByLabel('Email', { exact: false }).first().fill('browser-check@example.invalid');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Build my concept' }).click();
  assert.match(await page.locator('h1').innerText(), /Here's your concept/);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download concept card' }).click();
  assert.match((await downloadPromise).suggestedFilename(), /\.txt$/);
  assert(await page.evaluate(() => Object.keys(localStorage).some(k => /planner/.test(k))));
  await page.goto(base + '/contact', { waitUntil: 'networkidle' });
  await page.locator('button[type=submit]').click();
  assert(await page.getByText('Please enter your name.', { exact: true }).isVisible());
  await page.getByLabel('Your name').fill('Browser Regression');
  await page.getByLabel('ZIP code').fill('79401');
  await page.getByLabel('Email', { exact: false }).first().fill('browser-check@example.invalid');
  await page.getByLabel('Project type').selectOption({ label: 'New custom pool' });
  await page.getByLabel('Preferred timing').selectOption({ label: 'Just exploring' });
  await page.getByRole('checkbox').check();
  await page.locator('button[type=submit]').click(); await page.waitForURL('**/thank-you');
  assert(await page.evaluate(() => JSON.parse(localStorage.getItem('apex-consultation-request')).name === 'Browser Regression'));
  assert.deepEqual(posts, [], 'prototype forms must stay local');
}
(async () => {
  fs.mkdirSync(output, { recursive: true }); const browser = await chromium.launch(); const results = [];
  try {
    for (const [name, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844], ['small-mobile', 320, 740]]) {
      const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
      const page = await context.newPage(); const errors = [];
      await page.addInitScript(() => {
        window.cinematicCLS = 0;
        new PerformanceObserver(list => list.getEntries().forEach(entry => {
          if (!entry.hadRecentInput) window.cinematicCLS += entry.value;
        })).observe({ type: 'layout-shift', buffered: true });
      });
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(base, { waitUntil: 'networkidle' });
      assert((await page.evaluate(() => window.cinematicCLS)) < .001, 'no material initial font/layout shift');
      assert.match(await page.locator('h1').innerText(), /Build the backyard\.\s*Create the memories\./);
      assert(await page.locator('.cinematic-hero__image').evaluate(e => e.complete && e.naturalWidth > 0 && /living-backyard-hero/.test(e.currentSrc)), 'clean reference-derived hero must load');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'hero has no horizontal overflow');
      const cta = await page.locator('.cinematic-hero__primary').boundingBox(); assert(cta.y + cta.height <= height, 'immediate CTA');
      const logo = page.locator('header img'); assert.match(await logo.getAttribute('src'), /apex-logo-approved.png/);
      assert(await logo.evaluate(e => e.complete && e.naturalWidth === 308));
      await page.screenshot({ path: path.join(output, `${name}-hero.png`) });
      await scrollTo(page, 400);
      assert(Math.abs(await page.locator('.cinematic-hero').evaluate(e => e.getBoundingClientRect().top) + 400) < 2, 'header scroll styling must not shift page flow');
      await page.screenshot({ path: path.join(output, `${name}-reveal.png`) });
      for (const [label, selector] of [['transition', '.memory-story'], ['memory', '.memory-story__scene'], ['craft', '.craft-story']]) {
        const y = await page.locator(selector).evaluate((e, offset) => scrollY + e.getBoundingClientRect().top - offset, label === 'transition' ? height * .35 : 85);
        await scrollTo(page, y); await page.screenshot({ path: path.join(output, `${name}-${label}.png`) });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      }
      const slider = page.getByRole('slider', { name: 'Inspect concept plan and illustrative completed space' });
      await slider.scrollIntoViewIfNeeded(); await pause(page);
      const rangeBox = await slider.boundingBox();
      await page.mouse.click(rangeBox.x + rangeBox.width * .2, rangeBox.y + rangeBox.height / 2);
      assert(await slider.evaluate(e => e === document.activeElement), 'range has native pointer focus');
      assert(Number(await slider.inputValue()) < 30, 'range accepts actual track click');
      await page.mouse.move(rangeBox.x + rangeBox.width * .2, rangeBox.y + rangeBox.height / 2);
      await page.mouse.down(); await page.mouse.move(rangeBox.x + rangeBox.width * .8, rangeBox.y + rangeBox.height / 2, { steps: 10 }); await page.mouse.up();
      assert(Number(await slider.inputValue()) > 70, 'range accepts mouse drag');
      if (width < 600) {
        await page.touchscreen.tap(rangeBox.x + rangeBox.width * .2, rangeBox.y + rangeBox.height / 2);
        assert(Number(await slider.inputValue()) < 30, 'range accepts touch track');
        assert(await slider.evaluate(e => e === document.activeElement), 'touch track leaves the native range focused');
        await gesture(page, rangeBox.x + rangeBox.width * .2, rangeBox.y + rangeBox.height / 2, rangeBox.width * .6, 0);
        assert(Number(await slider.inputValue()) > 70, 'range accepts touch drag');
      }
      for (let repeat = 0; repeat < 2; repeat++) {
        await slider.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await pause(page);
        await slider.focus(); await slider.press('Home'); assert.equal(await slider.inputValue(), '0');
        await slider.press('End'); assert.equal(await slider.inputValue(), '100');
        await page.mouse.wheel(0, 60); await pause(page); assert.equal(await slider.inputValue(), '100');
        await slider.press('Home');
        await slider.evaluate(e => e.blur());
        const beforeScroll = await slider.inputValue();
        await page.mouse.wheel(0, 200); await page.waitForTimeout(650);
        assert.equal(await slider.inputValue(), beforeScroll, 'manual range stays independent of scrolling after blur');
      }
      await page.getByRole('link', { name: 'See how we work', exact: true }).click(); await page.waitForURL('**/process');
      await page.goto(base, { waitUntil: 'networkidle' });
      await page.emulateMedia({ reducedMotion: 'reduce' }); await scrollTo(page, 0);
      assert.equal(await page.locator('.cinematic-hero__image').evaluate(e => getComputedStyle(e).transform), 'none');
      assert.equal(await slider.count(), 0, 'reduced motion uses the static comparison pair');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await scrollTo(page, 0);
      if (width < 600) {
        await page.getByRole('button', { name: 'Open menu' }).click();
        assert(await page.getByRole('navigation', { name: 'Mobile', exact: true }).isVisible());
        await page.keyboard.press('Escape');
        assert.equal(await page.getByRole('navigation', { name: 'Mobile', exact: true }).count(), 0, 'Escape dismisses menu');
        await page.getByRole('button', { name: 'Open menu' }).click();
        await page.getByRole('navigation', { name: 'Mobile', exact: true }).getByRole('link', { name: 'Pricing', exact: true }).click();
        await page.waitForURL('**/pricing');
        assert.equal(await page.getByRole('navigation', { name: 'Mobile', exact: true }).count(), 0, 'route dismisses menu');
        await page.goto(base, { waitUntil: 'networkidle' });
      }
      await page.locator('.cinematic-hero__primary').click(); await page.waitForURL('**/planner');
      await plannerAndContact(page);
      await page.goto(base + '/projects/caprock-horizon', { waitUntil: 'networkidle' }); await comparison(page, width < 600);
      // CDP touch injection and Playwright touchscreen use separate input sessions.
      // Verify navigation on a fresh document after the cancellation/gesture probe.
      await page.goto(base + '/projects/caprock-horizon', { waitUntil: 'networkidle' });
      const closingCTA = page.locator('section.caustic').getByRole('link', { name: 'Design My Backyard', exact: true });
      await closingCTA.scrollIntoViewIfNeeded(); await page.waitForTimeout(600);
      if (width < 600) await closingCTA.tap(); else await closingCTA.click();
      await page.waitForURL('**/planner');
      assert.deepEqual(errors, []); results.push({ viewport: `${width}x${height}`, controls: 'pass', routesAndForms: 'pass', errors });
      await context.close();
    }
    const nojs = await browser.newContext({ javaScriptEnabled: false }); const p = await nojs.newPage(); await p.goto(base);
    assert(await p.getByRole('heading', { name: 'Build the backyard. Create the memories.' }).isVisible());
    assert(await p.getByRole('heading', { name: 'Water', exact: true }).isVisible());
    assert(await p.getByText('A clear pool geometry anchors the space. Its edges shape where you swim, sit, and move through the yard.', { exact: true }).isVisible());
    assert(await p.getByRole('heading', { name: 'Shade', exact: true }).isVisible());
    assert(await p.getByText('A covered outdoor room gives the pool an everyday companion: a place to cool down, cook, and linger beyond the water.', { exact: true }).isVisible());
    assert(await p.getByRole('heading', { name: 'Gathering', exact: true }).isVisible());
    assert(await p.getByText('Water, shelter, and a place at the table work best as one design. Start with how you want to live outside.', { exact: true }).isVisible());
    assert(await p.getByText('Concept imagery is illustrative. Paired studies may not share exact geometry or depict a single completed project.', { exact: true }).isVisible());
    assert.equal(await p.getByRole('link', { name: 'Design My Backyard', exact: true }).getAttribute('href'), '/planner');
    assert(await p.getByRole('link', { name: /Call Apex/ }).isVisible()); await nojs.close();
    const failed = await browser.newContext(); const p2 = await failed.newPage(); await p2.route('**/media/**', route => route.abort()); await p2.goto(base);
    assert(await p2.locator('h1').isVisible()); assert(await p2.locator('.cinematic-hero__primary').isVisible()); await failed.close();
    const fallback = await browser.newContext(); const p3 = await fallback.newPage(); const fallbackErrors = [];
    p3.on('pageerror', e => fallbackErrors.push(e.message)); await p3.addInitScript(() => { delete window.IntersectionObserver; });
    await p3.goto(base, { waitUntil: 'networkidle' }); assert(await p3.locator('h1').isVisible()); assert.deepEqual(fallbackErrors, []); await fallback.close();
    const reduced = await browser.newContext({ reducedMotion: 'reduce' }); const p4 = await reduced.newPage();
    await p4.goto(base, { waitUntil: 'networkidle' });
    assert.equal(await p4.locator('.cinematic-hero__image').evaluate(e => getComputedStyle(e).transform), 'none');
    assert.equal(await p4.locator('.craft-story__frame').evaluate(e => getComputedStyle(e).clipPath), 'none'); await reduced.close();
    for (const width of [320, 390]) {
      const enlarged = await browser.newContext({ viewport: { width, height: 844 } }); const p5 = await enlarged.newPage();
      const cdp = await enlarged.newCDPSession(p5); await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
      await p5.goto(base, { waitUntil: 'networkidle' });
      const gap = await p5.locator('.memory-story__scene').evaluate(e => e.querySelector('figcaption').getBoundingClientRect().top - e.querySelector('.memory-story__copy').getBoundingClientRect().bottom);
      assert(gap > 20, '200% text disclosure must follow copy without overlap');
      assert(await p5.locator('.memory-story__scene').evaluate(e => e.getBoundingClientRect().right <= innerWidth), 'enlarged story stays in viewport');
      const escapedText = await p5.locator('.cinematic-hero__title, .memory-story h2, .craft-story h2').evaluateAll(headings => headings.flatMap(heading => {
        const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT); const outside = [];
        while (walker.nextNode()) {
          const range = document.createRange(); range.selectNodeContents(walker.currentNode);
          for (const rect of range.getClientRects()) if (rect.left < -1 || rect.right > innerWidth + 1) outside.push(walker.currentNode.textContent.trim());
        }
        return outside;
      }));
      assert.deepEqual(escapedText, [], '200% heading text must remain inside the viewport'); await enlarged.close();
    }
    const landscape = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    const lp = await landscape.newPage(); await lp.goto(base, { waitUntil: 'networkidle' });
    const landscapeCTA = await lp.locator('.cinematic-hero__primary').boundingBox();
    assert(landscapeCTA.y >= 0 && landscapeCTA.y + landscapeCTA.height <= 390, 'landscape CTA is immediately visible');
    assert.equal(await lp.locator('#outdoor-story').getAttribute('data-outdoor-mode'), 'static', 'landscape phone uses static story layout');
    assert(await lp.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'landscape has no horizontal overflow');
    await lp.screenshot({ path: path.join(output, 'landscape-hero.png') }); await landscape.close();
    for (const route of ['/planner', '/contact']) {
      const cold = await browser.newContext(); const cp = await cold.newPage(); const heroRequests = [];
      cp.on('request', r => { if (/living-backyard-hero/.test(r.url())) heroRequests.push(r.url()); });
      await cp.goto(base + route, { waitUntil: 'networkidle' });
      assert.deepEqual(heroRequests, [], 'cold form routes must not download the homepage hero'); await cold.close();
    }
    console.log(JSON.stringify({ results, noJavaScript: 'pass', failedMedia: 'pass', missingObserver: 'pass', reducedStartup: 'pass', enlargedText: 'pass', landscape: 'pass', coldFormRoutes: 'pass', screenshots: output }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
