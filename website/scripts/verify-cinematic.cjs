// Run against `npm run preview -- --host 127.0.0.1 --port 4177`.
// Uses an externally available Playwright; adds no application dependency.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4177';
const output = process.env.SCREENSHOT_DIR || path.join(require('node:os').tmpdir(), 'apex-pr7');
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
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(base, { waitUntil: 'networkidle' });
      assert.match(await page.locator('h1').innerText(), /Build the backyard\.\s*Create the memories\./);
      const cta = await page.locator('.cinematic-hero__primary').boundingBox(); assert(cta.y + cta.height <= height, 'immediate CTA');
      const logo = page.locator('header img'); assert.match(await logo.getAttribute('src'), /apex-logo-approved.png/);
      assert(await logo.evaluate(e => e.complete && e.naturalWidth === 308));
      await page.screenshot({ path: path.join(output, `${name}-hero.png`) });
      const initial = await page.locator('.cinematic-hero__image').evaluate(e => getComputedStyle(e).transform);
      await scrollTo(page, 400); const moved = await page.locator('.cinematic-hero__image').evaluate(e => getComputedStyle(e).transform);
      assert.notEqual(moved, initial);
      for (const [label, selector] of [['transition', '.memory-story'], ['memory', '.memory-story__scene'], ['craft', '.craft-story']]) {
        const y = await page.locator(selector).evaluate(e => scrollY + e.getBoundingClientRect().top - 85);
        await scrollTo(page, y); await page.screenshot({ path: path.join(output, `${name}-${label}.png`) });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      }
      const slider = page.getByRole('slider', { name: 'Inspect concept plan and illustrative completed space' });
      for (let repeat = 0; repeat < 2; repeat++) {
        await slider.scrollIntoViewIfNeeded(); await slider.focus(); await slider.press('Home'); assert.equal(await slider.inputValue(), '0');
        await slider.press('End'); assert.equal(await slider.inputValue(), '100');
        await page.mouse.wheel(0, 60); await pause(page); assert.equal(await slider.inputValue(), '100');
        await slider.press('Tab'); await page.mouse.wheel(0, 200); await page.waitForTimeout(650);
        assert.notEqual(await slider.inputValue(), '100', 'scroll resumes after blur');
      }
      await page.emulateMedia({ reducedMotion: 'reduce' }); await scrollTo(page, 0);
      assert.equal(await page.locator('.cinematic-hero__image').evaluate(e => getComputedStyle(e).transform), 'none');
      assert.equal(await slider.count(), 0, 'static comparison alternative');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await scrollTo(page, 0);
      if (width < 600) { await page.getByRole('button', { name: 'Open menu' }).click(); assert(await page.getByRole('navigation', { name: 'Mobile', exact: true }).isVisible()); await page.getByRole('button', { name: 'Close menu' }).click(); }
      await page.locator('.cinematic-hero__primary').click(); await page.waitForURL('**/planner');
      await plannerAndContact(page);
      await page.goto(base + '/projects/caprock-horizon', { waitUntil: 'networkidle' }); await comparison(page, width < 600);
      assert.deepEqual(errors, []); results.push({ viewport: `${width}x${height}`, controls: 'pass', routesAndForms: 'pass', errors });
      await context.close();
    }
    const nojs = await browser.newContext({ javaScriptEnabled: false }); const p = await nojs.newPage(); await p.goto(base);
    assert(await p.getByRole('heading', { name: 'Build the backyard. Create the memories.' }).isVisible());
    assert(await p.getByRole('link', { name: /Call Apex/ }).isVisible()); await nojs.close();
    const failed = await browser.newContext(); const p2 = await failed.newPage(); await p2.route('**/media/**', route => route.abort()); await p2.goto(base);
    assert(await p2.locator('h1').isVisible()); assert(await p2.locator('.cinematic-hero__primary').isVisible()); await failed.close();
    console.log(JSON.stringify({ results, noJavaScript: 'pass', failedMedia: 'pass', screenshots: output }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
