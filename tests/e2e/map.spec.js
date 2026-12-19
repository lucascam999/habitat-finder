import { test, expect } from '@playwright/test';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  page.on('requestfailed', (req) => errors.push(`request failed: ${req.url()}`));
  await page.route(/basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  testInfo.errors_ = errors;
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.errors_, 'console and page errors').toEqual([]);
});

async function openMap(page, query = '') {
  await page.goto(`/index.html${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
}

test('map: flat bushland zoomed out, zones from zoom 13, tap a zone @site', async ({ page }) => {
  await openMap(page);
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-zone-mode', 'bushland');
  await expect(box.locator('canvas')).toHaveCount(1);
  // Zoom to Darri Track on Cowan Creek, a council reserve with mapped vegetation.
  await page.evaluate(() => window.__hfMap.map.setView([-33.7193, 151.1501], 16, { animate: false }));
  await expect(box).toHaveAttribute('data-zone-mode', 'zones');
  const hit = await page.evaluate(async () => {
    const m = window.__hfMap.map;
    // Wait for zone tiles, then tap the centre of the first zone polygon in view.
    for (let i = 0; i < 50; i++) {
      let found = null;
      m.eachLayer((l) => {
        if (!found && l.feature && l.feature.properties.z && m.getBounds().contains(l.getBounds().getCenter())) found = l;
      });
      if (found) {
        const c = found.getBounds().getCenter();
        found.fire('click', { latlng: c, originalEvent: new MouseEvent('click') }, true);
        return true;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  });
  expect(hit).toBe(true);
  const card = page.locator('#map-info');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Zone');
  await expect(card).toContainText(/Wet forest|Woodland|Heath|Wetland/);
  await expect(card).toContainText(/Nearest spot: .+ km|never a guarantee/);
});

test('map: basemap switch and spot filters', async ({ page }) => {
  await openMap(page, '?data=tests/fixtures/good');
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-spot-count', '2');
  await page.locator('[data-basemap="satellite"]').click();
  await expect(box).toHaveAttribute('data-basemap', 'satellite');
  await page.locator('[data-filter="cruise"]').click();
  await expect(page.locator('[data-filter="cruise"]')).toHaveAttribute('aria-pressed', 'true');
  const n = Number(await box.getAttribute('data-spot-count'));
  expect(n).toBeLessThanOrEqual(2);
  await page.locator('[data-filter="all"]').click();
  await expect(box).toHaveAttribute('data-spot-count', '2');
});
