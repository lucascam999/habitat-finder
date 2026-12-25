import { test, expect } from '@playwright/test';

// Offline mode: the service worker is on here (it is blocked in other specs).
test.use({ serviceWorkers: 'allow' });

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test('offline: save tonight, lose signal, the app still opens with its spots', async ({ page, context }) => {
  const errors = [];
  let offline = false;
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  // With no signal, unsaved map tiles fail to load; anything else is a bug.
  page.on('console', (msg) => { if (msg.type() === 'error' && !(offline && /Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(msg.text()))) errors.push(`console.error: ${msg.text()}`); });
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG, headers: { 'access-control-allow-origin': '*' } }));
  await context.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}', headers: { 'access-control-allow-origin': '*' } }));

  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  // Off and grey until tapped (Lucas, 21 Dec).
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'off');
  await page.evaluate(() => navigator.serviceWorker.ready);

  await page.evaluate(() => window.__hfOffline.saveNow());
  const meta = await page.evaluate(() => JSON.parse(localStorage.getItem('hf-offline')));
  expect(meta.spotIds.length).toBeGreaterThan(0);
  expect(meta.tiles).toBeGreaterThan(0);
  expect(meta.tiles).toBeLessThanOrEqual(900);
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'ready');

  offline = true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator(`#tab-tonight [data-score-id="${meta.spotIds[0]}"], #tab-tonight [data-spot-id="${meta.spotIds[0]}"]`).first()).toBeAttached();
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'offline');
  await page.locator('#offline-btn').click();
  await expect(page.locator('#offline-panel')).toContainText('No signal');
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

test('offline cloud: off by default, one tap downloads and turns it green, panel turns it off', async ({ page, context }) => {
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG, headers: { 'access-control-allow-origin': '*' } }));
  await context.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}', headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const btn = page.locator('#offline-btn');
  await expect(btn).toHaveAttribute('data-state', 'off');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
  await btn.click();
  await expect(btn).toHaveAttribute('data-state', 'ready', { timeout: 20000 });
  expect(await page.evaluate(() => localStorage.getItem('hf-offline-mode'))).toBe('always');
  await btn.click();
  await page.locator('[data-offline-off]').click();
  await expect(btn).toHaveAttribute('data-state', 'off');
  expect(await page.evaluate(() => localStorage.getItem('hf-offline'))).toBeNull();
});
