import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
import { routeFakeForecast } from './fake-forecast.js';

// The newest sightings are read only on the live site, so these tests serve the
// real app under a made-up github.io address. The new sighting is made up too.
const LIVE = 'https://example.github.io';
const LOCAL = 'http://127.0.0.1:4173';

// A file still on its way when a test ends is not a fault.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

async function openLive(page, answer) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.addInitScript(() => localStorage.setItem('hf.phone.v1', 'before'));
  // Anything outside the app gets an empty answer; later routes win over earlier ones.
  await page.route(/.*/, (route) => (/\.(png|jpe?g)|tile|MapServer/i.test(route.request().url())
    ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' })
    : route.fulfill({ contentType: 'application/json', body: '{}' })));
  await routeFakeForecast(page);
  await page.route(`${LIVE}/**`, async (route) => {
    const u = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: `${LOCAL}${u.pathname}${u.search}` }) });
  });
  const daily = await (await page.request.get(`${LOCAL}/data/sightings.json`)).json();
  const feed = daily.spots.find((f) => f.records.length > 0 && f.records.length < 50);
  await page.route(/raw\.githubusercontent\.com\/.*\/new-sightings\.json/, (route) => answer(route, feed, daily));
  await page.goto(`${LIVE}/index.html#spot=${feed.id}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30000 });
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
  return { feed, daily, errors };
}

const hoursAgo = (n) => new Date(Date.now() - n * 3600000).toISOString();
const posted = () => ({ taxonId: 1, name: 'Madeup species', commonName: 'Made-up Frog', observed: new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date()), time: '21:06', grade: 'needs_id', obscured: false, url: 'https://www.inaturalist.org/observations/999999999999' });
const file = (feed, daily, checkedAt) => ({ schemaVersion: 1, checkedAt, base: daily.checked, spots: { [feed.id]: [posted()] } });

test('new sightings: a find posted since the daily refresh shows on its spot', async ({ page }) => {
  const { feed, errors } = await openLive(page, (route, f, daily) => route.fulfill({ json: file(f, daily, hoursAgo(1)) }));
  const card = page.locator('#tab-spot [data-sightings]');
  await expect(card).toContainText(`${feed.last90Days + 1} records within`);
  await expect(card).toContainText('Made-up Frog');
  await expect(card).toContainText('Checked ');
  await expect(card.locator('[data-sightings-stale]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('new sightings: the spot says so when the checks have stopped', async ({ page }) => {
  const { errors } = await openLive(page, (route, f, daily) => route.fulfill({ json: file(f, daily, hoursAgo(20)) }));
  await expect(page.locator('#tab-spot [data-sightings-stale]')).toContainText('newer finds may be missing');
  expect(errors).toEqual([]);
});

test('new sightings: no answer leaves the daily list', async ({ page }) => {
  const { feed } = await openLive(page, (route) => route.abort());
  await expect(page.locator('#tab-spot [data-sightings]')).toContainText(`${feed.last90Days} record`);
});
