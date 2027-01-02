import { dayText } from '../../src/sydney-time.js';
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { recordFailedRequests } from './request-errors.js';
import { fakeForecastBody } from './fake-forecast.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
  testInfo.errors_ = errors;
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.errors_, 'console and page errors').toEqual([]);
});

async function ready(page, query = '') {
  await page.goto(`/index.html${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
  // The app opens on the map (Lucas, 21 Dec); these tests start from Today.
  if (!query.includes('#')) await page.getByRole('tab', { name: 'Today' }).click();
}

test('spot detail: tap a spot, switch routes, come back', async ({ page }) => {
  await ready(page, '?data=tests/fixtures/good');
  await page.locator('#tab-tonight [data-spot-id="test-gully-walk"]').first().click();
  const detail = page.locator('#tab-spot');
  await expect(detail).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
  await expect(detail.locator('h2')).toHaveText('Test Gully Walk');
  // What to decide and set off with comes before the scores (Lucas, 31 Dec 2026).
  await expect(detail.locator('.sd-go > *')).toHaveText(['Directions', 'Log a walk', 'Share']);
  await expect(detail.locator('.sd-park')).toContainText('Park at');
  expect(await detail.evaluate((n) => {
    const at = (s) => [...n.children].findIndex((x) => x.matches(s));
    return at('.sd-stats') < at('.sd-go') && at('.sd-go') < at('[data-spot-scores], .sd-summary') && at('details[data-fold]') < at('.recce-actions');
  })).toBe(true);
  // Short first, then main; main is open.
  await expect(detail.locator('.sd-chips button')).toHaveCount(2);
  await expect(detail.locator('[data-route="main"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(detail.locator('.sd-stats')).toContainText('2 km');
  // Boot cleaning is preparation, not track info (Lucas, 30 Dec 2026).
  await expect(detail).not.toContainText('chytrid');
  // Sections open closed; one switch opens them all (Lucas, 24 Dec).
  const folds = detail.locator('details[data-fold]');
  await expect(folds).toHaveCount(5);
  await expect(detail.locator('details[data-fold][open]')).toHaveCount(0);
  await expect(detail.locator('.sd-stops li').first()).toBeHidden();
  await detail.locator('details[data-fold="Climb and stops"] > summary').click();
  await expect(detail.locator('.sd-stops li').first()).toBeVisible();
  await expect(detail.locator('details[data-fold][open]')).toHaveCount(1);
  await detail.locator('[data-open-all]').click();
  await expect(detail.locator('details[data-fold]:not([open])')).toHaveCount(0);
  await expect(detail.locator('[data-open-all]')).toHaveText('Close all sections');
  await expect(detail.locator('.sd-stops li')).toHaveCount(1);
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'test-gully-walk');
  await expect(page.locator('#map .hf-route')).toHaveCount(2);
  await expect(page.locator('#map .hf-pin.stop')).toHaveCount(1);
  // Pins and ring step aside while a site is open.
  await expect(page.locator('#map [data-map-spot]')).toHaveCount(0);
  // A stop in the list lights up its pin on the map, and a pin lights up its stop.
  await detail.locator('.sd-stops li').first().click();
  await expect(detail.locator('.sd-stops li').first()).toHaveClass(/hot/);
  await expect(page.locator('#map .hf-pin.stop.hot')).toHaveCount(1);
  await expect(detail.locator('.sd-stop-google')).toBeVisible();
  await expect(detail.locator('.sd-stop-google')).toHaveAttribute('href', /google\.com\/maps\/search\/\?api=1&query=-?[\d.]+,[\d.]+$/);
  await expect(detail.locator('[data-google-parking]')).toHaveAttribute('href', /query=-33\.7,151\.1$/);
  const trail = detail.locator('[data-google-route]');
  await expect(trail).toHaveText('Trail on Google Maps');
  await expect(trail).toHaveAttribute('href', /map_action=map&center=-?[\d.]+,[\d.]+&zoom=1[567]$/);
  await detail.locator('.sd-stops li').first().evaluate((li) => li.classList.remove('hot'));
  await page.locator('#map .hf-pin.stop').first().click();
  await expect(detail.locator('.sd-stops li').first()).toHaveClass(/hot/);

  await detail.locator('[data-route="short"]').click();
  await expect(detail.locator('[data-route="short"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(detail.locator('.sd-stats')).toContainText('0.8 km');
  // Open sections stay open when the route changes.
  await expect(detail.locator('details[data-fold]:not([open])')).toHaveCount(0);
  await detail.locator('[data-open-all]').click();
  await expect(detail.locator('details[data-fold][open]')).toHaveCount(0);
  await expect(page.locator('#map')).toHaveAttribute('data-site-route', 'short');
  await expect(detail.locator('[data-directions]')).toHaveAttribute('href', /google\.com\/maps\/dir\/\?api=1&destination=-33\.7,151\.1/);

  await detail.locator('.sd-back').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'tonight');
  await expect(page.locator('#map')).not.toHaveAttribute('data-site', /.+/);
  await expect(page.locator('#map [data-map-spot]').first()).toBeAttached();
});

test('spot detail: a spot with no route says so and still shows species and access', async ({ page }) => {
  await ready(page, '?data=tests/fixtures/good#spot=test-park-cruise');
  const detail = page.locator('#tab-spot');
  await expect(detail).toBeVisible();
  await expect(detail.locator('[data-no-route]')).toContainText('No mapped route yet');
  await detail.locator('[data-open-all]').click();
  // Park with closing hours: red warning first thing on the page.
  await expect(detail.locator('.gate-warn[data-gate="whole-park"][data-level="warn"]')).toContainText('Whole park closed');
  // The species parts start closed; what suits each habitat is the last of them.
  await detail.locator('[data-found="zones"] > summary').click();
  await expect(detail.locator('.sd-zone').first()).toBeVisible();
  await expect(detail).toContainText('Access, parking and hazards');
});

test('spot detail: real data opens Darri Track with its routes and stops @site', async ({ page }) => {
  await ready(page, '#spot=darri-track');
  // Council reserve that never closes: no gate warning.
  await expect(page.locator('#tab-spot [data-gate]')).toHaveCount(0);
  const detail = page.locator('#tab-spot');
  await expect(detail.locator('h2')).toHaveText(/Darri Track/);
  // The notes on the longer walk, which was a spot of its own, say which walk they are about.
  await expect(detail.locator('[data-cautions]')).toContainText('On the longer walk');
  // Herping route, short, main, long, the flatter one nearby and the two longer walks upstream.
  await expect(detail.locator('.sd-chips button')).toHaveCount(7);
  await expect(detail.locator('[data-route="creek"]')).toHaveAttribute('aria-pressed', 'true');
  await detail.locator('[data-open-all]').click();
  // Every stop has a kind, and creek and rock stops say what to look for.
  const stops = detail.locator('.sd-stops li');
  expect(await stops.count()).toBeGreaterThan(2);
  await expect(detail.locator('.sd-stops li[data-kind="crossing"]').first()).toContainText('Look for:');
  await expect(detail.locator('.sd-stops li[data-kind="rock"]').first()).toBeVisible();
  await expect(page.locator('#map .hf-pin.stop')).toHaveCount(await stops.count());
  await expect(detail.locator('.profile polyline')).toHaveCount(1);
  await expect(page.locator('#map .hf-route')).toHaveCount(7);
  await detail.locator('[data-route="best-habitat"]').click();
  await expect(page.locator('#map')).toHaveAttribute('data-site-route', 'best-habitat');
  // Rock underfoot from the rock map: Darri Track runs on Hawkesbury Sandstone.
  await expect(detail.locator('.sd-rock')).toHaveAttribute('data-rock', 'ready');
  await expect(detail.locator('.sd-rock')).toContainText('Hawkesbury Sandstone');
  await expect(detail.locator('[data-water] .sd-water-head')).not.toBeEmpty();
  await expect(detail.locator('[data-water] .sd-pollution')).toContainText('not on these lists');
});

test('spot detail: a walk below a listed source says so at the top', async ({ page }) => {
  await ready(page, '#spot=blue-gum-walk');
  const note = page.locator('#tab-spot [data-pollution]');
  await expect(note).toContainText('Water may be polluted');
  await expect(note).toContainText('sewage treatment plant');
});

test('spot detail: Log a walk opens Me > Walks with that spot picked', async ({ page }) => {
  await ready(page, '?data=tests/fixtures/good');
  await page.locator('#tab-tonight [data-spot-id="test-gully-walk"]').first().click();
  await page.locator('#tab-spot [data-log-here]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'me');
  await expect(page.getByRole('combobox', { name: 'Search trails' })).toHaveValue('Test Gully Walk');
});

const sydneyDay = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
const closedPark = (dataAsOf) => ({
  schemaVersion: 1,
  checked: sydneyDay(),
  dataAsOf,
  alerts: [{ id: 'test-closed', park: 'Test Closed Park', category: 'Closed parks', kind: 'park-closed', title: 'Test Closed Park', text: 'Closed for a made-up test fire.', source: { url: 'https://example.org/alert', title: 'Test alert', checked: dataAsOf } }]
});

async function openClosedSpot(page) {
  await ready(page, '?data=tests/fixtures/good');
  const card = page.locator('#tab-tonight .closed-list');
  await expect(card).toHaveAttribute('data-closed-count', '1');
  await expect(page.locator('#tab-tonight .spot-list [data-spot-id="test-park-cruise"]')).toHaveCount(0);
  await card.locator('summary').click();
  await card.locator('[data-spot-id="test-park-cruise"]').click();
}

test('park closures: an NPWS closed park drops its spot and shows why', async ({ page }) => {
  const today = sydneyDay();
  await page.route(/park-alerts\.json/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(closedPark(today)) }));
  await openClosedSpot(page);
  const note = page.locator('#tab-spot .closure-note[data-closure="closed"]');
  await expect(note).toContainText('made-up test fire');
  await expect(note).toContainText(`NPWS alert data from ${dayText(today)}`);
  await expect(page.locator('#tab-spot [data-closure="stale"]')).toHaveCount(0);
});

test('park closures: alert data more than 3 days old says so, with its own date', async ({ page }) => {
  const old = sydneyDay(-10);
  await page.route(/park-alerts\.json/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(closedPark(old)) }));
  await openClosedSpot(page);
  const stale = page.locator('#tab-spot [data-closure="stale"]');
  await expect(stale).toContainText('Park alerts out of date');
  await expect(stale).toContainText(`from ${dayText(old)}, 10 days ago`);
});

// A made-up cruise road for the fixture cruise spot (the fixture itself keeps
// it route-less for the test above).
const TEST_CRUISE_ROUTE = {
  id: 'test-park-cruise',
  sources: [{ url: 'https://example.org/test-cruise', title: 'Made-up test cruise road', checked: '2026-01-01' }],
  options: [{
    id: 'road', label: 'Test cruise road', mode: 'cruise', pick: 'main', summary: 'Made-up road for tests.', return: 'one-way',
    lengthKm: 3, climbM: 20, steepestPct: 6, heightRangeM: [40, 60], level: 'easy', surface: { path: 100 }, habitatMix: { 'woodland-ridge': 100 },
    mappedNames: ['Test Road'], parks: [], path: [[-33.7, 151.1], [-33.71, 151.11], [-33.72, 151.12]], profile: [[0, 60], [1500, 50], [3000, 40]],
    stops: [{ n: 1, title: 'Road over a creek: Test Creek', at: [-33.71, 151.11], habitat: 'wetland-creek', text: 'Made-up slow point.', kind: 'road-crossing' }]
  }]
};

test('gate warning: an open-hours-only cruise links its backup walk', async ({ page }) => {
  await page.route(/fixtures\/good\/spots\.json/, async (route) => {
    const res = await route.fetch();
    const file = await res.json();
    file.spots.find((s) => s.id === 'test-park-cruise').openHoursOnly = { reason: 'park-closes', outByMinutes: 15, note: 'Made-up test note.', backupSpotId: 'test-gully-walk' };
    await route.fulfill({ response: res, json: file });
  });
  await ready(page, '?data=tests/fixtures/good#spot=test-park-cruise');
  const detail = page.locator('#tab-spot');
  await expect(detail.locator('.gate-warn[data-level="warn"]')).toContainText('be out by');
  await detail.locator('[data-backup="test-gully-walk"]').click();
  await expect(detail.locator('h2')).toHaveText('Test Gully Walk');
  await expect(detail.locator('.gate-warn')).toHaveCount(0);
});

test('cautions: cliffs get a red box, the rest share one short note', async ({ page }) => {
  const source = { url: 'https://example.org/cliffs', title: 'Made-up page', checked: '2026-01-01' };
  await page.route(/fixtures\/good\/spots\.json/, async (route) => {
    const res = await route.fetch();
    const file = await res.json();
    file.spots.find((s) => s.id === 'test-gully-walk').cautions = [
      { kind: 'houses', where: 'The first 300 m runs behind homes.' },
      { kind: 'land', where: 'No map shows who owns the first 80 m.', source },
      { kind: 'cliffs', where: 'The lookout at the far end has an unfenced edge.', source }];
    await route.fulfill({ response: res, json: file });
  });
  await ready(page, '?data=tests/fixtures/good#spot=test-gully-walk');
  const detail = page.locator('#tab-spot');
  await expect(detail.locator('.gate-warn:not(.note)[data-caution="cliffs"]')).toContainText('Danger: cliffs');
  await expect(detail.locator('[data-caution="cliffs"] a')).toHaveAttribute('href', source.url);
  await expect(detail.locator('[data-cautions]')).toHaveCount(1);
  await expect(detail.locator('[data-cautions] [data-caution]')).toHaveText([/^Land owner not confirmed/, /^Beside houses/]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test('cruise loop: Today card draws the loop on the map with stops', async ({ page }) => {
  await page.route(/fixtures\/good\/routes\.json/, async (route) => {
    const res = await route.fetch();
    const file = await res.json();
    file.routes.push(TEST_CRUISE_ROUTE);
    await route.fulfill({ response: res, json: file });
  });
  await ready(page, '?data=tests/fixtures/good');
  const card = page.locator('#tab-tonight .cruise-card');
  await expect(card).toHaveAttribute('data-cruise', '1');
  await expect(card.locator('a', { hasText: 'Start in Google Maps' })).toHaveAttribute('href', /google\.com\/maps\/dir\/\?api=1/);
  await card.locator('[data-cruise-show]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  const float = page.locator('#cruise-float');
  await expect(float).toBeVisible();
  await float.locator('summary').click();
  await expect(float).toContainText('Test car park');
  await expect(float.locator('.cruise-stops a')).toHaveAttribute('href', /google\.com\/maps\/dir\/\?api=1&destination=/);
  await expect(float).toContainText('spotlight only once parked legally');
  await expect(page.locator('.hf-cruise-stop')).toHaveCount(1);
  await expect(page.locator('.hf-cruise-slow')).toHaveCount(1);
  await float.locator('[aria-label="Close the cruise loop"]').click();
  await expect(float).toHaveCount(0);
  await expect(page.locator('.hf-cruise-stop')).toHaveCount(0);
});

test('share a night: opens the share sheet only on tap, with picture and text', async ({ page }) => {
  await page.addInitScript(() => {
    window.__shared = [];
    navigator.canShare = () => true;
    navigator.share = async (d) => { window.__shared.push({ text: d.text, files: (d.files || []).map((f) => [f.name, f.type, f.size]) }); };
  });
  await ready(page, '?data=tests/fixtures/good#spot=test-gully-walk');
  expect(await page.evaluate(() => window.__shared.length)).toBe(0);
  await page.locator('#tab-spot [data-share-night]').click();
  await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
  const shared = await page.evaluate(() => window.__shared[0]);
  expect(shared.text).toContain('Test Gully Walk');
  expect(shared.text).toContain('8 to 11pm');
  expect(shared.files[0][0]).toBe('herping-today.png');
  expect(shared.files[0][2]).toBeGreaterThan(1000);
});

test('share a night: with no share sheet, a preview to copy or save', async ({ page }) => {
  await page.addInitScript(() => { delete Navigator.prototype.share; delete Navigator.prototype.canShare; });
  await ready(page, '?data=tests/fixtures/good#spot=test-gully-walk');
  await page.locator('#tab-spot [data-share-night]').click();
  const box = page.locator('#share-preview');
  await expect(box).toBeVisible();
  await expect(box.locator('.share-text')).toContainText('Park: ');
  await expect(box.locator('img')).toBeVisible();
  await box.locator('[aria-label="Close"]').click();
  await expect(box).toHaveCount(0);
});

test('spot detail: live sightings feed, night species first, tap for records', async ({ page }) => {
  await ready(page, '?data=tests/fixtures/good');
  await page.locator('#tab-tonight [data-spot-id="test-gully-walk"]').first().click();
  await page.locator('#tab-spot [data-open-all]').click();
  await page.locator('#tab-spot [data-found="lately"] > summary').click();
  const card = page.locator('#tab-spot [data-sightings]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('4 records within 2 km in 90 days, 2 this week. Refreshed 20 Dec.');
  await expect(card.locator('.sf-row')).toHaveCount(3);
  await expect(card.locator('.sf-row').first()).toHaveAttribute('data-sighting', 'test-night-frog');
  await expect(card.locator('.sf-row.day')).toHaveCount(1);
  await card.locator('.sf-row').first().locator('summary').click();
  await expect(card.locator('.sf-row').first().locator('.sf-recs li')).toHaveCount(2);
  await expect(card.locator('.sf-row').first().locator('.sf-recs li').nth(1)).toContainText('awaiting ID');
});

test('search in the top bar finds any spot from any tab, opens it, and comes back to the results @site', async ({ page }) => {
  await ready(page);
  await page.getByRole('tab', { name: 'Map' }).click();
  await page.locator('#search-btn').click();
  const box = page.getByRole('searchbox', { name: 'Search all spots' });
  await expect(box).toBeFocused();
  const results = page.locator('#spot-search .find-list');
  await box.fill('zzzz nothing');
  await expect(results).toContainText('No spots match');
  await box.fill('creek');
  await expect(results.locator('[data-spot-id]')).toHaveCount(30);
  await expect(results.getByRole('status')).toContainText('showing 30');
  await results.getByRole('button', { name: /^Show \d+ more$/ }).click();
  await expect(results.locator('[data-spot-id]')).toHaveCount(60);
  await box.fill('death adder west head');
  const hit = results.locator('[data-spot-id]').first();
  await expect(hit).toContainText('West Head');
  await expect(hit.locator('.find-why')).toContainText('Death Adder');
  await hit.click();
  await expect(page.locator('#tab-spot')).toBeVisible();
  await expect(page.locator('#spot-search')).toHaveCount(0);
  await page.goBack();
  await expect(box).toHaveValue('death adder west head');
  await page.getByRole('button', { name: 'Close search' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  await expect(page.locator('#tab-tonight input[type="search"]')).toHaveCount(0);
});

test('the top bar fits at every width, with the longest place name @site', async ({ page }) => {
  await ready(page);
  for (const width of [320, 360, 390, 412, 480, 800]) {
    await page.setViewportSize({ width, height: 800 });
    for (const name of ['Home', 'My location', 'Glass House Mountains']) {
      const fit = await page.evaluate((text) => {
        const place = document.getElementById('place-btn');
        place.firstChild.textContent = text;
        const bar = document.querySelector('.topbar').getBoundingClientRect();
        const logo = document.querySelector('.topbar .logo').getBoundingClientRect();
        const kids = [...document.querySelectorAll('.topbar > button')].map((b) => b.getBoundingClientRect());
        return { inside: kids.every((r) => r.right <= bar.right && r.width >= 34), apart: kids.every((r, i) => !i || r.left >= kids[i - 1].right), logo: logo.width > 20 && logo.right <= kids[0].left, place: kids[0].width };
      }, name);
      expect(fit, `${name} at ${width}`).toMatchObject({ inside: true, apart: true, logo: true });
      expect(fit.place, `${name} at ${width}`).toBeGreaterThan(45);
    }
  }
});

test('Today Saved filter lists saved spots with a green star; targets carry the target mark', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('hf.savedSpots.v1', JSON.stringify(['test-gully-walk'])); localStorage.setItem('hf-targets', JSON.stringify(['test-night-frog'])); });
  await ready(page, '?data=tests/fixtures/good');
  const tonight = page.locator('#tab-tonight');
  await expect(tonight.locator('[data-score-id="test-gully-walk"] .mk-saved, [data-spot-id="test-gully-walk"] .mk-saved').first()).toBeVisible();
  await tonight.locator('.tool-fold > summary').click();
  await tonight.locator('[data-saved-filter]').click();
  await expect(tonight.locator('[data-saved-filter]')).toHaveAttribute('aria-pressed', 'true');
  await expect(tonight.locator('h3.q-section').first()).toHaveText('Saved spots');
  await expect(tonight.locator('.tool-fold > summary')).toHaveText('Filter (1 on)');
  await expect(tonight.locator('.spot-list > li')).toHaveCount(1);
  await tonight.locator('[data-saved-filter]').click();
  // A target species shows the target mark in Intel.
  await page.getByRole('tab', { name: 'Intel' }).click();
  await expect(page.locator('#tab-intel [data-species-id] .mk-target').first()).toBeVisible();
});

test('spot detail: a route line is fetched when its spot is opened, and drawn in place @site', async ({ page }) => {
  const asked = [];
  let hold = null;
  const line = async (route) => { asked.push('darri-track'); await hold; await route.continue(); };
  await page.route(/records\/routes\//, async (route) => { asked.push(route.request().url().match(/([^/]+)\.json/)[1]); await hold; await route.continue(); });
  // The built site reads a line out of its area's part, and never the file of its own.
  if (process.env.SITE_DIR) {
    const { lines } = JSON.parse(gunzipSync(readFileSync(`${process.env.SITE_DIR}/data/areas/sydney.json.gz`)));
    const [start, length] = lines.at['darri-track'];
    await page.route(new RegExp(`packs/${lines.hash}\\.bin`), (route) => (route.request().headers().range === `bytes=${start}-${start + length - 1}` ? line(route) : route.continue()));
  }
  await ready(page);
  expect(asked).toEqual([]);
  let go;
  hold = new Promise((resolve) => { go = resolve; });
  await page.evaluate(() => { location.hash = '#spot=darri-track'; });
  const detail = page.locator('#tab-spot');
  // The page is there at once, with the numbers. Only the line, climb and stops are on their way.
  await expect(detail.locator('.sd-stats')).toBeVisible();
  await detail.locator('[data-open-all]').click();
  await expect(detail.locator('.profile-wait')).toHaveText('Loading the climb...');
  await expect(page.locator('#map .hf-route')).toHaveCount(0);
  const view = () => page.evaluate(() => { const m = window.__hfMap.map; const c = m.getCenter(); return [c.lat.toFixed(4), c.lng.toFixed(4), m.getZoom()]; });
  await page.waitForTimeout(600); // the map settles on the box round the route
  const before = await view();
  go();
  await expect(page.locator('#map .hf-route')).toHaveCount(7);
  await expect(detail.locator('.profile polyline')).toBeVisible(); // still open
  await expect(detail.locator('.sd-stops li').first()).toBeVisible();
  expect(await view()).toEqual(before);
  expect(asked.filter((id) => id === 'darri-track')).toHaveLength(1);
  if (process.env.SITE_DIR) expect(await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /records\/routes\//.test(e.name)).length)).toBe(0);
});

test('spot detail: signal lost with the app open, saved spots still have their lines and others say why not', async ({ page, context }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('hf.savedSpots.v1', '["darri-track"]'));
  // This forecast is made up, so today's picks are ready too, as they are on a real day.
  await page.route(/api\.open-meteo\.com/, (route) => route.fulfill({ contentType: 'application/json', body: fakeForecastBody(route.request().url()) }));
  const got = new Set();
  page.on('response', (r) => { const m = r.url().match(/records\/routes\/(.+)\.json/); if (m) got.add(m[1]); });
  await ready(page);
  await expect.poll(() => got.size).toBeGreaterThan(5);
  await page.waitForLoadState('networkidle');
  const other = JSON.parse(readFileSync('data/routes.json')).routes.find((r) => !got.has(r.id) && r.options[0]?.mode === 'walk').id;
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = '#spot=darri-track'; });
  await expect(page.locator('#map .hf-route')).toHaveCount(7);
  await page.evaluate((id) => { location.hash = `#spot=${id}`; }, other);
  await expect(page.locator('#tab-spot [data-lines-failed]')).toBeVisible();
  await expect(page.locator('#map .hf-route')).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.locator('#map .hf-route').first()).toBeAttached();
  await expect(page.locator('#tab-spot [data-lines-failed]')).toHaveCount(0);
  // Map pictures and that other spot's line, which nobody saved, fail to load with no signal; anything else is a bug.
  testInfo.errors_ = testInfo.errors_.filter((e) => !(/ERR_INTERNET_DISCONNECTED/.test(e) && (!/records\/routes/.test(e) || e.includes(`/${other}.json`))));
});

test('spot detail: species expected here keeps records, park lists and estimates apart @site', async ({ page }) => {
  await ready(page, '#spot=108-management-trail-waterfall-dusk');
  const box = page.locator('#tab-spot details[data-fold="Species expected at this site"]');
  await expect(box).toHaveCount(1);
  await expect(page.locator('#tab-spot details[data-fold="Species by zone"]')).toHaveCount(0);
  await box.locator('> summary').click();
  // It starts as a few closed parts, each with how many animals.
  await expect(box.locator('[data-found-species]:visible')).toHaveCount(0);
  await expect(box.locator('[data-found="recorded"] > summary .fh-count')).toHaveText(/^\d+$/);
  await box.locator('[data-found="recorded"] > summary').click();
  await expect(box.locator('[data-found="effort"]')).toContainText(/within 2 km, all years/);
  await box.locator('[data-found="inat"] > summary').click();
  await expect(box.locator('[data-found="inat"] [data-found-species]').first()).toBeVisible();
  // Most records first.
  const counts = (await box.locator('[data-found="inat"] .fh-n b').allTextContents()).map(Number);
  expect(counts.length).toBeGreaterThan(3);
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
  // The park list arrives after the page, each block with its source.
  await box.locator('[data-found="park"] > summary').click();
  await expect(box.locator('[data-found="park"] .fh-block a').first()).toHaveAttribute('href', /^https?:/);
  // Threatened: no counts, never tied to the walk.
  await expect(box.locator('[data-found="threatened"]')).toContainText('does not mean they are on this walk');
  await expect(box.locator('[data-found="threatened"] .fh-n')).toHaveCount(0);
  await box.locator('[data-found="zones"] > summary').click();
  await expect(box.locator('[data-found="zones"] .sd-zone').first()).toBeVisible();
  // What is open stays open when the page is drawn again.
  await page.locator('#tab-spot .sd-save').click();
  await expect(box.locator('[data-found="inat"] [data-found-species]').first()).toBeVisible();
  // A tap opens that species in Intel.
  await box.locator('[data-found="inat"] [data-found-species]').first().click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
});

test('spot detail: drag the bar for more map or more info', async ({ page }) => {
  await ready(page, '?data=tests/fixtures/good');
  const sheet = page.locator('#sheet');
  const bar = page.locator('.split-bar');
  await expect(bar).toBeHidden();
  const open = () => page.locator('#tab-tonight [data-spot-id="test-gully-walk"]').first().click();
  await open();
  const height = page.viewportSize().height;
  const top = () => sheet.evaluate((n) => Math.round(n.getBoundingClientRect().top));
  await expect.poll(top).toBe(Math.round(height / 2));
  const drag = async (to) => {
    const b = await bar.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 12);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, to, { steps: 5 });
    await page.mouse.up();
  };
  // The whole walk stays in the strip of map that is left.
  const routeFits = () => page.locator('#map .hf-route.on').evaluate((n) => {
    const r = n.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= document.getElementById('sheet').getBoundingClientRect().top;
  });
  // Up as far as it goes: less map, and the info still scrolls under the bar.
  await drag(0);
  await expect.poll(top).toBe(Math.round(height * 0.22));
  await expect.poll(routeFits).toBe(true);
  await page.locator('[data-open-all]').click();
  await sheet.evaluate((n) => { n.scrollTop = 300; });
  expect(await sheet.evaluate((n) => n.scrollTop)).toBe(300);
  expect(Math.abs((await bar.boundingBox()).y - await top())).toBeLessThan(3);
  // Down past the end: the spot's name still shows above the tabs.
  await sheet.evaluate((n) => { n.scrollTop = 0; });
  await drag(height);
  const low = await top();
  expect(low).toBeGreaterThan(height * 0.6);
  const name = await page.locator('#tab-spot h2').boundingBox();
  const dock = await page.locator('.dock').boundingBox();
  expect(name.y + name.height).toBeLessThan(dock.y);
  await expect.poll(routeFits).toBe(true);
  // Kept for the next spot and after a refresh. Other tabs are untouched.
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(bar).toBeHidden();
  await expect.poll(top).toBe(0);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await open();
  await expect.poll(top).toBe(low);
  // Arrow keys move it too.
  await bar.press('ArrowUp');
  await expect.poll(top).toBeLessThan(low);
});

// The fixture cruise spot moved to Victoria, to see what closures say there.
async function openVictorian(page, states, alerts = []) {
  const spots = JSON.parse(readFileSync('tests/fixtures/good/spots.json', 'utf8'));
  const spot = spots.spots.find((s) => s.id === 'test-park-cruise');
  spot.state = 'VIC';
  const { access } = JSON.parse(readFileSync('tests/fixtures/good/access.json', 'utf8'));
  const park = access.find((a) => a.id === spot.accessId).name;
  const file = { schemaVersion: 1, states: states(park), alerts: alerts.map((a) => ({ id: 'vic-test', state: 'VIC', park, category: 'Closure', kind: 'area-closed', text: '', source: { url: 'https://example.org/notice', title: 'Test notice', checked: sydneyDay() }, ...a })) };
  await page.route(/good\/spots\.json/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(spots) }));
  await page.route(/state-alerts\.json/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(file) }));
  await ready(page, '?data=tests/fixtures/good');
  await page.evaluate(() => { location.hash = '#spot=test-park-cruise'; });
}

test('closures outside NSW: a place no source covers says so, with the official page', async ({ page }) => {
  await openVictorian(page, () => ({}));
  const note = page.locator('#tab-spot [data-closure="untracked"]');
  await expect(note).toContainText('Closures not tracked here');
  await expect(note.getByRole('link')).toHaveAttribute('href', 'https://www.parks.vic.gov.au/coc-listing');
});

test('closures outside NSW: a notice warns, with whose it is and what is not tracked', async ({ page }) => {
  await openVictorian(page, (park) => ({ VIC: { checked: sydneyDay(), parks: [park] } }), [{ title: 'Made-up washout', spots: ['test-park-cruise'] }]);
  const note = page.locator('#tab-spot [data-closure="alert"]');
  await expect(note).toContainText('Parks Victoria alert');
  await expect(note).toContainText('Made-up washout');
  await expect(page.locator('#tab-spot [data-closure="untracked"]')).toHaveCount(0);
  await expect(page.locator('#tab-spot [data-closure="gaps"]')).toContainText('Road closures and planned burns are not tracked');
});
