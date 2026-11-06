// Run against the integrated production preview with PLAYWRIGHT_MODULE pointing
// at the repository's existing Playwright installation. No application deps added.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/nrsan/Nucleus/02_Projects/Apex/apex-website/node_modules/playwright');
const assert = require('node:assert/strict');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4178';
const chapters = ['water', 'shade', 'gathering'];

async function ready(page, expectedMode) {
  const root = page.locator('#outdoor-story');
  await root.waitFor({ state: 'attached' });
  await page.waitForFunction(() => document.querySelector('#outdoor-story')?.dataset.storyReady === 'true');
  if (expectedMode) await page.waitForFunction(mode => document.querySelector('#outdoor-story')?.dataset.outdoorMode === mode, expectedMode);
  return root;
}
async function scroll(page, y) {
  await page.evaluate(y => {
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo({ top: y, behavior: 'instant' });
  }, y);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => new Promise((resolve, reject) => {
    const started = performance.now();
    let previous = '';
    let stableFrames = 0;
    const sample = () => {
      const root = document.querySelector('#outdoor-story');
      const signature = root ? [root.dataset.activeChapter, ...[...root.querySelectorAll('[data-chapter]')].map(panel => {
        const style = getComputedStyle(panel), rect = panel.getBoundingClientRect();
        return [style.opacity, style.visibility, Math.round(rect.x * 10), Math.round(rect.y * 10)].join(':');
      })].join('|') : '';
      if (signature === previous) stableFrames += 1;
      else { previous = signature; stableFrames = 0; }
      if (stableFrames >= 8) resolve();
      else if (performance.now() - started > 6000) reject(new Error('story visual state did not settle after native scroll'));
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
}
async function noOverflow(page, label) {
  const dims = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  assert(dims.scroll <= dims.width, `${label}: horizontal overflow ${dims.scroll}px > ${dims.width}px`);
}
async function checkChapter(page, root, id) {
  await page.waitForFunction(id => {
    const story = document.querySelector('#outdoor-story');
    const panel = story?.querySelector(`[data-chapter="${id}"]`);
    return story?.dataset.activeChapter === id && panel && Number(getComputedStyle(panel).opacity) > 0.01;
  }, id, { timeout: 5000 });
  const panel = root.locator(`[data-chapter="${id}"]`);
  assert(await panel.count(), `chapter panel ${id} exists`);
  const state = await root.evaluate((el, id) => {
    const panel = el.querySelector(`[data-chapter="${id}"]`);
    const rect = panel.getBoundingClientRect();
    const style = getComputedStyle(panel);
    const text = [...panel.querySelectorAll('h1,h2,h3,p')].filter(n => n.getClientRects().length).map(n => n.innerText.trim()).join(' ');
    const image = panel.querySelector('img');
    return {
      active: el.dataset.activeChapter,
      hidden: panel.getAttribute('aria-hidden'),
      opacity: Number(style.opacity),
      display: style.display,
      visibility: style.visibility,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      text,
      image: image ? { complete: image.complete, width: image.naturalWidth } : null,
      overlap: [...el.querySelectorAll('[data-chapter]')].filter(other => other !== panel).some(other => {
        const a = other.getBoundingClientRect(), b = rect;
        return Number(getComputedStyle(other).opacity) > 0.9 && a.width > 0 && a.height > 0 && Math.min(a.right,b.right) > Math.max(a.left,b.left) && Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top);
      }),
    };
  }, id);
  assert.equal(state.active, id, `active chapter is ${id}`);
  assert.notEqual(state.display, 'none', `${id} copy remains displayed`);
  assert.notEqual(state.visibility, 'hidden', `${id} copy remains visible`);
  assert(state.opacity > 0.01, `${id} copy is not fully transparent`);
  assert(state.text.length > 0, `${id} has visible copy`);
  assert(!state.overlap, `inactive story copy does not overlap active ${id} copy`);
  if (state.image) assert(state.image.complete && state.image.width > 0, `${id} image loaded`);
  return state;
}
async function pinnedDesktop(page) {
  const root = await ready(page, 'pinned');
  await page.waitForFunction(() => [...document.querySelectorAll('#outdoor-story img')].every(image => image.complete), undefined, { timeout: 10000 });
  const stage = root.locator('.outdoor-story__stage');
  assert.equal(await stage.count(), 1, 'one pinned story stage');
  const spacers = root.locator('.pin-spacer');
  assert.equal(await spacers.count(), 1, 'one GSAP pin spacer owns the stage');
  const extent = await spacers.evaluate(el => {
    const stageNode = el.querySelector('.outdoor-story__stage');
    const spacerRect = el.getBoundingClientRect();
    const stageHeight = stageNode.getBoundingClientRect().height;
    return { start: scrollY + spacerRect.top, runway: spacerRect.height - stageHeight };
  });
  assert(extent.runway > page.viewportSize().height, 'pinned story has a measurable scroll runway');

  // Native document scroll samples both directions across the pinned range.
  const samples = [];
  for (const fraction of [0.04, 0.18, 0.34, 0.50, 0.66, 0.82, 0.96]) {
    await scroll(page, extent.start + extent.runway * fraction);
    const active = await root.getAttribute('data-active-chapter');
    assert(chapters.includes(active), `forward sample has valid chapter: ${active}`);
    await checkChapter(page, root, active);
    samples.push(active);
    await noOverflow(page, `forward progress ${fraction}`);
  }
  assert.deepEqual([...new Set(samples)], chapters, `forward progress covers each chapter: ${samples}`);
  const reverse = [];
  for (const fraction of [0.92, 0.74, 0.56, 0.38, 0.20, 0.02]) {
    await scroll(page, extent.start + extent.runway * fraction);
    const active = await root.getAttribute('data-active-chapter');
    assert(chapters.includes(active), `reverse sample has valid chapter: ${active}`);
    await checkChapter(page, root, active);
    reverse.push(active);
    await noOverflow(page, `reverse progress ${fraction}`);
  }
  assert.deepEqual([...new Set(reverse)], [...chapters].reverse(), `reverse progress restores chapter order: ${reverse}`);

  // Inspect the actual composited copy during transitions, not only chapter labels.
  for (let step = 0; step <= 24; step++) {
    await scroll(page, extent.start + extent.runway * step / 24);
    const composited = await root.locator('[data-chapter]').evaluateAll(panels => panels.map(panel => {
      const parent = getComputedStyle(panel);
      const copy = getComputedStyle(panel.querySelector('.outdoor-story__copy'));
      return { image: parent.visibility !== 'hidden' && Number(parent.opacity) > 0.05, copy: parent.visibility !== 'hidden' && copy.visibility !== 'hidden' && Number(parent.opacity) * Number(copy.opacity) > 0.05 };
    }));
    assert(composited.some(panel => panel.image), 'scrolling never leaves an empty scene');
    assert(composited.filter(panel => panel.copy).length <= 1, 'chapter copy never overlaps during a transition');
  }

  await root.getByRole('button', { name: 'Show Water chapter' }).click();
  await page.waitForFunction(() => document.querySelector('#outdoor-story')?.dataset.activeChapter === 'water');
  const hiddenCTA = root.locator('[data-chapter="gathering"] a');
  assert.equal(await hiddenCTA.evaluate(el => { el.focus({ preventScroll: true }); return document.activeElement === el; }), false, 'hidden Gathering CTA cannot acquire focus');

  for (const id of chapters) {
    const nav = root.getByRole('button', { name: new RegExp(`Show ${id} chapter`, 'i') });
    assert.equal(await nav.count(), 1, `native button navigates to ${id}`);
    await nav.focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(id => document.querySelector('#outdoor-story')?.dataset.activeChapter === id, id);
    await checkChapter(page, root, id);
  }

  // A hidden panel's links and controls must not enter keyboard focus order.
  const active = await root.getAttribute('data-active-chapter');
  for (const id of chapters.filter(id => id !== active)) {
    const panel = root.locator(`[data-chapter="${id}"]`);
    const inertOrHidden = await panel.evaluate(el => el.hasAttribute('inert') || el.inert || el.getAttribute('aria-hidden') === 'true');
    const candidates = root.locator(`[data-chapter="${id}"] a, [data-chapter="${id}"] button, [data-chapter="${id}"] input, [data-chapter="${id}"] [tabindex]:not([tabindex="-1"])`);
    if (await candidates.count()) assert(inertOrHidden, `${id} panel containing controls is inert or aria-hidden`);
    for (const el of await candidates.all()) {
      const removedFromTabOrder = await el.evaluate(node => node.tabIndex < 0 || node.hasAttribute('disabled'));
      assert(inertOrHidden || removedFromTabOrder, `${id} inactive control is removed from tab order`);
    }
  }
  const gatherButton = root.getByRole('button', { name: /Show gathering chapter/i });
  await gatherButton.focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#outdoor-story')?.dataset.activeChapter === 'gathering');
  const cta = root.getByRole('link', { name: 'Design My Backyard', exact: true });
  await cta.focus(); assert(await cta.evaluate(el => el === document.activeElement), 'final CTA can receive keyboard focus');
  assert.equal(await cta.getAttribute('href'), '/planner');
  assert(await cta.evaluate(el => el.tabIndex >= 0), 'final CTA is keyboard reachable');
  await page.keyboard.press('Enter'); await page.waitForURL('**/planner');
}
async function stacked(page, mode) {
  const root = await ready(page, mode);
  assert.equal(await page.locator('.pin-spacer').count(), 0, `${mode} story is stacked without a pin spacer`);
  for (const id of chapters) {
    const panel = root.locator(`[data-chapter="${id}"]`);
    await panel.scrollIntoViewIfNeeded();
    assert(await panel.isVisible(), `${mode} ${id} chapter is visible in stacked layout`);
    assert((await panel.innerText()).trim().length > 0, `${mode} ${id} chapter has copy`);
  }
  assert(await root.getByRole('link', { name: 'Design My Backyard', exact: true }).isVisible(), `${mode} final CTA visible`);
  await noOverflow(page, mode);
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(base, { waitUntil: 'networkidle' });
    await pinnedDesktop(page);
    await page.goto(base, { waitUntil: 'networkidle' }); await ready(page, 'pinned');

    const boundaryContext = await browser.newContext({ viewport: { width: 1024, height: 640 } });
    const boundaryPage = await boundaryContext.newPage();
    await boundaryPage.goto(base, { waitUntil: 'networkidle' }); await ready(boundaryPage, 'pinned');
    assert.equal(await boundaryPage.locator('.pin-spacer').count(), 1, '1024x640 desktop pins');
    await boundaryPage.getByRole('button', { name: 'Show Gathering chapter' }).click();
    await boundaryPage.waitForFunction(() => document.querySelector('#outdoor-story')?.dataset.activeChapter === 'gathering');
    const compactCTA = await boundaryPage.locator('.outdoor-story__cta').boundingBox();
    assert(compactCTA.y >= 76 && compactCTA.y + compactCTA.height <= 640, 'compact desktop CTA fits below navigation');
    await boundaryPage.setViewportSize({ width: 1024, height: 639 }); await ready(boundaryPage, 'static');
    assert.equal(await boundaryPage.locator('.pin-spacer').count(), 0, 'height below 640 uses stacked mode');
    await boundaryContext.close();

    // Loading may complete after someone has already started reading a later stacked panel.
    for (const delayed of ['image', 'font']) {
      const late = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const lp = await late.newPage(); let release;
      const gate = new Promise(resolve => { release = resolve; });
      await lp.route(delayed === 'image' ? '**/media/projects/pavilion-hero.jpg' : '**/*.{woff,woff2}', async route => { await gate; await route.continue(); });
      await lp.goto(base, { waitUntil: 'domcontentloaded' });
      await lp.locator('[data-chapter="shade"]').waitFor();
      await lp.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; const panel = document.querySelector('[data-chapter="shade"]'); window.scrollTo(0, scrollY + panel.getBoundingClientRect().top); });
      release(); await ready(lp, 'static');
      assert.equal(await lp.locator('.pin-spacer').count(), 0, `late ${delayed} does not replace a scene already being read`);
      assert.equal(await lp.locator('[data-chapter="shade"]').getAttribute('aria-hidden'), 'false');
      assert.equal(await lp.locator('[data-chapter="shade"]').evaluate(el => el.inert), false);
      await late.close();
    }

    for (const [width, height] of [[1024, 640], [1440, 900]]) {
      const enlarged = await browser.newContext({ viewport: { width, height } });
      const ep = await enlarged.newPage(); const cdp = await enlarged.newCDPSession(ep);
      await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
      await ep.goto(base, { waitUntil: 'networkidle' }); await ready(ep, 'static');
      assert.equal(await ep.locator('.pin-spacer').count(), 0, '200% text uses a readable stack instead of a clipped pin');
      const clipped = await ep.locator('.outdoor-story__copy').evaluateAll(copies => copies.filter(copy => copy.scrollWidth > copy.clientWidth + 1 || copy.scrollHeight > copy.clientHeight + 1).length);
      assert.equal(clipped, 0, 'enlarged chapter copy fits its natural-flow panels');
      const enlargedCTA = ep.locator('.outdoor-story__cta'); await enlargedCTA.scrollIntoViewIfNeeded();
      await enlargedCTA.focus(); assert(await enlargedCTA.evaluate(el => el === document.activeElement), 'enlarged CTA remains focusable');
      await enlarged.close();
    }

    // Repeated viewport mode changes must revert/recreate exactly one pin.
    for (let cycle = 0; cycle < 2; cycle++) {
      await page.setViewportSize({ width: 390, height: 844 }); await stacked(page, 'static');
      await page.setViewportSize({ width: 1440, height: 900 }); await ready(page, 'pinned');
      assert.equal(await page.locator('.pin-spacer').count(), 1, `resize cycle ${cycle} has one pin`);
      await noOverflow(page, `resize cycle ${cycle} desktop`);
    }
    await page.setViewportSize({ width: 320, height: 740 }); await stacked(page, 'static');
    await page.setViewportSize({ width: 1440, height: 900 }); await ready(page, 'pinned');
    assert.equal(await page.locator('.pin-spacer').count(), 1, 'return from small mobile leaves one pin');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await ready(page, 'static');
    assert.equal(await page.locator('.pin-spacer').count(), 0, 'reduced motion reverts pin');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await ready(page, 'pinned');
    assert.equal(await page.locator('.pin-spacer').count(), 1, 'restoring motion recreates one pin');

    // A route change unmounts the pinned scene; returning mounts one fresh scene.
    await page.goto(base + '/process', { waitUntil: 'networkidle' });
    assert.equal(await page.locator('#outdoor-story').count(), 0, 'story unmounts on another route');
    await page.goto(base, { waitUntil: 'networkidle' }); await ready(page, 'pinned');
    assert.equal(await page.locator('.pin-spacer').count(), 1, 'remounted story is not stuck or duplicated');

    // Mobile and reduced-motion views stay stacked and all chapter copy is readable.
    await page.setViewportSize({ width: 390, height: 844 }); await stacked(page, 'static');
    await page.emulateMedia({ reducedMotion: 'reduce' }); await stacked(page, 'static');

    // Block all images and fonts; text/navigation must still work without errors.
    const fallbackContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const fallback = await fallbackContext.newPage(); const fallbackErrors = [];
    fallback.on('pageerror', error => fallbackErrors.push(error.message));
    await fallback.route('**/media/**', route => route.abort());
    await fallback.route('**/*.{woff,woff2}', route => route.abort());
    await fallback.goto(base, { waitUntil: 'networkidle' }); await stacked(fallback, 'static');
    assert.deepEqual(fallbackErrors, [], 'failed images and fonts do not break story');
    await fallbackContext.close();

    assert.deepEqual(errors, [], 'desktop story emits no browser errors');
    console.log(JSON.stringify({ status: 'pass', pinned: 'forward/reverse native scroll and keyboard chapters', responsive: '320/390/1440 resize cycles', reducedMotion: 'revert and restore', lifecycle: 'route unmount/remount', fallbacks: 'failed media/fonts', errors }, null, 2));
    await context.close();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
