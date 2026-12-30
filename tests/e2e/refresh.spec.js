import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
import { routeFakeForecast } from './fake-forecast.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  page.errors_ = errors;
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  // Live scoring sources: empty answers, so tests never need the network.
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com|api\.met\.no/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
  await routeFakeForecast(page);
  testInfo.errors_ = errors;
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.errors_, 'console and page errors').toEqual([]);
});

// Pulling down to refresh reloads the page: you come back to where you were (Lucas, 26 Dec).
const ready = (page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
// By id, not label: labels change.
const tab = (page, id) => page.locator(`[role="tab"][data-tab="${id}"]`);
const view = (page, v) => expect(page.locator('body')).toHaveAttribute('data-view', v);
const scrollTo = (page, y) => page.evaluate((top) => { document.getElementById('sheet').scrollTop = top; }, y);
// Leaving or refreshing cancels whatever is still loading, which the browser reports as aborted requests.
// Only those, and only while leaving, are dropped: anything else still fails the test.
async function leaving(page, go) {
  const before = page.errors_.length;
  await go();
  const during = page.errors_.splice(before);
  page.errors_.push(...during.filter((e) => !e.endsWith('(net::ERR_ABORTED)')));
}
async function refresh(page) {
  await leaving(page, () => page.reload());
  await ready(page);
}
const scrolled = (page) => page.evaluate(() => Math.round(document.getElementById('sheet').scrollTop));
// The app stops correcting within 2 px, so allow a few either way. The place comes back once the list
// is drawn, which needs every spot scored: allow the same wait as the first load of Today below.
const scrolledNear = (page, top) => expect.poll(async () => Math.abs((await scrolled(page)) - top), { timeout: 15000 }).toBeLessThanOrEqual(5);

// Two tests, not one: each refresh loads the whole app again, and six loads ran close to the time limit.
test('refresh: Today, Plan and Me stay put with their scroll and filters @site', async ({ page }) => {
  // Real data, loaded and scored: up to 38 s on a slow GitHub machine with 800 spots. This checks behaviour, not speed.
  test.setTimeout(60000);
  await page.goto('/index.html');
  await ready(page);
  await view(page, 'map');
  await tab(page, 'tonight').click();
  await page.locator('[data-more-picks]').click({ timeout: 15000 }); // asked for once, and still there after a refresh
  await expect(page.locator('#tab-tonight details.q-item').nth(5)).toBeVisible();
  // The day chart fills in after the list and pushes it down. The browser then moves the scroll to
  // keep the same spots in view, so scroll only once the chart is in.
  await expect(page.locator('#tab-tonight .bt')).not.toHaveClass(/bt-wait/, { timeout: 15000 });
  await scrollTo(page, 400);
  await refresh(page);
  await view(page, 'tonight');
  await scrolledNear(page, 400);

  await tab(page, 'plan').click();
  await page.locator('#tab-plan [data-pick="frogs"]').click();
  await refresh(page);
  await view(page, 'plan');
  // Plan scores every spot for the week before it draws, so allow the same wait as Today above.
  await expect(page.locator('#tab-plan [data-pick="frogs"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });

  await tab(page, 'me').click();
  await page.locator('[data-me-pane="life"]').click();
  await refresh(page);
  await view(page, 'me');
  await expect(page.locator('[data-me-pane="life"]')).toHaveAttribute('aria-pressed', 'true');
});

test('refresh: Intel stays put with its search and open species @site', async ({ page }) => {
  await page.goto('/index.html');
  await ready(page);
  await tab(page, 'intel').click();
  await page.locator('#tab-intel .in-search').first().fill('gecko');
  await refresh(page);
  await view(page, 'intel');
  await expect(page.locator('#tab-intel .in-search').first()).toHaveValue('gecko');
  await page.locator('#tab-intel .in-list .in-row:visible').first().click();
  await expect(page).toHaveURL(/#species=/);
  const url = page.url();
  const name = await page.locator('#tab-intel h2').first().textContent();
  await refresh(page);
  await view(page, 'intel');
  expect(page.url()).toBe(url);
  await expect(page.locator('#tab-intel h2').first()).toHaveText(name);
});

test('refresh: an open spot and the map come back as they were @site', async ({ page }) => {
  // Real data, loaded and scored: up to 38 s on a slow GitHub machine with 800 spots. This checks behaviour, not speed.
  test.setTimeout(60000);
  await page.goto('/index.html');
  await ready(page);
  await page.evaluate(() => window.__hfMap.map.setView([-33.6, 151.2], 14, { animate: false }));
  await refresh(page);
  await view(page, 'map');
  expect(await page.evaluate(() => { const m = window.__hfMap.map; return [m.getZoom(), m.getCenter().lat.toFixed(2), m.getCenter().lng.toFixed(2)]; })).toEqual([14, '-33.60', '151.20']);

  await tab(page, 'tonight').click();
  const row = page.locator('#tab-tonight details.q-item').first();
  await row.locator(':scope > summary').click();
  await row.locator('.q-open').click();
  await view(page, 'spot');
  const spot = await page.locator('#tab-spot').getAttribute('data-spot');
  await scrollTo(page, 300);
  await refresh(page);
  await view(page, 'spot');
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', spot);
  await scrolledNear(page, 300);
  await page.locator('#tab-spot .sd-back').first().click();
  await view(page, 'tonight');
});

test('refresh: Today keeps Day or Night @site', async ({ page }) => {
  // Real data, loaded and scored: up to 38 s on a slow GitHub machine with 800 spots. This checks behaviour, not speed.
  test.setTimeout(60000);
  await page.goto('/index.html');
  await ready(page);
  await tab(page, 'tonight').click();
  for (const time of ['day', 'night']) {
    const pick = page.locator(`#tab-tonight [data-when="${time}"]`);
    await page.locator('#tab-tonight .tool-fold > summary').click();
    await pick.click();
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await refresh(page);
    await view(page, 'tonight');
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(`#day-night [data-when="${time}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
});

test('old Dusk, All and Late night choices kept on a phone move over cleanly @site', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/index.html');
  await ready(page);
  const summary = page.locator('#filter-btn');
  await expect(summary).toHaveAttribute('aria-label', /^Filters:/);
  // Written and reloaded in one go: a score arriving in between would save the filter on screen over it.
  const kept = async (time) => {
    await leaving(page, () => Promise.all([page.waitForEvent('load'), page.evaluate((t) => {
      const k = 'hf.mapFilter.v1';
      const f = JSON.parse(localStorage.getItem(k));
      Object.assign(f.filter, { time: t, late: true, mode: 'walk' });
      delete f.modes;
      localStorage.setItem(k, JSON.stringify(f));
      location.reload();
    }, time)]));
    await ready(page);
    await expect(summary).toHaveAttribute('aria-label', 'Filters: Walks and cruises, All animals, Any difficulty');
  };
  const on = (time) => expect(page.locator(`#day-night [data-when="${time}"]`)).toHaveAttribute('aria-pressed', 'true');
  await kept('dusk');
  await on('day');
  await kept('all');
  await on('night');
  await kept('night');
  await on('night');
  // From then on the choice is kept.
  await page.evaluate(() => window.__hfMap.setFilter({ mode: 'walk' }));
  await refresh(page);
  await expect(summary).toHaveAttribute('aria-label', /Filters: Walk, All animals/);
});

test('opening the app fresh starts on the map', async ({ page }) => {
  await page.goto('/index.html');
  await ready(page);
  await tab(page, 'plan').click();
  await leaving(page, () => page.goto('about:blank'));
  await page.goto('/index.html');
  await ready(page);
  await view(page, 'map');
});

test('an app the phone dropped comes back where it was, unless that was long ago', async ({ page }) => {
  test.setTimeout(60000); // loads the whole app three times: 19 to 28 s on GitHub's machines
  // The window is gone, and the browser says why. The Android app asks KeptPlugin.java instead (app/test/android.mjs).
  const dropped = async (minutes) => {
    await leaving(page, () => page.goto('about:blank'));
    await page.addInitScript((m) => {
      if (location.protocol === 'about:') return;
      sessionStorage.clear();
      Object.defineProperty(document, 'wasDiscarded', { value: true });
      const p = JSON.parse(localStorage.getItem('hf-place'));
      if (p) localStorage.setItem('hf-place', JSON.stringify({ ...p, at: p.at - m * 60000 }));
    }, minutes);
    await page.goto('/index.html');
    await ready(page);
  };
  await page.goto('/index.html');
  await ready(page);
  await tab(page, 'plan').click();
  await dropped(5);
  await view(page, 'plan');
  await dropped(120);
  await view(page, 'map');
});
