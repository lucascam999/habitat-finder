import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
import { routeFakeForecast } from './fake-forecast.js';

// Kept scores are read only on the live site, so this serves the real app under
// a made-up github.io address. The scores and the find are made up too.
const LIVE = 'https://example.github.io';
const LOCAL = 'http://127.0.0.1:4173';
const RAW = 'https://raw.githubusercontent.com/lucascam999/habitat-finder';
const AREA = 'sydney';

test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

async function openToday(page, kept, unread = false) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.addInitScript(() => localStorage.setItem('hf.phone.v1', 'before'));
  await page.route(/.*/, (route) => (/\.(png|jpe?g)|tile|MapServer/i.test(route.request().url())
    ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' })
    : route.fulfill({ contentType: 'application/json', body: '{}' })));
  await routeFakeForecast(page);
  await page.route(`${LIVE}/**`, async (route) => {
    const u = new URL(route.request().url());
    const response = await route.fetch({ url: `${LOCAL}${u.pathname}${u.search}` });
    if (unread && u.pathname.startsWith('/data/areas/')) await route.fulfill({ json: { ...(await response.json()), sightings: [] } });
    else await route.fulfill({ response });
  });
  if (kept) await page.route(`${RAW}/recently/areas/${AREA}.json`, (route) => route.fulfill({ json: kept }));
  await page.goto(`${LIVE}/index.html`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30000 });
  await page.locator('.dock [data-tab="tonight"]').click();
  return errors;
}

/** Yesterday's top score at one spot in reach. */
async function made(page) {
  const { spots } = await (await page.request.get(`${LOCAL}/data/areas/${AREA}.json`)).json();
  const spot = spots.find((s) => s.name === 'The Duckhole');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  const day = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const one = (s, ks) => ({ s: [s], b: [null], w: [[21, 76, 35, 0]], ks: [ks], kb: [null] });
  return { schemaVersion: 1, savedAt: new Date().toISOString(), scale: 'made up', since: day, days: [day], spots: { [spot.id]: { night: one(83, [70, 60, 52]), day: one(47, [null, 44, 31]) } } };
}

test('recently: opens to a row a night, follows Day and Night and the animal picked, and stays open', async ({ page }) => {
  const errors = await openToday(page, await made(page));
  const card = page.locator('[data-recently]');
  await expect(card.locator('.l7-row').first()).toBeHidden();
  // Under the verdict and above the picks, on the first screen (Lucas, 30 Dec 2026).
  await expect.poll(() => page.evaluate(() => {
    const [verdict, recent, picks] = ['[data-night-verdict]', '[data-recently]', '#tab-tonight .q-body-list'].map((sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? NaN);
    return verdict < recent && recent < picks && recent < window.innerHeight;
  })).toBe(true);
  await card.locator('summary').click();
  await expect(card.locator('.l7-row')).toHaveCount(7);
  await expect(card.locator('.l7-row').first()).toContainText('Night score 83/100, The Duckhole');
  await expect(card.locator('.l7-row').first()).toContainText('still coming in');
  await expect(card.locator('.l7-score')).toHaveCount(1);
  await page.locator('#tab-tonight [data-when="day"]').click();
  await expect(page.locator('[data-recently="day"]')).toHaveAttribute('open', '');
  await expect(page.locator('[data-recently="day"] .l7-row').first()).toContainText('Day score 47/100');
  // The score follows the kind of animal picked (Lucas, 30 Dec 2026).
  await page.locator('#tab-tonight [data-pick="snakes"]').click();
  await expect(page.locator('[data-recently] .l7-row').first()).toContainText('Day snake score 31/100');
  await page.locator('#tab-tonight [data-when="night"]').click();
  await page.locator('#tab-tonight [data-pick="frogs"]').click();
  await expect(page.locator('[data-recently] .l7-row').first()).toContainText('Night frog score 70/100');
  expect(errors).toEqual([]);
});

test('recently: spots whose sightings were never read are not called empty', async ({ page }) => {
  const errors = await openToday(page, null, true);
  await page.locator('[data-recently] summary').click();
  await expect(page.locator('[data-recently] summary')).toContainText('Finds are not read here yet');
  await expect(page.locator('[data-recently]')).not.toContainText('No finds posted');
  expect(errors).toEqual([]);
});

test('recently: still works when nothing was kept', async ({ page }) => {
  const errors = await openToday(page, null);
  await page.locator('[data-recently] summary').click();
  await expect(page.locator('[data-recently] .l7-row')).toHaveCount(7);
  await expect(page.locator('[data-recently] .l7-score')).toHaveCount(0);
  expect(errors).toEqual([]);
});
