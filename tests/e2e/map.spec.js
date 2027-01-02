import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
import { atHour, fakeForecastBody, routeFakeForecast } from './fake-forecast.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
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

async function openMap(page, query = '') {
  await page.goto(`/index.html${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
}

/** The forecast is kept just after the scores are drawn: wait for it before relying on it. */
const forecastKept = (page) => expect.poll(() => page.evaluate(async () => ((await (await import('/src/forecast-store.js')).forecastStore.getItem('hf.forecast.v2')) || '').length)).toBeGreaterThan(1000);

test('map: zone-coloured overview zoomed out, full zones from zoom 13, tap a zone @site', async ({ page }) => {
  await openMap(page);
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-zone-mode', 'bushland');
  await expect(box.locator('canvas')).toHaveCount(1); // habitat, clipped to the radius
  await expect(box.locator('.leaflet-hf-ring-pane path')).toHaveCount(2); // the ring and the start point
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
  await expect(card.locator('.suits')).toContainText(/Likely: |Possible: /);
});

test('map: mode toggles pick the best spots and the radius ring moves', async ({ page }) => {
  await openMap(page, '?data=tests/fixtures/good');
  const box = page.locator('#map');
  // It opens on night, with the switch always in sight under Filter.
  const when = (v) => page.locator(`#day-night [data-when="${v}"]`);
  await expect(when('night')).toHaveAttribute('aria-pressed', 'true');
  await expect(when('day')).toHaveAttribute('aria-pressed', 'false');
  const [under, over] = [await page.locator('#day-night').boundingBox(), await page.locator('#filter-btn').boundingBox()];
  expect(under.y).toBeGreaterThanOrEqual(over.y + over.height);
  expect(under.y - over.y - over.height).toBeLessThan(16);
  await expect(box).toHaveAttribute('data-spot-count', '2');
  await expect(page.locator('[data-map-spot="test-gully-walk"]')).toBeVisible();
  // Filters live in one sheet behind the summary pill.
  await expect(page.locator('#filter-btn')).toHaveAttribute('aria-label', 'Filters: Walks and cruises, All animals, Any difficulty');
  await expect(page.locator('#filter-btn')).toHaveText('Filter');
  await page.locator('#filter-btn').click();
  await expect(page.locator('#filter-panel')).toBeVisible();
  // The only-show switches come first, two by two and all one size.
  await expect(page.locator('#filter-panel .label').first()).toHaveText('Only show');
  const tops = await page.locator('.only-chips .chip').evaluateAll((ns) => ns.map((n) => { const b = n.getBoundingClientRect(); return [b.top, b.height, b.width].map(Math.round).join(' '); }));
  expect(tops).toHaveLength(5); // Late night has the last row to itself
  tops.pop();
  expect(tops[0]).toBe(tops[1]);
  expect(tops[2]).toBe(tops[3]);
  expect(new Set(tops.map((t) => t.replace(/^\S+ /, ''))).size).toBe(1);
  // All is the first choice in every row that has one, and it is on.
  for (const key of ['mode', 'group', 'effort']) {
    const first = page.locator(`[data-toggle="${key}"] button`).first();
    await expect(first).toHaveText('All');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
  }
  // Walks and cruises share the map by default.
  await expect(page.locator('[data-map-spot="test-park-cruise"]')).toBeVisible();
  await page.locator('[data-toggle="mode"] [data-value="walk"]').click();
  await expect(page.locator('[data-map-spot="test-park-cruise"]')).toHaveCount(0);
  await page.locator('[data-toggle="mode"] [data-value="cruise"]').click();
  await expect(page.locator('[data-map-spot="test-gully-walk"]')).toHaveCount(0);
  await expect(page.locator('#filter-btn')).toHaveAttribute('aria-label', /Cruise, All animals/);
  await expect(page.locator('[data-map-spot="test-park-cruise"]')).toBeVisible();
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await page.locator('[data-toggle="effort"] [data-value="hard"]').click();
  await expect(box).toHaveAttribute('data-spot-count', '0');
  await expect(page.locator('#map-info')).toContainText('No spots match');
  await page.locator('[data-toggle="effort"] [data-value="any"]').click();
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await expect(page.locator('#map-info')).toContainText('road cruises only');
  // Snakes only: the made-up cruise has a frog at night and a snake by day only.
  await page.locator('[data-toggle="group"] [data-value="snakes"]').click();
  await expect(box).toHaveAttribute('data-spot-count', '0');
  await page.locator('[data-filter-done]').click();
  await when('day').click();
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await expect(page.locator('#map-info')).toContainText('Top 10 today within 30 km: snakes, road cruises only');
  // Frogs by day: it says why there are none.
  await page.locator('#filter-btn').click();
  await page.locator('[data-toggle="group"] [data-value="frogs"]').click();
  await expect(page.locator('#map-info')).toContainText('Frogs are out at night');
  await page.locator('[data-toggle="group"] [data-value="all"]').click();
  await page.locator('[data-filter-done]').click();
  await when('night').click();

  // Radius from the start panel, then the ring handle shows it.
  await page.locator('#place-btn').click();
  const slide = page.getByRole('slider', { name: 'Distance' });
  await expect(slide).toHaveValue('30');
  await expect(slide).toHaveAttribute('max', '100');
  // Any distance, not just round ones. The ring follows before it is let go.
  await slide.evaluate((n) => { n.value = '47'; n.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.locator('.hf-ring-handle')).toHaveText('47 km');
  await expect(page.locator('#radius-type')).toHaveValue('47');
  // The map zooms along, so the ring always fills the width of the screen.
  const ringShare = () => page.evaluate(() => {
    const m = window.__hfMap.map; const s = m.getSize(); let r = null;
    m.eachLayer((l) => { if (l.getRadius && l.options.dashArray === '6 6') r = l; });
    const b = r.getBounds(); return (m.latLngToContainerPoint(b.getNorthEast()).x - m.latLngToContainerPoint(b.getSouthWest()).x) / s.x;
  });
  const fills = async () => { await expect.poll(ringShare).toBeGreaterThan(0.75); await expect.poll(ringShare).toBeLessThan(0.95); };
  await fills();
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 30 km');
  await slide.evaluate((n) => n.dispatchEvent(new Event('change', { bubbles: true })));
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 47 km');
  await expect(page.locator('.hf-ring-handle')).toHaveText('47 km');
  // A real drag to the end stops at 100 km, and the panel stays open.
  const track = await slide.boundingBox();
  await page.mouse.move(track.x + 14 + (track.width - 28) * (46 / 99), track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width + 40, track.y + track.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 100 km');
  await slide.press('Home');
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 1 km');
  await fills();

  // Or type it (Lucas, 27 Dec): the ring and slider follow, Done sets it.
  const typed = page.locator('#radius-type');
  await typed.click();
  await page.keyboard.type('35');
  await expect(page.locator('.hf-ring-handle')).toHaveText('35 km');
  await expect(slide).toHaveValue('35');
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 1 km');
  await page.keyboard.press('Enter');
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 35 km');
  // Too far stops at 100. Empty or Escape changes nothing.
  await typed.fill('250');
  await typed.press('Enter');
  await expect(typed).toHaveValue('100');
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 100 km');
  await typed.fill('');
  await typed.press('Enter');
  await expect(typed).toHaveValue('100');
  await typed.fill('12');
  await typed.press('Escape');
  await expect(page.locator('.hf-ring-handle')).toHaveText('100 km');
  await expect(page.locator('#start-panel')).toBeHidden();
  // A tap on the map while typing keeps the number.
  await page.locator('#place-btn').click();
  await typed.fill('60');
  await page.locator('#map').click({ position: { x: 200, y: 560 } });
  await expect(page.locator('#start-panel')).toBeHidden();
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 60 km');
  await fills();
  await page.locator('#place-btn').click();
  await page.locator('#place-btn').click();
  await expect(page.locator('#start-panel')).toBeHidden();

  await page.locator('#layers-btn').click();
  await expect(page.locator('#layers-panel .zone-key')).toHaveCount(11);
  // Only the habitats on the part of the map in view (Lucas, 31 Dec 2026).
  await expect(page.locator('#layers-panel .legend').first()).toHaveAttribute('data-fits', 'view');
  await expect(page.locator('#layers-panel [data-key="woodland-ridge"]')).toBeVisible();
  await expect(page.locator('#layers-panel [data-key="spinifex"]')).toBeHidden();
  // Map styles have their own round button beside Legend, not a row inside it.
  await expect(page.locator('#layers-panel [data-basemap]')).toHaveCount(0);
  const styles = page.locator('#basemap-panel');
  await page.locator('#basemap-btn').click();
  await expect(styles).toBeVisible();
  await expect(page.locator('#layers-panel')).toBeHidden(); // one panel at a time
  await expect(styles.locator('[data-basemap]')).toHaveText(['Plain', 'Rock', 'Satellite']);
  const spot = await page.locator('#basemap-btn').boundingBox();
  const wide = page.viewportSize().width;
  expect(spot.x + spot.width).toBeLessThanOrEqual(wide);
  expect(wide - spot.x - spot.width).toBeLessThan(20);
  // On a narrow phone it still sits clear of Legend.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 740 });
  const legendBox = await page.locator('#layers-btn').boundingBox();
  expect((await page.locator('#basemap-btn').boundingBox()).x).toBeGreaterThanOrEqual(legendBox.x + legendBox.width);
  await page.setViewportSize(size);
  await page.locator('[data-basemap="rock"]').click();
  await expect(styles).toBeHidden();
  await expect(box).toHaveAttribute('data-rock', 'on');
  await page.locator('#layers-btn').click();
  await expect(page.locator('#layers-panel .rock-key')).toBeVisible();
  await expect(page.locator('#layers-panel .zone-keys')).toBeHidden();
  await page.locator('#basemap-btn').click();
  await page.locator('[data-basemap="satellite"]').click();
  await page.locator('#layers-btn').click();
  await expect(page.locator('#layers-panel .rock-key')).toBeHidden();
  await expect(page.locator('#layers-panel .zone-keys')).toBeVisible();
  await expect(box).toHaveAttribute('data-basemap', 'satellite');
});

test('map: target chip ranks spots for one species, diurnal ones by day only', async ({ page }) => {
  await openMap(page, '?data=tests/fixtures/good');
  const chip = page.locator('#target-chip');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await chip.click();
  const panel = page.locator('#target-panel');
  await expect(panel).toBeVisible();
  await panel.getByRole('searchbox').fill('day snake');
  await expect(panel.locator('[data-species]')).toHaveCount(1);
  await panel.locator('[data-species="test-day-snake"]').click();
  await expect(panel).toBeHidden();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(chip).toHaveAttribute('aria-label', 'Target: Test Day Snake');
  // A diurnal species is a day target only: the day and night switch follows it.
  await expect(page.locator('#day-night [data-when="day"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#map-info')).toContainText('Test Day Snake: top 10 today');
  await expect(page.locator('#map')).toHaveAttribute('data-spot-count', '2');

  // Star a target, then clear the chip.
  await chip.click();
  await panel.locator('li', { has: page.locator('[data-species="test-night-frog"]') }).locator('.star').click();
  await expect(panel.locator('.mine [data-species="test-night-frog"]')).toBeVisible();
  await panel.locator('[data-species="test-night-frog"]').click();
  await expect(page.locator('#day-night [data-when="night"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#map-info')).toContainText('Test Night Frog: top 10 tonight');
  // The current target is pinned on top; tapping it again clears it and puts the time back.
  await chip.click();
  await expect(panel.locator('.species-list li').nth(1)).toHaveClass(/on/);
  await panel.locator('li.on [data-species="test-night-frog"]').click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await chip.click();
  await panel.locator('[data-species="test-day-snake"]').first().click();
  await page.locator('[data-target-clear]').click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#day-night [data-when="night"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#map-info')).toContainText('Top 10 tonight within 30 km');
  // Switching to the time a target is not out lets it go, and says so.
  await chip.click();
  await panel.locator('[data-species="test-day-snake"]').first().click();
  await page.locator('#day-night [data-when="night"]').click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#map-note')).toContainText('no longer your target');
  await expect(page.locator('#map-info')).toContainText('Top 10 tonight within 30 km');
});

test('map: the GPS button goes back to where you are, at your radius', async ({ page, context }) => {
  await openMap(page, '?data=tests/fixtures/good');
  const place = page.locator('#place-btn');
  const gps = page.locator('#gps-btn');
  const [at, beside] = [await place.boundingBox(), await gps.boundingBox()];
  expect(beside.x).toBeGreaterThanOrEqual(at.x + at.width - 6);
  // Blocked: it says so, and nothing moves.
  await gps.click();
  await expect(page.locator('#map-note')).toContainText('Location is blocked');
  await expect(place.locator('.place-name')).toHaveText('Sydney, 30 km');
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.5, longitude: 150.9 });
  await page.evaluate(() => { window.__hfMap.setFilter({ radiusKm: 20 }); window.__hfMap.map.setView([-30, 149], 11, { animate: false }); });
  await gps.click();
  await expect(place.locator('.place-name')).toHaveText('My location, 20 km');
  await expect(gps).toHaveClass(/on/);
  const view = () => page.evaluate(() => { const m = window.__hfMap.map; const b = m.getBounds(); return [b.contains([-33.5, 150.9]), Math.round(m.distance(b.getNorthWest(), b.getNorthEast()) / 1000)]; });
  await expect.poll(async () => (await view())[0]).toBe(true);
  // 40 km across the ring, plus its margins.
  await expect.poll(async () => (await view())[1]).toBeLessThan(52);
  expect((await view())[1]).toBeGreaterThan(40);
  // Looked away and pressed again: back it comes.
  await page.evaluate(() => window.__hfMap.map.setView([-30, 149], 11, { animate: false }));
  await gps.click();
  await expect.poll(async () => (await view())[0]).toBe(true);
});

test('map: a target species shows its red heatmap, with a key, until it is cleared or a walk is opened', async ({ page }) => {
  await openMap(page);
  const box = page.locator('#map');
  const image = box.locator('.leaflet-hf-heat-pane img');
  await expect(image).toHaveCount(0);
  await page.locator('#target-chip').click();
  await page.locator('#target-panel').getByRole('searchbox').fill('common tree snake');
  await page.locator('#target-panel [data-species="common-tree-snake"]').click();
  await expect(box).toHaveAttribute('data-heat', 'common-tree-snake');
  await expect(image).toHaveCount(1);
  await expect(page.locator('.heat-key')).toContainText('Reported less');
  // Still there after a refresh.
  await page.reload();
  await expect(box).toHaveAttribute('data-heat', 'common-tree-snake');
  await expect(image).toHaveCount(1);
  await page.locator('.spot-card[data-card]').first().click();
  await expect(box).toHaveAttribute('data-site', /./);
  await expect(image).toHaveCount(0);
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(image).toHaveCount(1);
  await page.locator('[data-target-clear]').click();
  await expect(image).toHaveCount(0);
  await expect(page.locator('.heat-key')).toHaveCount(0);
});

test('map: a species with no spots can still be a target, with its heatmap and a plain note', async ({ page }) => {
  await openMap(page);
  const pickSpecies = async (name, id) => {
    await page.locator('#target-chip').click();
    await page.locator('#target-panel').getByRole('searchbox').fill(name);
    await page.locator(`#target-panel [data-species="${id}"]`).click();
    await expect(page.locator('#map')).toHaveAttribute('data-heat', id);
  };
  const note = page.locator('[data-no-target-spots]');
  await pickSpecies('cane toad', 'cane-toad');
  await expect(note).toHaveText('No spots for this one yet. Zoom out to see where it is reported.');
  await expect(note.locator('[data-heat-hint]')).toBeVisible();
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight')).toContainText('No spots match');
  await page.getByRole('tab', { name: 'Map' }).click();
  await pickSpecies('boyd', 'boyds-forest-dragon');
  await expect(note).toContainText('No spots for this one within 30 km.');
  await page.locator('[data-target-clear]').click();
  await expect(note).toHaveCount(0);
  await expect(page.locator('.spot-card[data-card]').first()).toBeVisible();
});

test('map: a heatmap that cannot load says so, and Try again brings it', async ({ page }, testInfo) => {
  let blocked = true;
  await page.route('**/data/heat/**', (route) => (blocked ? route.fulfill({ status: 503, body: '' }) : route.continue()));
  await openMap(page);
  await page.locator('#target-chip').click();
  await page.locator('#target-panel').getByRole('searchbox').fill('common tree snake');
  await page.locator('#target-panel [data-species="common-tree-snake"]').click();
  const key = page.locator('.heat-key');
  await expect(key).toHaveText('Loading the red heatmap...');
  await expect(key).toContainText('could not load');
  blocked = false;
  await key.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#map')).toHaveAttribute('data-heat', 'common-tree-snake');
  await expect(key).toContainText('Reported less');
  testInfo.errors_.splice(0, testInfo.errors_.length, ...testInfo.errors_.filter((e) => !/503|data\/heat/.test(e)));
});

test('switching apps and back refreshes nothing, an hour away does', async ({ page }) => {
  test.setTimeout(60000); // waits for opening to finish fetching, and loads the app twice
  let last = Date.now();
  page.on('request', () => { last = Date.now(); });
  await openMap(page);
  // Opening goes on fetching for a while: the top walks' lines are asked for 3 s after their cards are drawn.
  await expect(page.locator('.spot-card[data-card]').first()).toBeVisible();
  last = Date.now();
  await expect.poll(() => Date.now() - last, { timeout: 30000 }).toBeGreaterThan(4000);
  await page.evaluate(() => {
    window.stillHere = true;
    let seen = 'visible';
    let extra = 0;
    const real = Date.now.bind(Date);
    Date.now = () => real() + extra;
    Object.defineProperty(document, 'visibilityState', { get: () => seen });
    const say = (v) => { seen = v; document.dispatchEvent(new Event('visibilitychange')); };
    window.away = (minutes) => { say('hidden'); extra += minutes * 60000; say('visible'); };
  });
  const here = () => page.evaluate(() => window.stillHere === true).catch(() => false);
  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  for (const minutes of [0, 5, 59]) await page.evaluate((m) => window.away(m), minutes);
  await page.waitForTimeout(1500);
  expect(await here()).toBe(true);
  expect(asked).toEqual([]);
  // Never while something is open that a reload would lose.
  await page.locator('#target-chip').click();
  await page.evaluate(() => window.away(61));
  await page.waitForTimeout(500);
  expect(await here()).toBe(true);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.away(61));
  await expect.poll(here).toBe(false);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
});

test('back after 5 minutes, a new version is picked up on the same screen', async ({ page }) => {
  test.setTimeout(60000); // loads the app twice, like the test above
  let live = 'aaa';
  let asked = 0;
  await page.route(/\/version\.json/, (r) => { asked++; return r.fulfill({ json: { v: live } }); });
  await openMap(page);
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.evaluate(() => {
    window.stillHere = true;
    document.querySelectorAll('script[src*="?v="]').forEach((s) => s.remove());
    document.head.append(Object.assign(document.createElement('script'), { type: 'text/plain' }));
    document.head.lastChild.setAttribute('src', 'src/main.js?v=aaa');
    let seen = 'visible';
    let extra = 0;
    const real = Date.now.bind(Date);
    Date.now = () => real() + extra;
    Object.defineProperty(document, 'visibilityState', { get: () => seen });
    const say = (v) => { seen = v; document.dispatchEvent(new Event('visibilitychange')); };
    window.away = (minutes) => { say('hidden'); extra += minutes * 60000; say('visible'); };
  });
  const here = () => page.evaluate(() => window.stillHere === true).catch(() => false);
  await page.evaluate(() => window.away(6));
  await expect.poll(() => asked).toBe(1);
  await page.waitForTimeout(500);
  expect(await here(), 'nothing new').toBe(true);
  live = 'bbb';
  await page.evaluate(() => window.away(4));
  await page.waitForTimeout(500);
  expect(asked, 'a quick look away asks nothing').toBe(1);
  await page.evaluate(() => window.away(6));
  await expect.poll(here).toBe(false);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'plan');
});

test('pulling down refreshes, a short, sideways or scrolled pull does not', async ({ page }) => {
  test.setTimeout(60000); // loads the app twice, like the test above
  await openMap(page);
  await page.evaluate(() => { window.stillHere = true; });
  const here = () => page.evaluate(() => window.stillHere === true).catch(() => false);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const drag = async (x, y, dx, dy) => {
    await touch('touchStart', x, y);
    for (let i = 1; i <= 10; i++) await touch('touchMove', x + (dx * i) / 10, y + (dy * i) / 10);
  };
  const pull = page.locator('.pull');
  await page.getByRole('tab', { name: 'Today' }).click();
  await page.locator('[data-more-picks]').click();
  await expect(page.locator('#tab-tonight details.q-item').nth(5)).toBeVisible();
  await page.evaluate(() => { document.getElementById('sheet').scrollTop = 0; });
  await drag(200, 300, 0, 80);
  await expect(pull).toHaveText('Pull down to refresh');
  await touch('touchEnd');
  await expect(pull).toBeHidden();
  await drag(200, 300, 150, 60);
  await expect(pull).toBeHidden();
  await touch('touchEnd');
  await page.evaluate(() => { document.getElementById('sheet').scrollTop = 200; });
  await drag(200, 300, 0, 250);
  await expect(pull).toBeHidden();
  await touch('touchEnd');
  expect(await here()).toBe(true);
  await page.evaluate(() => { document.getElementById('sheet').scrollTop = 0; });
  await page.waitForTimeout(500); // the fling settles
  await drag(200, 300, 0, 250);
  await expect(pull).toHaveText('Let go to refresh');
  await touch('touchEnd');
  await expect.poll(here).toBe(false);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'tonight');
  // Over the map a drag moves the map, so there it is the title bar.
  await page.getByRole('tab', { name: 'Map' }).click();
  await page.evaluate(() => { window.stillHere = true; });
  await drag(200, 400, 0, 200);
  await touch('touchEnd');
  await expect(pull).toBeHidden();
  const bar = await page.locator('.topbar h1').boundingBox();
  await drag(bar.x + 20, bar.y + 10, 0, 250);
  await expect(pull).toHaveText('Let go to refresh');
  if (process.env.PULL_SHOT) await page.screenshot({ path: process.env.PULL_SHOT });
  await touch('touchEnd');
  await expect.poll(here).toBe(false);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
});

test('map: one panel at a time, Escape or an outside tap closes it, blocked GPS says so', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (ok, fail) => setTimeout(() => fail({ code: 1, message: 'User denied Geolocation' }), 50);
  });
  await openMap(page, '?data=tests/fixtures/good');
  const start = page.locator('#start-panel');
  const targets = page.locator('#target-panel');
  await page.locator('#target-chip').click();
  await expect(targets).toBeVisible();
  await page.locator('#place-btn').click();
  await expect(start).toBeVisible();
  await expect(targets).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(start).toBeHidden();
  await page.locator('#target-chip').click();
  await expect(targets).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(targets).toBeHidden();
  await page.locator('#place-btn').click();
  await expect(start).toBeVisible();
  await page.mouse.click(200, 600);
  await expect(start).toBeHidden();
  await page.locator('#place-btn').click();
  await page.locator('[data-start="gps"]').click();
  await expect(page.locator('#map-note')).toContainText('Location is blocked');
  await expect(page.locator('#place-btn .place-name')).toHaveText('Sydney, 30 km');
});

test('map: any area with spots can be a start point with no signal, stays overnight and is one tap after', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (r) => r.fulfill({ json: /fartown/i.test(r.request().url()) ? { results: [{ name: 'Fartown', latitude: -33.5, longitude: 150.37 }] } : {} }));
  await openMap(page, '?data=tests/fixtures/good');
  const place = page.locator('#place-btn');
  await place.click();
  await expect(page.locator('[data-start]:visible')).toHaveText(['My GPS']);
  await page.locator('#start-panel input[type="search"]').fill('test sub');
  await page.locator('.place-results button', { hasText: 'Test Subarea' }).click();
  await expect(page.locator('#start-panel')).toBeHidden();
  await expect(place.locator('.place-name')).toHaveText('Test Subarea, 30 km');
  // Still there the next day, with the other filters reset.
  await page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem('hf.mapFilter.v1'));
    localStorage.setItem('hf.mapFilter.v1', JSON.stringify({ date: '2026-01-01', filter: { ...kept.filter, radiusKm: 10 } }));
  });
  await page.reload();
  await expect(place.locator('.place-name')).toHaveText('Test Subarea, 30 km');
  await place.click();
  await page.locator('#start-panel input[type="search"]').fill('Fartown');
  await page.locator('.place-results button', { hasText: 'Fartown' }).click();
  await expect(place.locator('.place-name')).toHaveText('Fartown, 30 km');
  await place.click();
  await expect(page.locator('[data-start]:visible')).toHaveText(['My GPS', 'Fartown', 'Test Subarea']);
  await page.locator('[data-start="recent"]', { hasText: 'Test Subarea' }).click();
  await expect(place.locator('.place-name')).toHaveText('Test Subarea, 30 km');
});

test('intel: lists what lives near the start point, and search still finds the rest', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (r) => r.fulfill({ json: { results: [{ name: 'Fartown', latitude: -33.5, longitude: 150.37 }] } }));
  await openMap(page, '?data=tests/fixtures/good');
  const intel = page.locator('#tab-intel');
  await page.locator('[data-tab="intel"]').first().click();
  await expect(intel).toContainText('2 of 2 species, near Sydney');
  await page.locator('[data-tab="map"]').first().click();
  await page.locator('#place-btn').click();
  await page.locator('#start-panel input[type="search"]').fill('Fartown');
  await page.locator('.place-results button', { hasText: 'Fartown' }).click();
  await page.locator('[data-tab="intel"]').first().click();
  await expect(intel).toContainText('1 of 2 species, near Fartown');
  const other = intel.locator('.in-list .in-row[data-species-id="test-day-snake"]');
  await expect(other).toHaveCount(0);
  await intel.getByRole('searchbox').fill('Test Day Snake');
  await expect(other).toHaveCount(1);
  await intel.getByRole('searchbox').fill('');
  await intel.locator('.tool-fold > summary').click();
  await expect(intel.locator('[data-area="range"]')).toHaveAttribute('aria-pressed', 'true');
  await intel.locator('[data-area="all"]').click();
  await expect(intel).toContainText('2 of 2 species');
});

test('map: the line above the cards names every filter that is on', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf-targets', JSON.stringify(['test-night-frog'])));
  await openMap(page, '?data=tests/fixtures/good');
  const label = page.locator('#map-info .cards-head .label');
  await expect(label).toHaveText('Top 10 tonight within 30 km');
  await page.locator('#filter-btn').click();
  await page.locator('#unseen-only').click();
  await expect(label).toHaveText('Top 10 tonight within 30 km: unseen species');
  await page.locator('#targets-only').click();
  await expect(label).toHaveText('Top 10 tonight within 30 km: unseen target species (1)');
  await page.locator('#new-only').click();
  await page.locator('[data-toggle="group"] [data-value="frogs"]').click();
  await expect(label).toHaveText('Top 10 tonight within 30 km: new spots, unseen target frogs (1)');
  await page.locator('[data-filter-reset]').click();
  await expect(label).toHaveText('Top 10 tonight within 30 km');
});

test('map: New spots only hides spots already walked on this phone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: 'x', date: '2026-01-01', spotId: 'test-gully-walk' }])));
  await openMap(page, '?data=tests/fixtures/good');
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-spot-count', '2');
  await page.locator('#filter-btn').click();
  await page.locator('#new-only').click();
  await expect(page.locator('#new-only')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-filter-done]')).toHaveText('Show 1 spot');
  await expect(box).toHaveAttribute('data-spot-count', '1');
  // The one left is a cruise, so Walk has nothing new.
  await page.locator('[data-toggle="mode"] [data-value="walk"]').click();
  await expect(page.locator('[data-filter-done]')).toHaveText('No spots match: close');
  await expect(box).toHaveAttribute('data-spot-count', '0');
  await expect(page.locator('#map-info')).toContainText('you have walked them all');
  await page.locator('#new-only').click();
  await expect(box).toHaveAttribute('data-spot-count', '1');
});

test('map: Saved spots shows only saved spots, past the radius, and Today follows', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('hf.savedSpots.v1')) localStorage.setItem('hf.savedSpots.v1', JSON.stringify(['test-gully-walk'])); });
  await openMap(page, '?data=tests/fixtures/good');
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-spot-count', '2');
  // Too far from here for either spot.
  await page.evaluate(() => window.__hfMap.setFilter({ radiusKm: 5, origin: { lat: -32.5, lng: 151, name: 'Nowhere' } }));
  await expect(box).toHaveAttribute('data-spot-count', '0');
  await page.locator('#filter-btn').click();
  await page.locator('#saved-only').click();
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await expect(page.locator('[data-toggle="top"]')).toBeHidden();
  await expect(page.locator('#filter-btn')).toHaveAttribute('aria-label', /, Saved$/);
  await page.locator('[data-filter-done]').click();
  // The map zooms out far enough to show it.
  await expect(page.locator('[data-map-spot="test-gully-walk"]')).toBeInViewport();
  await expect(page.locator('#map-info')).toContainText('Saved');
  // Still on after a refresh, and Today has the same switch on.
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(box).toHaveAttribute('data-spot-count', '1');
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight h3.q-section').first()).toHaveText('Saved spots');
  // Unstar it: gone from the map at once, which says how to save one.
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('.me-star').click();
  await expect(box).toHaveAttribute('data-spot-count', '0');
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(page.locator('#map-info')).toContainText('No saved spots yet');
  await page.locator('#filter-btn').click();
  await page.locator('[data-filter-reset]').click();
  await expect(page.locator('#saved-only')).toHaveAttribute('aria-pressed', 'false');
});

test('map: spot cards sit over the map, tap one to open the spot', async ({ page }) => {
  await openMap(page, '?data=tests/fixtures/good');
  await expect(page.locator('#sheet')).toBeHidden();
  const card = page.locator('[data-card="test-gully-walk"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Test Gully Walk');
  await card.click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
});

// Lucas, 28 Dec 2026: closing a spot goes back to the map as it was left, not to the whole radius.
const mapAt = (page) => page.evaluate(() => { const m = window.__hfMap.map; const c = m.getCenter(); return [c.lat.toFixed(3), c.lng.toFixed(3), m.getZoom()]; });
const leaveMapAt = (page, lat, lng, zoom) => page.evaluate(([a, b, z]) => { window.__hfMap.map.setView([a, b], z, { animate: false }); }, [lat, lng, zoom]);

test('map: closing a spot goes back to where the map was', async ({ page }) => {
  await openMap(page, '?data=tests/fixtures/good');
  await leaveMapAt(page, -33.705, 151.09, 12.4);
  const left = await mapAt(page);
  const pin = page.locator('#map [data-map-spot="test-gully-walk"]');
  const close = page.locator('#tab-spot .sd-back');
  await pin.click();
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'test-gully-walk');
  await expect.poll(() => mapAt(page)).not.toEqual(left);
  // Another route moves the map again, but not where closing goes.
  await page.locator('#tab-spot [data-route="short"]').click();
  await close.click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  expect(await mapAt(page)).toEqual(left);

  // The phone's own back does the same.
  await pin.click();
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'test-gully-walk');
  await page.goBack();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  expect(await mapAt(page)).toEqual(left);

  // So does closing it after a refresh.
  await pin.click();
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'test-gully-walk');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'test-gully-walk');
  await close.click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  expect(await mapAt(page)).toEqual(left);

  // A new distance set while it is open shows the whole of it instead.
  await pin.click();
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'test-gully-walk');
  await page.evaluate(() => window.__hfMap.setFilter({ radiusKm: 60 }, { fit: true }));
  await close.click();
  await expect.poll(async () => (await mapAt(page))[2]).toBeLessThan(11);
});

test('map: cards swiped earlier do not drag the map away when a spot is closed @site', async ({ page }) => {
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 40000 });
  const hot = page.locator('#map .hf-spot.hl');
  await page.locator('.spot-cards').evaluate((s) => { s.scrollLeft = s.children[3].offsetLeft; });
  await expect(hot).toHaveCount(1);
  // Far from that card's pin, then a spot opened and closed.
  await leaveMapAt(page, -33.2, 151.4, 12);
  const left = await mapAt(page);
  await page.locator('.spot-cards .spot-card').nth(3).click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
  await page.locator('#tab-spot .sd-back').first().click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'map');
  await expect(hot).toHaveCount(1); // the cards are back and have had their say
  await page.waitForTimeout(500);
  expect(await mapAt(page)).toEqual(left);
});

test('map: search a place to start from', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ results: [{ name: 'Testville', admin1: 'New South Wales', country_code: 'AU', latitude: -34.1, longitude: 151.05 }] })
  }));
  await openMap(page, '?data=tests/fixtures/good');
  await page.locator('#place-btn').click();
  await page.locator('#start-panel input[type="search"]').fill('Testville');
  await page.locator('.place-results button', { hasText: 'Testville' }).click();
  await expect(page.locator('#place-btn .place-name')).toHaveText('Testville, 30 km');
  await expect(page.locator('#start-panel')).toBeHidden();
  // The made-up spots are about 45 km away, so none are in range.
  await expect(page.locator('#map')).toHaveAttribute('data-spot-count', '0');
});

test('map: the place search says what it covers instead of showing places overseas', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (r) => r.fulfill({ json: { results: [
    { name: 'Awayville', admin1: 'Ohio', country_code: 'US', latitude: 40, longitude: -82 },
    { name: 'Awayville', admin1: 'Western Australia', country_code: 'AU', latitude: -30, longitude: 118 }] } }));
  await openMap(page, '?data=tests/fixtures/good');
  await page.locator('#place-btn').click();
  const input = page.locator('#start-panel input[type="search"]');
  const results = page.locator('#start-panel .place-results li');
  await input.fill('nsw');
  await expect(results).toHaveText(['Type a town or suburb in NSW.']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/search-nsw.png` });
  await input.fill('Awayville');
  await expect(results).toHaveText(['No spots near Awayville, Western Australia yet.']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/search-away.png` });
});

test('map: a far western NSW town can be picked, and says how far the nearest spot is', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (r) => r.fulfill({ json: { results: [{ name: 'Farwest', admin1: 'New South Wales', country_code: 'AU', latitude: -33.7, longitude: 149 }] } }));
  await openMap(page, '?data=tests/fixtures/good');
  await page.locator('#place-btn').click();
  await page.locator('#start-panel input[type="search"]').fill('Farwest');
  await page.locator('.place-results button', { hasText: 'nearest spot 194 km away' }).click();
  await expect(page.locator('#place-btn .place-name')).toHaveText('Farwest, 30 km');
  await expect(page.locator('#map-info')).toContainText('The nearest spot is 194 km away.');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/far-west.png` });
});

test('map: real data switches from habitat ranking to tonight\'s scores @site', async ({ page }) => {
  await openMap(page);
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await expect(page.locator('#map-info')).toContainText(/Top 10 to(day|night) within/);
  const n = Number(await box.getAttribute('data-spot-count'));
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(10);
});

test('map: zoomed in, the other spots in view show as plain dots, and go again zoomed out @site', async ({ page }) => {
  // Real data, loaded and scored: up to 38 s on a slow GitHub machine with 800 spots. This checks behaviour, not speed.
  test.setTimeout(60000);
  await openMap(page);
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  const ranked = await page.locator('[data-map-spot]:not([data-extra])').count();
  // Zoom in on the first ranked spot.
  await page.evaluate(() => {
    const m = window.__hfMap.map;
    const pins = [...document.querySelectorAll('[data-map-spot]')].map((n) => m.layerPointToLatLng(L_pos(n)));
    function L_pos(n) { const t = n.style.transform.match(/translate3d\((-?[\d.]+)px, (-?[\d.]+)px/); return { x: Number(t[1]), y: Number(t[2]) }; }
    m.setView(pins[0], 12, { animate: false });
  });
  await expect(box).not.toHaveAttribute('data-extra-count', '0');
  const dots = page.locator('[data-map-spot][data-extra]');
  await expect(dots.first()).toBeVisible();
  await expect(dots.first().locator('.hf-rank')).toHaveText('');
  expect(await page.locator('[data-map-spot]:not([data-extra])').count()).toBe(ranked);
  // Filters narrow the numbered list, never the dots: a spot that doesn't fit
  // them still shows, fainter (Lucas, 26 Dec 2026).
  await page.evaluate(() => window.__hfMap.setFilter({ effort: 'hard' }));
  await expect(page.locator('[data-map-spot][data-extra][data-fits="false"]').first()).toBeAttached();
  const faint = await page.locator('[data-map-spot][data-fits="false"]').first().evaluate((n) => Number(getComputedStyle(n).opacity));
  expect(faint).toBeLessThan(0.6);
  await page.evaluate(() => window.__hfMap.setFilter({ effort: 'any' }));
  await page.evaluate(() => window.__hfMap.map.setZoom(10, { animate: false }));
  await expect(box).toHaveAttribute('data-extra-count', '0');
  await expect(dots).toHaveCount(0);
  // A dot opens its spot like any other.
  await page.evaluate(() => window.__hfMap.map.setZoom(12, { animate: false }));
  await expect(dots.first()).toBeVisible();
  // Dots just past the screen edge are drawn too, so click the one nearest the middle of the map
  // that nothing else covers (a numbered pin close by can sit on top of a dot).
  const nearest = await dots.evaluateAll((els) => {
    const b = document.querySelector('#map').getBoundingClientRect();
    const far = els.map((n) => { const r = n.getBoundingClientRect(); if (!n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return Infinity; return Math.hypot(r.x + r.width / 2 - b.x - b.width / 2, r.y + r.height / 2 - b.y - b.height / 2); });
    return far.indexOf(Math.min(...far));
  });
  await dots.nth(nearest).click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
});

test('today: quick rows open a drop-down overview and tap again to close @site', async ({ page }) => {
  // Real data, loaded and scored: up to 38 s on a slow GitHub machine with 800 spots. This checks behaviour, not speed.
  test.setTimeout(60000);
  await atHour(page, 7);
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  const rows = page.locator('#tab-tonight details.q-item');
  await expect(rows.first()).toBeVisible();
  const first = rows.first();
  await expect(first.locator('.q-pct')).toContainText('/100');
  await expect(first.locator('.q-g').first()).toContainText('%');
  await expect(first.locator('.q-km')).toContainText(' km');
  await expect(first.locator('.q-body')).toBeHidden();
  // Best times chart: sits above the ideal weather card, and a tap reads out that time.
  const times = page.locator('#tab-tonight [data-best-times]');
  // No headline on an ordinary day: the chart shows the best time (Lucas, 26 Dec).
  await expect(times.locator('[data-bt-title]')).toHaveCount(0);
  await expect(times).not.toContainText(/Best from now|Best \d/);
  expect(await times.evaluate((n) => Boolean(n.compareDocumentPosition(document.querySelector('#tab-tonight [data-forecast-fit]')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(times.locator('[data-bt-read]')).toContainText(/best|quiet/i);
  await expect(times.locator('.bt-head')).toContainText(/Average of \d+ spots within 30 km/);
  await expect(times).not.toContainText('/100');
  const slide = times.locator('.bt-slide');
  await expect(page.locator('#tab-tonight .as-of')).not.toContainText('null');
  await slide.press('Home');
  const early = await times.locator('[data-bt-read] b').first().textContent();
  await slide.press('End');
  await expect(times.locator('[data-bt-read] b').first()).toHaveText('12:30am');
  expect(early, 'at night the line starts at sunset').toMatch(/^[78](:30)?pm$/);
  // The bubbles sit above it, as on Plan, and the chart, list and map filter all follow them.
  const bubble = (id) => page.locator(`#tab-tonight [data-pick="${id}"]`);
  await expect(page.locator('#tab-tonight .plan-chips button')).toHaveText(['Day', 'Night', 'Frogs', 'Lizards', 'Snakes']);
  await bubble('snakes').click();
  await expect(bubble('snakes')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-toggle="group"] [data-value="snakes"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(first.locator('.q-pct')).toContainText(/\/100 \d+% chance snakes/);
  await expect(times.locator('.bt-val')).toContainText('%');
  await bubble('snakes').click(); // again, for every animal
  await expect(first.locator('.q-pct')).toContainText('/100');
  await expect(times.locator('[data-bt-row]').first()).toBeHidden();
  await times.locator('[data-bt-species] > summary').click();
  await expect(times.locator('[data-bt-row]').first()).toContainText('season');
  // The forecast against each species' ideal: closed until tapped, then sorted either way.
  const fit = page.locator('#tab-tonight [data-forecast-fit]');
  await expect(fit.locator('[data-wm]')).toBeHidden();
  await fit.locator(':scope > summary').click();
  await expect(fit.locator('.wm-cross')).toHaveCount(1);
  // Its own bubbles change only the chart, and the side of it changes with the animals.
  const view = (id) => fit.locator(`[data-wm-view="${id}"]`);
  await expect(view('close')).toHaveAttribute('aria-pressed', 'true');
  for (const [id, axis] of [['frogs', 'rain72'], ['snakes', /cloudWindow|rainDuring/], ['lizards', /cloudWindow|windMax/], ['common', /./]]) {
    await view(id).click();
    await expect(view(id)).toHaveAttribute('aria-pressed', 'true');
    await expect(fit.locator('[data-wm]')).toHaveAttribute('data-axis', axis);
  }
  await expect(page.locator('#tab-tonight [data-pick][aria-pressed="true"]')).toHaveCount(0);
  await expect(fit.locator('[data-bubble]')).toHaveCount(8);
  await fit.locator('[data-wm-species]').first().click();
  await expect(fit.locator('.wm-say')).toContainText('Forecast');
  // Open, the name in the heading is a link to its profile, so close it from beside the name.
  await fit.locator(':scope > summary').click({ position: { x: 8, y: 8 } });
  await expect(fit.locator('[data-wm]')).toBeHidden();
  await first.locator(':scope > summary').click();
  await expect(first.locator('.q-body')).toBeVisible();
  await expect(first.locator('.score-line')).toContainText('hours');
  await expect(first.locator('.sc-row').first()).toContainText('%');
  // Opening another closes the first.
  if (await rows.count() > 1) {
    await rows.nth(1).locator(':scope > summary').click();
    await expect(first).not.toHaveAttribute('open', '');
    await rows.nth(1).locator(':scope > summary').click();
    await expect(rows.nth(1)).not.toHaveAttribute('open', '');
  }
  // Sort by distance puts the nearest first.
  await page.locator('#tab-tonight .tool-fold > summary').click();
  await page.locator('#tab-tonight .q-tools .q-sort').selectOption('distance');
  const kms = await page.locator('#tab-tonight details.q-item .q-km').allTextContents();
  const nums = kms.map((t) => parseFloat(t));
  expect(nums).toEqual([...nums].sort((a, b) => a - b));
  await page.locator('#tab-tonight .q-tools .q-sort').selectOption('site');
  // The open-spot button still reaches the full spot page.
  await first.locator(':scope > summary').click();
  await first.locator('.q-open').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
  await expect(page.locator('#tab-spot .ss-under .sc-row').first()).toContainText('%');
  await expect(page.locator('#tab-spot .ss-box').first()).toContainText('/100');
});

test('today: Day and Night each score their own animals, and the map follows @site', async ({ page }) => {
  // Real data, loaded and scored: up to 38 s on a slow GitHub machine with 800 spots. This checks behaviour, not speed.
  test.setTimeout(60000);
  await atHour(page, 7);
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  const tab = page.locator('#tab-tonight');
  // Night first, and never both at once.
  await expect(tab.locator('.nv-top')).toHaveText([/^Tonight as a night/]);
  await expect(tab.locator('.go-legend')).toBeVisible();
  await tab.locator('.tool-fold > summary').click();
  const pick = (v) => tab.locator(`[data-when="${v}"], [data-pick="${v}"]`).click();
  await expect(tab.locator('[data-when="night"]')).toHaveAttribute('aria-pressed', 'true');
  // Day: day reptiles by kind, no night animals, no night drive.
  await pick('day');
  await expect(tab.locator('.nv-top')).toHaveText([/^Today as a day/]);
  await expect(tab.locator('details.q-item').first().locator('.q-g').first()).toContainText(/Snakes|Lizards|Turtles/);
  await expect(tab.locator('.q-g', { hasText: 'Frogs' })).toHaveCount(0);
  await expect(tab.locator('.evening')).toContainText('sunrise to sunset');
  await expect(tab.locator('.tonight-cruise')).toHaveCount(0);
  await expect(page.locator('#day-night [data-when="day"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab.locator('.go-legend')).toBeVisible();
  // Night: as before, with no day reptiles.
  await pick('night');
  await expect(tab.locator('.nv-top')).toHaveText([/^Tonight as a night/]);
  await expect(tab.locator('.q-g', { hasText: 'Day' })).toHaveCount(0);
  await expect(tab.locator('.evening')).toContainText('8 to 11pm');
});

test('today: at 10pm it shows the night @site', async ({ page }) => {
  await atHour(page, 22);
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight .nv-top')).toHaveText([/^Tonight as a night/]);
  await expect(page.locator('#tab-tonight .evening')).toContainText('8 to 11pm');
});

test('today: opens on the night at any hour, and Day still works late in the day', async ({ page }) => {
  const evening = page.locator('#tab-tonight .evening');
  for (const [hour, parts] of [[11, '8 to 11pm'], [18, '8 to 11pm']]) {
    await atHour(page, hour);
    await openMap(page);
    await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
    await page.getByRole('tab', { name: 'Today' }).click();
    await expect(evening).toHaveText(new RegExp(`, ${parts}$`));
  }
  await expect(page.locator('#tab-tonight .nv-top')).toHaveText([/^Tonight as a night/]);
  await expect(page.locator('#tab-tonight [data-forecast-fit]')).toContainText('8 to 11pm');
  await page.evaluate(() => window.__hfMap.setFilter({ time: 'day' }));
  await expect(evening).toHaveText(/, sunrise to sunset$/);
  await expect(page.locator('#tab-tonight .q-item').first()).toBeVisible();
});

test('plan: a week of days and nights, pick a day and a group @site', async ({ page }) => {
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(page.locator('#tab-plan .plan-day')).toHaveCount(7, { timeout: 20000 });
  for (const tab of ['tonight', 'plan']) await expect(page.locator(`#tab-${tab} .go-legend`)).toHaveText(/Don.t bother.*Definitely go/);
  await expect(page.locator('#tab-plan .plan-day').first()).toContainText('Today');
  await page.locator('#tab-plan .plan-day').nth(3).click();
  await expect(page.locator('#tab-plan .plan-day').nth(3)).toHaveClass(/on/);
  // Night first, with no All or Late night beside it (Lucas, 28 Dec). Today's own verdict agrees with Plan's.
  await expect(page.locator('#tab-plan .plan-chips button')).toHaveText(['Day', 'Night', 'Frogs', 'Lizards', 'Snakes']);
  await expect(page.locator('#tab-plan [data-when="night"]')).toHaveAttribute('aria-pressed', 'true');
  const lines = page.locator('#tab-plan [data-rate]');
  await expect(lines).toHaveCount(1);
  // Days get words, never a number: only spots have scores out of 10.
  const shownWords = await lines.locator('b').allTextContents();
  expect(shownWords).toContain(await page.locator('#tab-plan .plan-day').nth(3).locator('.sc').textContent());
  expect(shownWords.join('')).not.toMatch(/\d/);
  await page.locator('#tab-plan .plan-day').first().click();
  const words = await lines.locator('b').allTextContents();
  expect(words).toContain(await page.locator('#tab-tonight .nv-top b').textContent());
  await page.locator('#tab-plan .plan-day').nth(3).click();
  await page.locator('#tab-plan [data-pick="snakes"]').click();
  await expect(page.locator('#tab-plan [data-pick="snakes"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#tab-plan .plan-daycard')).toBeVisible();
  // Closed until tapped (Lucas, 30 Dec 2026); then it stays open from day to day,
  // follows the picked night and keeps the chosen species.
  const fit = page.locator('#tab-plan [data-forecast-fit]');
  await expect(fit.locator(':scope > summary')).toContainText('How close to ideal weather');
  await expect(fit.locator('[data-wm]')).toBeHidden();
  await fit.locator(':scope > summary b').click();
  await expect(fit.locator('.wm-cross path').first()).toBeVisible();
  // It says whose forecast it is: the first spot in that day's list.
  const first = await page.locator('#tab-plan .plan-spots .name').first().evaluate((n) => [...n.childNodes].find((x) => x.nodeType === 3).textContent);
  await expect(fit).toContainText(`Forecast for the top spot in the list that day, ${first}, `);
  const id = await fit.locator('[data-wm-species]').first().getAttribute('data-wm-species');
  await fit.locator('[data-wm-species]').first().click();
  const at = await fit.locator('.wm-cross path').first().getAttribute('d');
  // Another day whose chart has the same species: a day can show day or night snakes, whichever suits it.
  const idsOn = () => fit.locator('[data-wm-species]').evaluateAll((bs) => bs.map((b) => b.dataset.wmSpecies));
  let other = -1;
  for (const k of [5, 4, 6, 2, 1, 0]) {
    await page.locator('#tab-plan .plan-day').nth(k).click();
    await expect(page.locator('#tab-plan .plan-day').nth(k)).toHaveClass(/on/);
    if ((await idsOn()).includes(id)) { other = k; break; }
  }
  expect(other, `another day that charts ${id}`).toBeGreaterThanOrEqual(0);
  await expect(fit.locator(`[data-wm-species="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  expect(await fit.locator('.wm-cross path').first().getAttribute('d')).not.toBe(at);
});

test('plan: day or night is one choice with Map and Today, and opening the app starts on night @site', async ({ page }) => {
  test.setTimeout(60000);
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Plan' }).click();
  const plan = page.locator('#tab-plan');
  const on = (at) => expect(plan.locator(`[data-when="${at}"]`)).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
  await on('night');
  await plan.locator('.tool-fold > summary').click();
  // Late night: one switch on Plan, Today and the map, and only spots where no gate locks.
  const late = plan.locator('[data-late-filter]');
  await expect(late).toHaveAttribute('aria-pressed', 'false');
  await late.click();
  await expect(late).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
  await expect(page.locator('#late-only')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#tab-tonight [data-late-filter]')).toHaveAttribute('aria-pressed', 'true');
  const { spots } = JSON.parse(readFileSync('data/spots.json', 'utf8')); // the built site leaves this file out
  const open = new Set(spots.filter((s) => s.parking.nightGate.status === 'none').map((s) => s.id));
  const shutIn = (sel, key) => page.locator(sel).evaluateAll((els, k) => els.map((x) => x.dataset[k]), key).then((ids) => { expect(ids.length).toBeGreaterThan(0); return ids.filter((id) => !open.has(id)); });
  expect(await shutIn('#tab-plan .plan-daycard [data-spot-id]', 'spotId')).toEqual([]);
  expect(await shutIn('#tab-tonight details.q-item', 'scoreId')).toEqual([]);
  expect(await shutIn('#tab-tonight .show-all [data-spot-id]', 'spotId')).toEqual([]);
  await expect(page.locator('[data-late-note]')).toHaveText(/^Late night leaves out \d+ spots?: /);
  // Day lets it go, and turning it on from Day goes to night.
  await plan.locator('[data-when="day"]').click();
  await on('day');
  await expect(late).toHaveAttribute('aria-pressed', 'false');
  await late.click();
  await on('night');
  await expect(late).toHaveAttribute('aria-pressed', 'true');
  await late.click();
  await expect(late).toHaveAttribute('aria-pressed', 'false');
  await plan.locator('[data-when="day"]').click();
  await on('day');
  await expect(plan.locator('[data-rate]')).toHaveAttribute('data-rate', 'day');
  await expect(page.locator('#day-night [data-when="day"]')).toHaveAttribute('aria-pressed', 'true');
  // Frogs by day: it says why there are none.
  await plan.locator('[data-pick="frogs"]').click();
  await expect(plan.locator('.plan-daycard')).toContainText('Frogs are out at night. Switch to Night');
  await plan.locator('[data-pick="frogs"]').click();
  // One species is shown at the time it is out; the other side lets it go.
  await plan.locator('.plan-species').selectOption('bandy-bandy');
  await on('night');
  await plan.locator('[data-when="day"]').click();
  await on('day');
  await expect(plan.locator('.plan-species')).toHaveValue('');
  // A refresh keeps Day, opening the app again starts on night.
  await page.reload();
  await on('day');
  await page.goto('about:blank');
  await openMap(page);
  await expect(page.locator('#day-night [data-when="night"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await on('night');
});

test('Today and Plan show nothing past the search distance @site', async ({ page }) => {
  test.setTimeout(90000); // 27 s here with the 606 walks of 2 Jan 2027, and past 30 on a busy GitHub machine
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  const far = (tab) => page.locator(`#tab-${tab} .place-km, #tab-${tab} .spot-list .meta, #tab-${tab} .spot-list .name`).evaluateAll((ns) => ns.flatMap((n) => [...n.textContent.matchAll(/([\d.]+) km(?! walk)/g)].map((m) => Number(m[1]))));
  await page.getByRole('tab', { name: 'Plan' }).click();
  for (const km of [15, 40]) {
    await page.evaluate((r) => window.__hfMap.setFilter({ radiusKm: r }), km);
    await expect(page.locator('#tab-plan > .meta').first()).toContainText(`within ${km} km of`, { timeout: 20000 });
    await expect(page.locator('#tab-plan .plan-day')).toHaveCount(7, { timeout: 20000 });
    for (const k of [0, 3, 6]) {
      await page.locator('#tab-plan .plan-day').nth(k).click();
      const kms = await far('plan');
      expect(kms.length).toBeGreaterThan(0);
      expect(Math.max(...kms), 'Plan').toBeLessThanOrEqual(km);
    }
    await expect(page.locator('#tab-tonight .show-all summary')).toContainText(`within ${km} km`);
    const kms = await far('tonight');
    expect(kms.length).toBeGreaterThan(0);
    expect(Math.max(...kms), 'Today').toBeLessThanOrEqual(km);
  }
  // Nowhere near: Plan says so rather than reaching further.
  await page.evaluate(() => window.__hfMap.setFilter({ radiusKm: 5, origin: { lat: -36.5, lng: 154, name: 'Nowhere' } }));
  await expect(page.locator('#tab-plan .plan-daycard')).toContainText('No spots within 5 km of Nowhere', { timeout: 20000 });
});

test('same conditions, same answer: reloads give identical spots, order, scores and colours @site', async ({ page }) => {
  // Five full loads of the app: 53 s with the 606 walks of 2 Jan 2027, and past 60 on a busy GitHub machine. This checks answers, not speed.
  test.setTimeout(150000);
  // Slow and out of order: every forecast answer is held back a random time.
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, async (route) => {
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 400)));
    const { fakeForecastBody } = await import('./fake-forecast.js');
    await route.fulfill({ contentType: 'application/json', body: fakeForecastBody(route.request().url()) });
  });
  const snapshot = async () => {
    await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
    await page.getByRole('tab', { name: 'Today' }).click();
    await expect(page.locator('#tab-tonight details.q-item').first()).toBeVisible();
    return page.locator('#tab-tonight details.q-item summary').evaluateAll((els) => els.map((e) => `${e.innerText.replace(/\s+/g, ' ')} | ${[...e.querySelectorAll('[class*="go-"]')].map((x) => x.className).join(',')}`));
  };
  await openMap(page);
  const first = await snapshot();
  expect(first.length).toBeGreaterThan(3);
  for (let i = 0; i < 3; i++) {
    // Clear the kept forecast so each reload fetches again, in a new order.
    await page.evaluate(async () => (await import('/src/forecast-store.js')).forecastStore.removeItem('hf.forecast.v2'));
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    expect(await snapshot()).toEqual(first);
  }
  await forecastKept(page);
  // Forecast down inside the hour: the kept snapshot answers, so nothing changes (stale fallback: unit test).
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // Dropping every route also drops the made-up answers, so put them back: no test may reach the real services.
  await page.route(/api\.inaturalist\.org|firestore\.googleapis\.com/, (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, (route) => route.abort());
  // unrouteAll dropped the no-network answers too: put them back, so nothing
  // here reaches a live server (accounts, sightings, the backup forecast).
  await page.route(/api\.inaturalist\.org|firestore\.googleapis\.com|api\.met\.no/, (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) => route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(await snapshot()).toEqual(first);
  await expect(page.locator('#tab-tonight .as-of')).toContainText('Forecast from Open-Meteo as of');
});

for (const hour of [12, 21]) test(`the ideal weather chart uses the top spot in the list, as sorted, and says so, at ${hour}:00`, async ({ page }) => {
  test.setTimeout(60000); // six lists of every spot within 100 km: 18 to 28 s on GitHub's machines
  await atHour(page, hour);
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  const tab = page.locator('#tab-tonight');
  for (const group of ['all', 'frogs']) {
    await page.evaluate((g) => window.__hfMap.setFilter({ group: g, radiusKm: 100 }), group);
    await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
    for (const sort of ['site', 'distance', 'best']) {
      await tab.locator('.tool-fold').evaluate((d) => { d.open = true; });
      await tab.getByLabel('Sort spots by').selectOption(sort);
      const top = await tab.locator('.q-item .name').first().evaluate((n) => n.childNodes[0].textContent);
      await expect(tab.locator('[data-forecast-fit]')).toContainText(`Forecast for the top spot in your list, ${top}, `);
    }
  }
});

test('audit: one score everywhere, and filters survive a refresh @site', async ({ page }) => {
  await openMap(page);
  const map = page.locator('#map');
  await expect(map).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  // The map card, Today and the spot page show the same number.
  const card = page.locator('.spot-card').first();
  const id = await card.getAttribute('data-card');
  const ten = (await card.locator('.pct').innerText()).replace(/\/100.*/s, '');
  expect(ten).toMatch(/^\d{1,3}$/);
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator(`#tab-tonight [data-score-id="${id}"] .q-pct`)).toContainText(ten);
  await expect(page.locator('#tab-tonight .evening')).toContainText('8 to 11pm');
  // Radius and animal filter are still on after a refresh, with the same spots.
  // Going further out brings in more spots, and there is no list until they are scored.
  await page.evaluate(() => window.__hfMap.setFilter({ group: 'snakes', radiusKm: 50 }));
  await expect(map).toHaveAttribute('data-ranking', 'tonight');
  const list = () => page.evaluate(() => window.__hfMap.picked().map((p) => p.spot.id));
  const before = await list();
  await expect(page.locator('#tab-tonight .q-pct').first()).toContainText('snakes');
  await page.reload();
  await expect(map).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await expect(page.locator('#place-btn .place-name')).toContainText('50 km');
  expect(await list()).toEqual(before);
});

test('the Today icon wears the colour of today\'s rating on every tab', async ({ page }) => {
  const icon = page.locator('.dock [data-tab="tonight"]');
  await openMap(page);
  // Coloured on the map, before Today has been opened.
  await expect(icon).toHaveClass(/go-[0-4]/, { timeout: 15000 });
  for (const time of ['day', 'night']) {
    await page.evaluate((t) => window.__hfMap.setFilter({ time: t }), time);
    await expect(page.locator(`#tab-tonight [data-when="${time}"]`)).toHaveAttribute('aria-pressed', 'true');
    const verdict = page.locator('#tab-tonight [data-night-verdict]');
    await expect(verdict).toHaveCount(1);
    await expect(icon).toHaveClass(`go-${await verdict.getAttribute('data-night-verdict')}`);
  }
  // Plan's own rating for tonight has the same colour.
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.locator('#tab-plan [data-when="night"]').click();
  await expect(page.locator('.plan-day .sc').first()).toHaveClass(new RegExp(await icon.getAttribute('class')), { timeout: 15000 });
});

test('the Today icon stays plain with no forecast', async ({ page }) => {
  const icon = page.locator('.dock [data-tab="tonight"]');
  await page.route(/api\.open-meteo\.com\/v1\/forecast|raw\.githubusercontent\.com/, (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await openMap(page);
  await page.locator('#tab-tonight').getByText('No scores today').waitFor({ state: 'attached', timeout: 15000 });
  await expect(icon).not.toHaveClass(/go-/);
  await expect(icon).toHaveAttribute('aria-label', 'Today');
});

test('audit: a spot opened straight from a link gets its score @site', async ({ page }) => {
  await page.goto('/index.html#spot=darri-track');
  await expect(page.locator('#tab-spot .ss-box').first()).toContainText('/100', { timeout: 15000 });
  await page.waitForLoadState('networkidle');
});

test('a stormy night leaves a good day alone: no red 0%, the reason once, bars match numbers', async ({ page }) => {
  await atHour(page, 9);
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, async (route) => {
    const { fakeForecastBody } = await import('./fake-forecast.js');
    const body = JSON.parse(fakeForecastBody(route.request().url()));
    // Storms at 9 and 10pm in Sydney.
    for (const om of [body].flat()) om.hourly.weather_code = om.hourly.time.map((t) => ([21, 22].includes((Number(t.slice(11, 13)) + (om.utc_offset_seconds ? 0 : 11)) % 24) ? 95 : 1));
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  const item = page.locator('#tab-tonight [data-score-id]').first();
  // The night is over a safety limit: it keeps its real score, with the warning beside it (Lucas, 29 Dec 2026).
  await expect(item.locator('.q-pct')).toHaveText(/^\d+\/100$/);
  await expect(item.locator('[data-unsafe]')).toContainText('Not advised: storms likely');
  await page.locator('#tab-tonight [data-when="day"]').click();
  await expect(item.locator('.q-pct')).toHaveText(/^[1-9]\d*\/100$/);
  await expect(page.locator('#tab-tonight .nv-top')).toHaveText([/^Today as a day/]);
  // Only kinds with a chance by day, each marked as such: nothing at a red 0% for the stormy night.
  for (const g of await item.locator('.q-g').allInnerTexts()) expect(g).toMatch(/^(Lizards|Snakes|Turtles)\s*[1-9]\d*%$/);
  const pills = await item.locator('.q-g').count();
  expect(pills).toBeGreaterThan(0);
  await item.locator('summary').first().click();
  await expect(item.locator('.score-tile')).toHaveCount(pills);
  await expect(item.locator('.why-list li').first()).toBeVisible();
  // The full working is there, behind one tap.
  await expect(item.locator('[data-working] ul')).toBeHidden();
  await item.locator('[data-working] summary').click();
  await expect(item.locator('[data-working] ul')).toContainText('Place');
  for (const row of await item.locator('.sc-list').first().locator('.sc-row').all()) {
    expect(await row.locator('.sc-bar i').evaluate((i) => i.style.width)).toBe(await row.locator('.sc-top b').innerText());
  }
  // Same score, same colour, wherever it is listed.
  const colours = await page.locator('#tab-tonight .q-pct').evaluateAll((els) => {
    const by = {};
    for (const e of els) (by[e.firstChild.textContent] ??= new Set()).add(/go-\w+/.exec(e.className)[0]);
    return Object.entries(by).filter(([, s]) => s.size > 1).map(([k, s]) => `${k}: ${[...s]}`);
  });
  expect(colours).toEqual([]);
});

test('one forecast of three with a storm: said as possible, and the night keeps its score', async ({ page }) => {
  await atHour(page, 9);
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, async (route) => {
    const { fakeForecastBody } = await import('./fake-forecast.js');
    const { STORM_MODELS } = await import('../../src/scoring/storms.js');
    const url = route.request().url();
    const body = JSON.parse(fakeForecastBody(url));
    for (const om of [body].flat()) {
      const storm = om.hourly.time.map((t) => (t.endsWith('T21:00') ? 95 : 1));
      om.hourly.weather_code = storm;
      // Only the first model shows it.
      if (url.includes('models=')) STORM_MODELS.forEach((m, i) => { om.hourly[`weather_code_${m}`] = i ? storm.map(() => 1) : storm; });
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight .storm-note')).toHaveText('Storm possible near some spots, 8pm to 11pm (1 of 3 forecasts).');
  await expect(page.locator('#tab-tonight [data-score-id]').first()).toBeVisible();
  await expect(page.locator('#tab-tonight [data-other-unsafe]')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test('audit: a gusty day and night keep their scores, never say Definitely go, and say why @site', async ({ page }) => {
  await atHour(page, 7);
  // Gusts over the limit everywhere: every spot keeps what the weather really does to
  // the animals, with a warning beside it (Lucas, 29 Dec 2026: never 0, never red for that alone).
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, async (route) => {
    const { fakeForecastBody } = await import('./fake-forecast.js');
    const body = JSON.parse(fakeForecastBody(route.request().url()));
    for (const om of [body].flat()) om.hourly.wind_gusts_10m = om.hourly.wind_gusts_10m.map(() => 60);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await expect(page.locator('#map')).toHaveAttribute('data-spot-count', '10');
  await expect(page.locator('#map .hf-zero')).toHaveCount(0);
  await expect(page.locator('#map-cards .spot-card')).toHaveCount(10);
  await expect(page.locator('#map-cards [data-rough]')).toContainText('going out is not advised');
  await expect(page.locator('#map-cards [data-rough]')).toContainText('gusts of 60 km/h');
  await expect(page.locator('#map-cards [data-rough] a')).toHaveAttribute('href', /bom\.gov\.au/);
  const card = page.locator('#map-cards .spot-card').first();
  await expect(card.locator('.pct')).toHaveText(/^[1-9]\d*\/100$/);
  await expect(card.locator('[data-unsafe]')).toHaveText('Not advised: gusts to 60 km/h.');
  await expect(page.locator('#map-cards .pct.go-4')).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/map.png` });
  // Intel's wind strip marks gusts too, so it agrees with the map.
  const wind = await page.evaluate(async () => {
    const { conditionsChart } = await import('./src/intel.js');
    const { groups } = await (await fetch('data/scoring-model.json')).json();
    const box = document.createElement('div');
    box.append(...conditionsChart(groups.find((g) => g.id === 'snakes'), { id: 'bandy-bandy' }, { tempWindow: 14, rain72: 17, rhWindow: 85, windMax: 23, gustMax: 45 }));
    return { text: box.textContent, left: box.querySelector('.cc-gust').style.left };
  });
  expect(wind.text).toContain('steady 23 km/h, gusts 45 km/h (dashed), over the safety limit');
  expect(wind.left).toBe('90%');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(page.locator('#tab-plan .plan-day .r').first()).toHaveText('gusts 60 km/h', { timeout: 15000 });
  await expect(page.locator('#tab-plan .plan-day .sc').first()).not.toHaveText('Definitely go');
  await expect(page.locator('#tab-plan .plan-spots .q-pct').first()).toHaveText(/^[1-9]\d*/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/plan.png` });
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight [data-rough]')).toContainText('going out is not advised');
  await expect(page.locator('#tab-tonight [data-bt-title]')).toContainText(/^Not advised/);
  await expect(page.locator('#tab-tonight details.q-item')).toHaveCount(10);
  await expect(page.locator('#tab-tonight details.q-item [data-unsafe]')).toHaveCount(10);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tonight.png` });
  await expect(page.locator('#tab-tonight .q-pct.go-4')).toHaveCount(0);
});

test('audit: a walk with parking inside the West Head gate says so and links the outside parking @site', async ({ page }) => {
  await page.goto('/index.html#spot=salvation-loop-trail-west-head');
  const gate = page.locator('#tab-spot .gate-warn[data-gate]');
  await expect(gate).toContainText('car must be out before');
  // Closest parking outside the gate by the real walk (dotted line), checked on the ground.
  await expect(gate).toContainText('bottom of Centre Trail');
  await expect(gate).toContainText('km each way along the dotted line');
  await expect(gate).toContainText('checked on the ground');
  await expect(gate).toContainText('check for signs');
  await expect(gate.locator('[data-outside-parking]')).toHaveAttribute('href', /-33\.6523/);
  await expect(page.locator('#map .hf-aftergate')).toHaveCount(1);
  await expect(page.locator('#map .hf-pin.park.after')).toHaveCount(1);
  await gate.locator('[data-show-after-gate]').click();
  await page.waitForLoadState('networkidle');
});

test('cruise: a walk that parks on the road is a numbered stop that opens the walk @site', async ({ page }) => {
  await page.goto('/index.html#spot=bobbin-head-roads-night-cruise');
  await page.locator('#tab-spot [data-open-all]').click();
  const stop = page.locator('#tab-spot .sd-stops li[data-kind="walk"]').filter({ hasText: 'Gibberagong' });
  await expect(stop).toHaveCount(1);
  await expect(stop).toContainText('Park at Bobbin Head');
  await expect(page.locator('#map .hf-pin.k-walk')).not.toHaveCount(0);
  await stop.locator('[data-walk-stop]').click();
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', 'gibberagong-track-bobbin-head');
});

test('a spot page redrawn right after a tap keeps the sections that tap opened @site', async ({ page }) => {
  // A score arriving redraws the page, sometimes before the browser has reported what was just opened.
  await page.goto('/index.html#spot=bobbin-head-roads-night-cruise');
  await expect(page.locator('#tab-spot [data-spot-scores]')).toHaveCount(1, { timeout: 15000 });
  const [open, all] = await page.evaluate(() => {
    document.querySelector('#tab-spot [data-open-all]').click();
    document.querySelector('#tab-spot .sd-save').click(); // saving redraws the page
    const boxes = [...document.querySelectorAll('#tab-spot details[data-fold]')];
    return [boxes.filter((b) => b.open).length, boxes.length];
  });
  expect(all).toBeGreaterThan(2);
  expect(open).toBe(all);
});

test('the kept forecast stays out of the space walks are saved in, however many spots there are @site', async ({ page }) => {
  // Kept for every spot at once, it once filled localStorage, and then a walk could not be saved.
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('hf.forecast.v2', '{"old":true}'); } });
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await forecastKept(page);
  const kept = await page.evaluate(async () => ({
    local: localStorage.getItem('hf.forecast.v2'),
    used: Object.keys(localStorage).reduce((n, k) => n + localStorage.getItem(k).length, 0),
    store: ((await (await import('/src/forecast-store.js')).forecastStore.getItem('hf.forecast.v2')) || '').length
  }));
  expect(kept.local).toBeNull();
  expect(kept.used).toBeLessThan(500000);
  expect(kept.store).toBeGreaterThan(1000);
});

test('best potential score: tapping it shows when to go, the weather to wait for and what could be found @site', async ({ page }) => {
  await atHour(page, 9);
  await page.goto('/index.html#spot=narrabeen-lagoon-trail-deep-creek');
  const line = page.locator('#tab-spot .ss-under .ss-best');
  const screen = page.locator('#best-screen');
  const score = screen.locator('[data-best-score]');
  await page.locator('#tab-spot [data-box="night-all"]').click({ timeout: 15000 });
  const text = await line.textContent();
  await line.click();
  // The number is the one on the spot's page.
  await expect(screen.locator('.help-top')).toContainText('Narrabeen');
  expect(text).toBe(`Best potential score ${await score.textContent()}`);
  for (const step of ['1. Go in these months', '2. Wait for this weather', '3. What you could find']) await expect(screen.getByRole('heading', { name: step })).toBeVisible();
  // Frogs want their own weather, and only frogs are listed.
  const weather = screen.locator('.bs-weather');
  const all = await weather.textContent();
  await screen.locator('[data-best="frogs"]').click();
  await expect(score).toHaveText(/^\d+%$/);
  expect(await weather.textContent()).not.toBe(all);
  await expect(screen.locator('[data-notable]').first()).toBeVisible();
  // An animal opens its profile, and back comes back to the same screen.
  await screen.locator('[data-notable]').first().click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
  await expect(screen).toHaveCount(0);
  await page.goBack();
  await expect(screen.locator('[data-best="frogs"]')).toHaveAttribute('aria-pressed', 'true');
  // By day there are no frogs, so it shows everything again.
  await screen.locator('[data-best="day"]').click();
  await expect(screen.locator('[data-best="frogs"]')).toHaveCount(0);
  await expect(score).toHaveText(/^\d{1,3}\/100$/);
  // Back closes it and stays on the spot (Escape stands in for the phone's back button, as in tidy.spec.js).
  await page.keyboard.press('Escape');
  await expect(screen).toHaveCount(0);
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', 'narrabeen-lagoon-trail-deep-creek');
  await line.click();
  await screen.locator('.help-x').click();
  await expect(screen).toHaveCount(0);
});

test('spot scores: a grid of day and night by animal, each box with its reasons, species and ideal weather @site', async ({ page }) => {
  await atHour(page, 9);
  await page.goto('/index.html#spot=narrabeen-lagoon-trail-deep-creek');
  const card = page.locator('#tab-spot [data-spot-scores]');
  const under = card.locator('.ss-under');
  await expect(card).toBeVisible({ timeout: 15000 });
  // It opens on what the filter shows: all animals, on the better outing.
  await expect(card.locator('.ss-box[aria-pressed="true"]')).toHaveAttribute('data-box', /-all$/);
  await expect(under.locator('h3')).toContainText('All animals');
  await expect(under.locator('.ss-best')).toHaveText(/^Best potential score \d{1,3}\/100$/);
  await expect(card.locator('[aria-label="No frogs by day"]')).toBeVisible();
  // Day snakes: only day snakes, each a real chance, and the weather beside the ideal.
  await card.locator('[data-box="day-snakes"]').click();
  await expect(under.locator('h3')).toHaveText('Snakes by day');
  await expect(under.locator('.ss-best')).toHaveText(/^Best potential score \d+%$/);
  await expect(under.locator('[data-notable="red-bellied-black-snake"]')).toBeVisible();
  await expect(under.locator('[data-ideal="tempWindow"]')).toContainText('\u00b0C');
  await card.locator('[data-box="night-frogs"]').click();
  await expect(under.locator('h3')).toHaveText('Frogs after dark');
  await expect(under.locator('.ss-best')).toHaveText(/^Best potential score \d+%$/);
  await expect(under.locator('[data-notable="red-bellied-black-snake"]')).toHaveCount(0);
  await expect(card.locator('.ss-box[aria-pressed="true"]')).toHaveCount(1);
  // A redraw of the same spot keeps the box; closing and opening it again starts fresh.
  await page.locator('#tab-spot .sd-save').click();
  await expect(card.locator('[data-box="night-frogs"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(under.locator('h3')).toHaveText('Frogs after dark');
  await page.waitForLoadState('networkidle');
});

test('spot scores: three notable, three most likely, no doubles, nothing from the life list, and one filter over both rows @site', async ({ page }) => {
  await atHour(page, 21);
  await page.addInitScript(() => localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: 'made-up', date: '2026-12-01', spotId: null, place: { name: 'Made up' }, hours: 1, method: 'walk', found: [{ speciesId: 'broad-tailed-gecko', how: 'seen' }] }])));
  await page.goto('/index.html#spot=mill-creek-track-dharug');
  const card = page.locator('#tab-spot [data-spot-scores]');
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.locator('[data-box="night-all"]').click();
  const row = (name) => card.locator(`[data-photos="${name}"]`);
  const idsIn = (name) => row(name).locator('.why-row [data-notable]').evaluateAll((all) => all.map((x) => x.dataset.notable));
  const noDoubles = async () => { const all = [...await idsIn('notable'), ...await idsIn('likely')]; expect(new Set(all).size).toBe(all.length); };
  expect(await idsIn('notable')).toHaveLength(3);
  expect(await idsIn('likely')).toHaveLength(3);
  expect(await idsIn('notable')).not.toContain('broad-tailed-gecko');
  await noDoubles();
  await expect(row('likely').locator('summary')).toHaveText(/^\d+ more species$/);
  // Snakes changes both rows.
  await expect(card.locator('.ss-kinds')).toHaveCount(1);
  await card.locator('[data-only="snakes"]').click();
  await expect(card.locator('[data-only="snakes"]')).toHaveAttribute('aria-pressed', 'true');
  const taxa = await page.evaluate(async (ids) => { const { species } = await (await fetch('/data/species.json')).json(); return ids.map((id) => species.find((s) => s.id === id).taxon); }, [...await idsIn('notable'), ...await idsIn('likely')]);
  expect(taxa.length).toBeGreaterThan(3);
  expect(new Set(taxa)).toEqual(new Set(['snake']));
  await noDoubles();
  // A redraw of the page keeps the filters; a Frogs box needs none.
  await page.locator('#tab-spot .sd-save').click();
  await expect(card.locator('[data-only="snakes"]')).toHaveAttribute('aria-pressed', 'true');
  await card.locator('[data-box="night-frogs"]').click();
  await expect(card.locator('.ss-kinds')).toHaveCount(0);
  await expect(row('notable').locator('.why-row [data-notable]')).toHaveCount(3);
  await page.waitForLoadState('networkidle');
});

test('spot scores: a night over the gust limit says so once and keeps its real chances, and a species opens in Intel @site', async ({ page }) => {
  await atHour(page, 9);
  // Over the limit it keeps tonight's real chances, with the warning (Lucas, 29 Dec 2026).
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, async (route) => {
    const body = JSON.parse(fakeForecastBody(route.request().url()));
    for (const om of [body].flat()) om.hourly.wind_gusts_10m = om.hourly.time.map(() => 60);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/index.html#spot=darri-track');
  const card = page.locator('#tab-spot [data-spot-scores]');
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.locator('[data-box="night-snakes"]').click();
  await expect(card.locator('[data-reason="veto"]')).toHaveCount(1);
  await expect(card.locator('[data-reason="veto"]')).toContainText('Gusts up to 60 km/h');
  await expect(card.locator('[data-reason="veto"]')).toContainText('not advised');
  await expect(card.locator('.ss-under')).not.toContainText('on a safe night');
  const first = card.locator('[data-notable]').first();
  const id = await first.getAttribute('data-notable');
  await first.click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
  await expect(page.locator('#tab-intel h2').first()).toContainText(await page.evaluate(async (x) => (await (await fetch('/data/species.json')).json()).species.find((s) => s.id === x).commonName, id));
});

test('map: private bush shows as a faint grey hatch from zoom 13, and the key explains it @site', async ({ page }) => {
  // Made-up private bush square, not real land: only checks the drawing.
  await page.route(/data\/habitat\/index\.json/, async (route) => {
    const res = await route.fetch();
    const index = await res.json();
    await route.fulfill({ response: res, json: { ...index, privateTiles: ['3767_2455'] } });
  });
  await page.route(/data\/habitat\/private\/3767_2455\.json/, (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[151.14, -33.725], [151.145, -33.725], [151.145, -33.72], [151.14, -33.72], [151.14, -33.725]]] } }
  ] } }));
  await openMap(page);
  const box = page.locator('#map');
  await page.evaluate(() => window.__hfMap.map.setView([-33.7225, 151.1425], 13, { animate: false }));
  await expect(box).toHaveAttribute('data-zone-mode', 'zones');
  await expect(box).toHaveAttribute('data-private-tiles', '1');
  // The Legend names it only while it is on screen (Lucas, 31 Dec 2026).
  await page.locator('#layers-btn').click();
  await expect(page.locator('#layers-panel [data-key="private"]')).toBeVisible();
  // Zoomed out it goes with the zones.
  await page.evaluate(() => { window.__hfMap.map.setZoom(10, { animate: false }); });
  await expect(box).toHaveAttribute('data-zone-mode', 'bushland');
  await expect(page.locator('#layers-panel [data-key="private"]')).toBeHidden();
  await expect(page.locator('#layers-panel [data-key="woodland-ridge"]')).toBeVisible();
});

test('map: bush where access is not confirmed has dots over its colour, its own line in the Legend, and says so when tapped @site', async ({ page }) => {
  // Made-up squares over real habitat colours: only checks the drawing.
  await page.route(/data\/habitat\/index\.json/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...await res.json(), privateTiles: ['3767_2455'] } });
  });
  const square = [[[151.05, -33.79], [151.18, -33.79], [151.18, -33.69], [151.05, -33.69], [151.05, -33.79]]];
  await page.route(/data\/habitat\/private\/3767_2455\.json/, (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { m: 1 }, geometry: { type: 'Polygon', coordinates: square } }] } }));
  await openMap(page);
  await page.evaluate(() => window.__hfMap.map.setView([-33.7225, 151.1425], 13, { animate: false }));
  await expect(page.locator('#map')).toHaveAttribute('data-private-tiles', '1');
  await page.locator('#layers-btn').click();
  await expect(page.locator('#layers-panel [data-key="check"]')).toBeVisible();
  await expect(page.locator('#layers-panel [data-key="private"]')).toBeHidden();
  await page.locator('#layers-btn').click();
  const tapped = () => page.evaluate(() => {
    const m = window.__hfMap.map;
    let found = null;
    m.eachLayer((l) => { if (!found && l.hfTile === '3767_2455' && l.feature?.properties.z && m.getBounds().contains(l.getBounds().getCenter())) found = l; });
    found?.fire('click', { latlng: found.getBounds().getCenter(), originalEvent: new MouseEvent('click') }, true);
    return Boolean(found);
  });
  await expect.poll(tapped).toBe(true);
  await expect(page.locator('.zone-card .check-note')).toContainText('Check access first');
});

test('an open spot past the search distance still shows its habitat colours @site', async ({ page }) => {
  await page.goto('/index.html#spot=darri-track');
  await expect(page.locator('#map')).toHaveAttribute('data-site', 'darri-track');
  // How much of the map's canvases is painted: habitat fills thousands of these samples, pins and lines few.
  const painted = () => page.evaluate(() => [...document.querySelectorAll('#map canvas')].reduce((sum, c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4 * 97) if (d[i]) n++;
    return sum + n;
  }, 0));
  await page.evaluate(() => window.__hfMap.setFilter({ radiusKm: 5 }));
  await expect.poll(painted).toBeGreaterThan(1000);
  // Back on the main map the colours stay inside the ring. Close the spot the way a person does, so the app
  // doesn't open it again when more data arrives.
  await page.evaluate(() => { location.hash = ''; });
  await page.locator('[data-tab="map"]').click();
  await expect(page.locator('#map')).not.toHaveAttribute('data-site', /./);
  // Look again each time: the colours are painted a moment after the move.
  await expect.poll(async () => {
    await page.evaluate(() => { window.__hfMap.map.setView([-33.7193, 151.1501], 14, { animate: false }); });
    return painted();
  }).toBeLessThan(1000);
});

test('map: zoomed out, the live site\'s tiled habitat is drawn', async ({ page }) => {
  // The repo's own map is one small file, so this gives it the live site's tiles for zoomed-out views.
  const bush = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { z: 'heath-rock', made: 'up' }, geometry: { type: 'Polygon', coordinates: [[[151.1, -33.7], [151.2, -33.7], [151.2, -33.6], [151.1, -33.7]]] } }] };
  await page.route(/data\/habitat\/index\.json/, async (route) => {
    const index = await (await route.fetch()).json();
    await route.fulfill({ json: { ...index, bushlandZoom: 8, bushlandTiles: ['235_153'], overviewZoom: 10, overviewTiles: ['942_613'], parts: { '235_153': ['not-asked-for', 10], '942_613': ['not-asked-for', 10] } } });
  });
  const asked = [];
  await page.route(/data\/habitat\/(bushland|overview)\/\d+_\d+\.json/, (route) => { asked.push(route.request().url().match(/(bushland|overview)\/\d+_\d+/)[0]); return route.fulfill({ json: bush }); });
  await openMap(page);
  const drawn = () => page.evaluate(() => { let n = 0; window.__hfMap.map.eachLayer((l) => { if (l.feature?.properties.made) n++; }); return n; });
  for (const [zoom, tile] of [[9, 'bushland/235_153'], [12, 'overview/942_613']]) {
    await page.evaluate((z) => { window.__hfMap.map.setView([-33.65, 151.15], z, { animate: false }); }, zoom);
    await expect.poll(() => asked).toContain(tile);
    await expect.poll(drawn).toBe(1);
  }
});

test('Targets only uses the targets found within the search, and a tick leaves one out without untargeting it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf-targets', JSON.stringify(['golden-crowned-snake', 'monk-snake'])));
  await openMap(page);
  await page.locator('#filter-btn').click();
  await page.locator('#targets-only').click();
  await page.locator('[data-filter-done]').click();
  await page.locator('#target-chip').click();
  const panel = page.locator('#target-panel');
  // In range: marked and ticked. Western Australia's Monk Snake: greyed, still a target.
  const near = panel.locator('li', { has: page.locator('[data-species="golden-crowned-snake"]') }).first();
  const far = panel.locator('li', { has: page.locator('[data-species="monk-snake"]') }).first();
  await expect(near).toHaveClass(/in-use/);
  await expect(near.locator('[data-in-search]')).toBeChecked();
  await expect(far).toHaveClass(/out-of-area/);
  await expect(far.locator('[data-in-search-off]')).toHaveText('Not in your area');
  await near.locator('[data-in-search]').uncheck();
  await expect(near).not.toHaveClass(/in-use/);
  await expect(near.locator('.star')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hf-targets')))).toEqual(['golden-crowned-snake', 'monk-snake']);
});
