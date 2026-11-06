// Run against the production preview. Uses external Playwright, like verify-cinematic.cjs.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4177';
const output = process.env.SCREENSHOT_DIR || path.join(require('node:os').tmpdir(), 'apex-content-cleanup');
const sitemap = fs.readFileSync(path.join(__dirname, '../public/sitemap.xml'), 'utf8');
const routes = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => new URL(match[1]).pathname);
const retired = ['/pools/fiberglass', '/insights/concrete-vs-fiberglass', '/projects/compact-resort'];
const obsoleteBrand = /apex-lion|apex-logo-supplied|apex-logo-transparent/;

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage(); const errors = []; const internalLinks = new Set();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    for (const route of routes) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      assert(await page.locator('h1').isVisible(), `route renders: ${route}`);
      const content = await page.locator('body').innerText();
      assert(!/fiberglass/i.test(content), `no retired service copy: ${route}`);
      assert(!/fiberglass/i.test(await page.title()), `no retired title: ${route}`);
      assert(!/fiberglass/i.test((await page.locator('meta[name=description]').getAttribute('content')) || ''), `no retired metadata: ${route}`);
      assert.equal(await page.locator('link[rel=icon]').getAttribute('href'), '/media/apex-logo-approved.png');
      const media = await page.locator('img').evaluateAll(async images => {
        images.forEach(image => { image.loading = 'eager'; });
        await Promise.all(images.map(image => image.decode().catch(() => {})));
        return images.map(image => ({ src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0 }));
      });
      assert.deepEqual(media.filter(image => !image.loaded), [], `all images load: ${route}`);
      assert(!media.some(image => obsoleteBrand.test(image.src)), `no old logo images: ${route}`);
      const branded = media.filter(image => /apex-/.test(image.src));
      assert(branded.length >= 2 && branded.every(image => image.src === '/media/apex-logo-approved.png'), `approved brand everywhere: ${route}`);
      for (const href of await page.locator('a[href]').evaluateAll(links => links.map(link => link.getAttribute('href')))) {
        if (!href.startsWith('/')) continue;
        const linkedRoute = new URL(href, base).pathname;
        assert(!retired.includes(linkedRoute), `no link to retired content: ${route}`);
        internalLinks.add(linkedRoute);
      }
      if (route === '/') {
        assert(!/investment transparency/i.test(content), 'investment section removed');
        assert.equal(await page.getByRole('heading', { name: 'Honest numbers, before the first meeting.', exact: true }).count(), 0);
      }
      if (route === '/about' || route === '/projects/family-pavilion') {
        await page.screenshot({ path: path.join(output, route === '/about' ? 'desktop-about.png' : 'desktop-pavilion.png'), fullPage: true });
      }
    }
    for (const route of internalLinks) assert(routes.includes(route) || route === '/thank-you', `internal target exists: ${route}`);
    for (const route of retired) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      assert.match(await page.locator('h1').innerText(), /page|found|lost/i, 'retired route has normal not-found fallback');
      assert(!/fiberglass/i.test(await page.locator('body').innerText()));
    }
    assert.deepEqual(errors, [], 'no page or console errors across site');
    await context.close();
    for (const width of [390, 320]) {
      const mobile = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
      const p = await mobile.newPage(); await p.goto(base + '/about', { waitUntil: 'networkidle' });
      assert(await p.locator('img[src="/media/apex-logo-approved.png"]').count() > 2, 'About marks replaced');
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'About has no horizontal overflow');
      await p.screenshot({ path: path.join(output, `about-${width}.png`), fullPage: true });
      await mobile.close();
    }
    console.log(JSON.stringify({ sitemapRoutes: routes.length, internalTargets: internalLinks.size, allRouteCopyMediaBrand: 'pass', retiredRoutes: 'pass', mobileAbout: 'pass', errors, screenshots: output }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
