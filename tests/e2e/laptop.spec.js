// The app on a laptop: a wide, short screen with a mouse and a keyboard (Lucas, 30 Dec 2026).
import { test, expect } from '@playwright/test';
import { routeFakeForecast } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.use({ viewport: { width: 1440, height: 680 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false });

test.beforeEach(async ({ page }, info) => {
  info.errors_ = [];
  page.on('pageerror', (e) => info.errors_.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') info.errors_.push(m.text()); });
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.inaturalist\.org|raw\.githubusercontent\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await routeFakeForecast(page);
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
});
test.afterEach(async ({}, info) => { expect(info.errors_).toEqual([]); });

const top = (page) => page.evaluate(() => document.getElementById('sheet').scrollTop);
const tab = (page, name) => page.getByRole('tab', { name }).click();

test('pages keep to the middle and the ideal weather chart fits on the screen', async ({ page }) => {
  await tab(page, 'Plan');
  const chart = page.locator('#tab-plan .cc-matrix').first();
  if (!await chart.isVisible()) await page.locator('#tab-plan summary', { hasText: 'How close to ideal weather' }).click();
  const box = await chart.boundingBox();
  // Under the bar at the top, both axes at once.
  const room = await page.evaluate(() => innerHeight - document.querySelector('.topbar').getBoundingClientRect().bottom);
  expect(box.height).toBeLessThan(room - 40);
  for (const name of ['Me', 'Intel']) {
    await tab(page, name);
    const wide = await page.locator('.sheet > section:visible').boundingBox();
    expect(wide.width, name).toBeLessThanOrEqual(760);
    expect(Math.abs(wide.x + wide.width / 2 - (92 + 1440) / 2), name).toBeLessThan(12);
  }
});

test('the tabs run down the side, and Today and Plan put the spots beside the weather', async ({ page }) => {
  const dock = await page.locator('.dock').boundingBox();
  expect(dock.x).toBe(0);
  expect(dock.height).toBeGreaterThan(500);
  for (const [name, left, right] of [['Today', '#tab-tonight > .bt', '#tab-tonight > .q-body-list'], ['Plan', '#tab-plan > .plan-strip', '#tab-plan > .plan-daycard']]) {
    await tab(page, name);
    // The lists are drawn again as scores arrive, so ask until both are there.
    await expect.poll(async () => {
      const [l, r] = [await page.locator(left).boundingBox(), await page.locator(right).boundingBox()];
      return Boolean(l && r && r.x > l.x + l.width && r.y < 110);
    }, name).toBe(true);
  }
});

test('a spot shows its whole walk on the map beside its details, and the map comes back as it was', async ({ page }) => {
  const ready = page.locator('#map');
  await expect(ready).toHaveAttribute('data-map-ready', 'true');
  const before = await ready.boundingBox();
  const pin = await page.locator('.hf-spot').first().boundingBox();
  await page.locator('.spot-card').first().click();
  await expect(page.locator('#map .hf-route').first()).toBeVisible();
  const [map, info, line] = [await ready.boundingBox(), await page.locator('#sheet').boundingBox(), await page.locator('#map .hf-route.on').boundingBox()];
  expect(Math.abs(map.x + map.width - info.x)).toBeLessThan(2);
  expect(info.height).toBeGreaterThan(600);
  expect(line.x).toBeGreaterThan(map.x);
  expect(line.x + line.width).toBeLessThan(info.x);
  expect(line.y).toBeGreaterThan(map.y);
  expect(line.y + line.height).toBeLessThan(680);
  await page.locator('.sd-back').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  await expect.poll(async () => (await ready.boundingBox()).width).toBe(before.width);
  await expect.poll(async () => { const p = await page.locator('.hf-spot').first().boundingBox(); return Math.abs(p.x - pin.x) + Math.abs(p.y - pin.y); }).toBeLessThan(6);
});

test('the list of files an offline copy is made from does not stop at 250', async ({ page }) => {
  // The browser stops there unless asked for more, and the app loads more than that.
  const n = await page.evaluate(async () => {
    await Promise.all(Array.from({ length: 260 }, (_, i) => fetch(`manifest.webmanifest?${i}`).then((r) => r.text())));
    return performance.getEntriesByType('resource').length;
  });
  expect(n).toBeGreaterThan(400);
});

test('each tab keeps its own place, and the keyboard scrolls it', async ({ page }) => {
  await tab(page, 'Today');
  await expect(page.locator('#tab-tonight .bt-svg')).toBeVisible();
  await expect(page.locator('#tab-tonight .row').nth(5)).toBeAttached();
  await page.mouse.move(720, 340);
  await page.mouse.wheel(0, 700);
  await expect.poll(() => top(page)).toBe(700); // the wheel glides to a stop
  await tab(page, 'Plan');
  expect(await top(page)).toBe(0);
  await page.keyboard.press('PageDown');
  await expect.poll(() => top(page)).toBeGreaterThan(200);
  await tab(page, 'Today');
  await expect.poll(() => top(page)).toBe(700);
});

test('the spot cards on the map move with a wheel or a drag, and a drag opens nothing', async ({ page }) => {
  const row = page.locator('.spot-cards');
  await expect(row.locator('.spot-card').nth(6)).toBeAttached();
  const at = () => row.evaluate((n) => n.scrollLeft);
  const box = await row.boundingBox();
  const y = box.y + 30;
  await page.mouse.move(700, y);
  await page.mouse.wheel(0, 200);
  await expect.poll(at).toBeGreaterThan(150);
  const from = await at();
  await page.mouse.down();
  await page.mouse.move(500, y, { steps: 8 });
  await page.mouse.up();
  expect(await at()).toBeGreaterThan(from + 150);
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  await page.mouse.click(500, y);
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
});
