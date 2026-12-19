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
  // Live scoring sources: empty answers, so tests never need the network.
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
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

test('map: mode toggles pick the best spots and the radius ring moves', async ({ page }) => {
  await openMap(page, '?data=tests/fixtures/good');
  const box = page.locator('#map');
  // Walk + night: only the made-up gully walk.
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await expect(page.locator('[data-map-spot="test-gully-walk"]')).toBeVisible();
  await page.locator('[data-toggle="mode"] [data-value="cruise"]').click();
  await expect(page.locator('[data-map-spot="test-park-cruise"]')).toBeVisible();
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await page.locator('[data-toggle="effort"] [data-value="hard"]').click();
  await expect(box).toHaveAttribute('data-spot-count', '0');
  await expect(page.locator('#map-info')).toContainText('No verified spots match');
  await page.locator('[data-toggle="effort"] [data-value="any"]').click();
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await expect(page.locator('#map-info')).toContainText('road cruise, night, any difficulty');

  // Radius from the start panel, then the ring handle shows it.
  await page.locator('#place-btn').click();
  await page.locator('[data-radius="50"]').click();
  await expect(page.locator('#place-btn')).toHaveText('Wahroonga, 50 km');
  await expect(page.locator('.hf-ring-handle')).toHaveText('50 km');

  await page.locator('[data-basemap="satellite"]').click();
  await expect(box).toHaveAttribute('data-basemap', 'satellite');
});

test('map: search a place to start from', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ results: [{ name: 'Testville', admin1: 'New South Wales', country_code: 'AU', latitude: -34.1, longitude: 151.05 }] })
  }));
  await openMap(page, '?data=tests/fixtures/good');
  await page.locator('#place-btn').click();
  await page.locator('#start-panel input').fill('Testville');
  await page.locator('.place-results button', { hasText: 'Testville' }).click();
  await expect(page.locator('#place-btn')).toHaveText('Testville, New South Wales, AU, 30 km');
  await expect(page.locator('#start-panel')).toBeHidden();
  // The made-up spots are about 45 km away, so none are in range.
  await expect(page.locator('#map')).toHaveAttribute('data-spot-count', '0');
});

test('map: real data switches from habitat ranking to tonight\'s scores @site', async ({ page }) => {
  await openMap(page);
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await expect(page.locator('#map-info')).toContainText("ranked on tonight's chances");
  const n = Number(await box.getAttribute('data-spot-count'));
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(10);
});
