import { readFileSync } from 'node:fs';
// Live walk map, start and finish times, route drawer, night review, patterns.
// All positions here are made up.
import { test, expect } from '@playwright/test';
import { pickWhere } from './pick-where.js';
import { fakeForecastBody } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const KEY = 'hf.walkLogs.v1';
const asked = [];

test.beforeEach(async ({ page }, testInfo) => {
  // No account database here, so walks can be recorded without logging in (accounts.spec.js covers that).
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  const errors = [];
  asked.length = 0;
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.inaturalist\.org/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }));
  // One made-up creek running north to south through the box, and no roads.
  await page.route(/portal\.spatial\.nsw\.gov\.au/, (r) => {
    asked.push(r.request().url());
    // A made-up slope falling east, 2 m every 20 m or so.
    const slope = [...Array(200)].map((_, k) => ({ type: 'Feature', properties: { elevation: 420 - 2 * k }, geometry: { type: 'LineString', coordinates: [[151.13 + k * 0.0002, -33.74], [151.13 + k * 0.0002, -33.69]] } }));
    const features = r.request().url().includes('Elevation') ? slope : r.request().url().includes('NSW_Water_Theme/MapServer/5') ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[151.151, -33.74], [151.151, -33.69]] } }] : [];
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features }) });
  });
  await page.route(/mapprod3\.environment\.nsw\.gov\.au/, (r) => { asked.push(r.request().url()); return r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }); });
  testInfo.errors_ = errors;
});
test.afterEach(async ({ page }) => { if (!page.isClosed()) expect(await page.locator('body').textContent()).not.toMatch(/\[object |undefined/); });
test.afterEach(async ({}, testInfo) => { expect(testInfo.errors_, 'console and page errors').toEqual([]); });

const ready = (page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
async function openLog(page) {
  await page.goto('/index.html');
  await ready(page);
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
}
const logs = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), KEY);
const yesterday = () => new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date())}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** An old-style log, saved before times, routes and reviews existed. */
async function seedOldLog(page) {
  await page.addInitScript(([k, date]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify([{ id: `${date}-darri-track`, date, spotId: 'darri-track', hours: 2, method: 'walk', found: [{ speciesId: 'broad-tailed-gecko', how: 'seen', count: 1 }, { speciesId: 'red-crowned-toadlet', how: 'heard' }], notes: 'old note', targets: [], modelVersion: 'pending', source: 'Logged in the Habitat Finder app' }]));
  }, [KEY, yesterday()]);
}

test('live walk: map with my dot, trail and stops; a find is pinned where I stand', async ({ page, context }) => {
  test.setTimeout(60000); // up to 26 s on GitHub's machines
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7193, longitude: 151.1501, accuracy: 6 });
  await openLog(page);
  // A stop of my own at this spot shows while I walk it.
  await page.evaluate(() => localStorage.setItem('hf.myStops.v1', JSON.stringify({ a: { spotId: 'darri-track', type: 'flip', name: '', lat: -33.7195, lng: 151.1503, via: 'gps', seenOn: '2026-12-29', at: 1 } })));
  await pickWhere(page, 'darri-track');
  await page.getByRole('button', { name: 'Start walk' }).click();
  const panel = page.locator('.wk-panel');
  await expect(panel).toBeVisible();
  await expect(page.locator('.dock')).toBeHidden();
  await expect(page.locator('#map .hf-me')).toHaveCount(1);
  await expect(page.locator('#map .hf-route.on')).toHaveCount(1);
  expect(await page.locator('#map .hf-pin.stop').count()).toBeGreaterThan(3);
  await expect(page.locator('#map .hf-my-stop')).toHaveText('A');
  await expect(page.locator('#wk-gps')).toContainText('good to 6 m');
  // The dot sits in the part of the map left showing.
  const dot = await page.locator('#map .hf-me').boundingBox();
  const top = await panel.boundingBox();
  expect(dot.y).toBeGreaterThan(60);
  expect(dot.y + dot.height).toBeLessThan(top.y);
  await page.waitForTimeout(5000); // about 14 m in 5 s is a walk, not a drive
  await context.setGeolocation({ latitude: -33.71918, longitude: 151.1502, accuracy: 6 });
  await expect(page.locator('#map path.hf-walk')).toHaveCount(1);
  await page.locator('[data-wk-find]').click();
  await panel.locator('[data-species="red-crowned-toadlet"]').click();
  await expect(panel.locator('[data-species="red-crowned-toadlet"]')).toContainText('heard');
  await page.locator('[data-wk-done]').click();
  await expect(page.locator('#map .hf-find:not(.placed)')).toHaveCount(1);
  // A reload in the bush picks the walk up again.
  await page.reload();
  await ready(page);
  await expect(panel).toBeVisible();
  await expect(page.locator('#map .hf-find')).toHaveCount(1);
  // Finish needs two taps, then the review opens.
  await page.locator('[data-wk-finish]').click();
  await expect(panel).toBeVisible();
  // A GPS update between the two must not forget the first.
  await context.setGeolocation({ latitude: -33.71918, longitude: 151.1502, accuracy: 8 });
  await expect(page.locator('#wk-gps')).toContainText('good to 8 m');
  await expect(page.locator('[data-wk-finish]')).toHaveText('Tap again');
  await page.locator('[data-wk-finish]').click();
  await expect(page.locator('#map .hf-my-stop')).toHaveCount(0);
  await expect(page.locator('[data-rv="score"] .rv-g')).not.toHaveCount(0);
  await expect(page.locator('[data-rv="score"]')).toContainText('when you set out');
  // A walk just finished asks what it was like.
  await expect(page.locator('[data-rv="conditions"] .aw-tile').first()).toBeVisible();
  await expect(page.locator('[data-rv="found"]')).toContainText('from mapped water');
  await expect(page.locator('.dock')).toBeVisible();
  const [log] = await logs(page);
  expect(log.found[0].pts[0]).toEqual([-33.71918, 151.1502, expect.any(String), 'gps']);
  expect(log.before).toMatchObject({ kind: 'start', ten: expect.any(Number) });
  // The creek lookup asked for a rounded box, never the find itself.
  expect(asked.length).toBeGreaterThan(0);
  for (const u of asked) expect(new URL(u).searchParams.get('geometry').split(',').every((x) => /^-?\d+(\.\d{1,2})?$/.test(x))).toBe(true);
});

test('an old walk keeps its details and gains times, a drawn route, pins and a review', async ({ page }) => {
  test.slow(); // many steps: it takes about 30 seconds on the test machine, the usual limit
  await seedOldLog(page);
  await openLog(page);
  await page.locator('[data-review$="-darri-track"]').first().click();
  // Times, straight in the review.
  await page.getByLabel('Start time').fill('21:10');
  await page.locator('[data-rv-times]').click();
  await expect(page.locator('[data-rv="times"] .lg-error')).toContainText('both');
  await page.getByLabel('Finish time').fill('23:40');
  await page.locator('[data-rv-times]').click();
  await expect(page.locator('[data-rv="weather"] thead th')).toHaveText(['9pm', '10pm', '11pm']);
  await expect(page.locator('[data-rv="score"]')).toContainText('worked out afterwards');

  await expect(page.locator('[data-rv="score"] .rv-g').first()).not.toContainText('at the time');

  // Draw with the walking brush, then the driving one.
  await page.locator('[data-rv-draw]').click();
  await page.locator('[data-map="satellite"]').click();
  await expect(page.locator('#map')).toHaveAttribute('data-basemap', 'satellite');
  const box = await page.locator('#map').boundingBox();
  const drag = async (y) => {
    await page.mouse.move(box.width / 2 - 60, y);
    await page.mouse.down();
    await page.mouse.move(box.width / 2 + 60, y + 50, { steps: 8 });
    await page.mouse.up();
  };
  const centre = () => page.evaluate(() => window.__hfMap.map.getCenter());
  const before = await centre();
  await drag(200);
  await expect(page.locator('#map path.hf-walk.drawn')).toHaveCount(1);
  expect(await centre()).toEqual(before); // the brush draws, the map stays put
  await page.locator('[data-tool="drive"]').click();
  await drag(280);
  await drag(330);
  await expect(page.locator('#map path.hf-drive.drawn')).toHaveCount(2);
  await page.locator('[data-wk-undo]').click();
  await expect(page.locator('#map path.hf-drive.drawn')).toHaveCount(1);

  // Pins: two geckos, one toadlet.
  await page.locator('[data-tool="pins"]').click();
  await page.locator('[data-pin-species="broad-tailed-gecko"]').click();
  await page.mouse.click(150, 250);
  await page.mouse.click(260, 250);
  await page.locator('[data-pin-species="red-crowned-toadlet"]').click();
  await page.mouse.click(200, 380);
  await expect(page.locator('#map .hf-find.placed')).toHaveCount(3);
  await expect(page.locator('[data-pin-species="broad-tailed-gecko"]')).toContainText('(2)');
  await page.locator('[data-wk-save]').click();
  await expect(page.locator('#map')).toHaveAttribute('data-basemap', 'dark'); // the main map keeps its own

  // Two geckos, each with its own place, and the toadlet.
  await expect(page.locator('[data-found="broad-tailed-gecko"] .rv-finds li')).toHaveCount(2);
  await expect(page.locator('[data-found="red-crowned-toadlet"]')).toContainText('Placed by hand');
  await expect(page.locator('[data-rv="map"] path.hf-walk.drawn')).toHaveCount(1);
  const [log] = await logs(page);
  expect(log).toMatchObject({ notes: 'old note', hours: 2.5, drawn: [{ mode: 'walk' }, { mode: 'drive' }] });
  expect(log.found.find((f) => f.speciesId === 'broad-tailed-gecko')).toMatchObject({ how: 'seen', count: 1, pts: [expect.anything(), expect.anything()] });

  // Up close: a drop-down per find, with a time and quick taps that stick.
  const gecko = page.locator('[data-find="red-crowned-toadlet"]');
  await gecko.locator('> summary').click();
  await expect(gecko).toContainText('Elevation');
  await expect(gecko).toContainText('facing east');
  await gecko.getByText('What it was on and doing').click();
  await gecko.locator('[data-tap="substrate:leaf-litter"]').click();
  await gecko.locator('[data-tap="behaviour:calling"]').click();
  await expect(gecko).toHaveAttribute('open', '');
  await gecko.locator('input[type="time"]').fill('22:15');
  await expect(gecko).toContainText('after sunset');
  await expect(gecko.locator('> summary')).toContainText('Leaf litter, Calling');
  expect((await logs(page))[0].found.find((f) => f.speciesId === 'red-crowned-toadlet')).toMatchObject({ tags: { substrate: ['leaf-litter'], behaviour: 'calling' } });
  await page.locator('[data-rv="weather"] > summary').click();
  await expect(page.locator('[data-rv="weather"] table')).toBeVisible();

  // Each listed species' ideal weather against the night, with its chart on tap.
  const fit = page.locator('[data-rv="fit"]');
  await expect(fit).toContainText('You had');
  // One chart, a bubble per species: his finds first, tap one to colour it, then the rest.
  await expect(fit.locator('.wm-cross')).toHaveCount(1);
  const few = await fit.locator('[data-bubble]').count();
  expect(few).toBeGreaterThan(0);
  await fit.locator('[data-wm-species]').first().click();
  await expect(fit.locator('[data-wm-species]').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(fit.locator('.wm-say')).toContainText('You had');
  await fit.locator('[data-wm-all]').click();
  expect(await fit.locator('[data-bubble]').count()).toBeGreaterThan(few);
  await fit.locator('[data-fit-all] > summary').click();
  await expect(fit.locator('details.wf-row').first()).toContainText(/seen|heard|target/);
  await fit.locator('details.wf-row summary').first().click();
  await expect(fit.locator('.cc-key').first()).toContainText('This walk:');

  // The calibration export never carries a position or a drawn line.
  await page.getByRole('button', { name: 'Back to the log' }).click();
  await page.locator('.lg-export > summary').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export everything' }).click()]);
  const text = Buffer.concat(await (await dl.createReadStream()).toArray()).toString();
  expect(JSON.parse(text).logs[0]).toMatchObject({ startTime: '21:10', endTime: '23:40' });
  expect(text).not.toMatch(/drawn|"pts"|"track"|-33\.|151\./);
});

test('iNaturalist sightings wait in the review, go on with a tap, and one left off stays off', async ({ page }) => {
  await seedOldLog(page);
  const date = yesterday();
  const obs = (id, name, up, extra = {}) => ({ id, observed_on: date, time_observed_at: `${date}T21:30:00+11:00`, location: '-33.7192,151.1502', positional_accuracy: 10, obscured: false, photos: [], quality_grade: 'research', taxon: { id: id * 10, rank: 'species', name, preferred_common_name: name, ancestor_ids: up }, ...extra });
  const results = [obs(1, 'Made-up Owl', [19350]), obs(2, 'Made-up Moth', [47157]), obs(3, 'Far Owl', [19350, 7], { location: '-33.9,151.2' })];
  await page.route(/api\.inaturalist\.org\/v1\/observations\?.*d1=/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results }) }));
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'lucascameron'));
  await openLog(page);
  await page.locator('[data-review$="-darri-track"]').first().click();
  const card = page.locator('[data-rv="others"]');
  const waiting = card.locator('[data-rv-waiting] > li');
  await expect(waiting).toHaveCount(2);
  await expect(card).toContainText('Made-up Owl');
  await expect(card).not.toContainText('Far Owl');
  await card.getByRole('button', { name: 'Made-up Owl is not from this walk' }).click();
  await expect(waiting).toHaveCount(1);
  await card.getByRole('button', { name: 'Add Made-up Moth' }).click();
  await expect(waiting).toHaveCount(0);
  await expect(card.locator('.rv-others > li')).toHaveCount(1);
  await expect(card).toContainText('1 left off');
  await page.reload();
  await ready(page);
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  await page.locator('[data-review$="-darri-track"]').first().click();
  await expect(card.locator('.rv-others > li')).toHaveCount(1);
  await expect(card.locator('.rv-others > li')).toContainText('Made-up Moth');
});

test('after-walk checklist: optional taps that save at once, clear, and fold into a summary', async ({ page }) => {
  test.slow(); // many steps: it takes about 30 seconds on the test machine, the usual limit
  await page.setViewportSize({ width: 360, height: 740 });
  await seedOldLog(page);
  await openLog(page);
  const open = () => page.locator('[data-review$="-darri-track"]').first().click();
  await open();
  const card = page.locator('[data-rv="conditions"]');
  await expect(card.locator('.aw-tile')).toHaveCount(0); // an older walk is not nagged
  await card.locator('[data-aw-open]').click();
  await expect(card.locator('.aw-tile')).toHaveCount(7);
  await card.locator('[data-aw="frogs:overlapping"]').click();
  await expect(card.locator('[data-aw="frogs:overlapping"]')).toHaveAttribute('aria-pressed', 'true');
  await card.locator('[data-aw="wind:light"]').click();
  await card.locator('[data-aw="ground:wet"]').click();
  await card.locator('[data-aw="ground:wet"]').click(); // a second tap clears it
  expect((await logs(page))[0].conditions).toEqual({ frogs: 'overlapping', wind: 'light' });
  for (const b of await card.locator('.aw-tick').all()) expect(await b.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  await card.locator('[data-aw-done]').click();
  await expect(card.locator('.aw-sum div')).toHaveText(['Frogs callingLots', 'Wind on the trackLight']);
  await openLog(page);
  await open();
  await expect(card.locator('.aw-sum div')).toHaveCount(2);
  const [log] = await logs(page);
  expect(log.notes).toBe('old note');
  expect(log.found).toHaveLength(2);
});

test('closing the drawer with changes asks first and leaves the walk alone', async ({ page }) => {
  await seedOldLog(page);
  await openLog(page);
  await page.locator('[data-review$="-darri-track"]').first().click();
  await page.locator('[data-rv-draw]').click();
  await page.locator('[data-wk-fill]').click();
  await expect(page.locator('#map path.hf-walk.drawn')).toHaveCount(1);
  await page.locator('[data-wk-close]').click();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await page.locator('[data-wk-close]').click();
  await expect(page.locator('.wk-panel')).toHaveCount(0);
  expect((await logs(page))[0].drawn).toBeUndefined();
  // The map works as before afterwards.
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(page.locator('#map')).not.toHaveAttribute('data-site', /./);
});

test('past walk form takes a finish after midnight', async ({ page }) => {
  await openLog(page);
  await page.getByRole('button', { name: 'or add a past walk' }).click();
  await pickWhere(page, 'darri-track');
  await page.getByLabel('Date').fill(yesterday());
  // Two days back, so the finish is in the past whatever time the test runs.
  const day = new Date(Date.parse(yesterday()) - 86400000).toISOString().slice(0, 10);
  await page.getByLabel('Date').fill(day);
  await page.getByLabel('Start time').fill('22:30');
  await page.getByLabel('Finish time').fill('00:45');
  await expect(page.getByLabel('Hours')).toHaveValue('2.25');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await expect(page.locator('.rv-head')).toContainText('10:30pm to 12:45am');
  await expect(page.locator('[data-rv="weather"] thead th')).toHaveText(['10pm', '11pm', '12am']);
  await expect.poll(async () => (await logs(page))[0]).toMatchObject({ date: day, hours: 2.25, after: { own: expect.anything() } });
});

test('patterns page is honest about few walks and copies data without coordinates', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await seedOldLog(page);
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'lucascameron'));
  await page.route(/archive-api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await openLog(page);
  await page.locator('[data-patterns]').click();
  await expect(page.locator('[data-rv="needs"]')).toContainText('without start and finish times');
  await page.locator('[data-rv-copy]').click();
  await expect(page.locator('[data-rv-copy]')).toContainText('Copied');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('no coordinates');
  expect(text).not.toMatch(/-33\.\d|151\.\d|old note/);
  expect(text).toContain('against what the scores expected');
  // His walks feed the scores, with a way to switch that off.
  const card = page.locator('[data-rv="scores"]');
  await expect(card).toContainText('count so far');
  await card.locator('summary').click();
  await expect(card).toContainText('Red-crowned Toadlet: find rate up about');
  await page.locator('[data-rv-learn]').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('hf.walkLearning.v1'))).toBe('"off"');
});

test('a species page shows what his own walks add', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'lucascameron'));
  await page.goto('/#species=red-crowned-toadlet');
  const mine = page.locator('.in-sec', { hasText: 'From your walks' });
  await expect(mine).toContainText(/Found on 2 of 3 walks/);
  await expect(mine).toContainText('do not change any scores');
});

test('a rough line snaps to the trail, keeps his own line, and a saved route can be snapped later', async ({ page }) => {
  const route = JSON.parse(readFileSync('data/routes.json'));
  const path = route.routes.find((r) => r.id === 'darri-track').options.find((o) => o.pick === 'main').path;
  // A saved drawing about 20 m to one side of the real track.
  const rough = path.filter((_, i) => i % 3 === 0).map(([a, b]) => [a, b + 0.0002]);
  await page.addInitScript(([k, date, drawn]) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify([{ id: `${date}-darri-track`, date, spotId: 'darri-track', hours: 2, method: 'walk', drawn, found: [], targets: [], modelVersion: 'pending', source: 'x' }]));
  }, [KEY, yesterday(), [{ mode: 'walk', path: rough }]]);
  await openLog(page);
  await page.locator('[data-review$="-darri-track"]').first().click();
  await page.locator('[data-rv-draw]').click();
  const snap = page.locator('[data-wk-snap]');
  await expect(snap).toHaveAttribute('aria-pressed', 'false'); // nothing moves until he asks
  await expect(page.locator('#map path.hf-trails')).toHaveCount(1);
  await snap.click();
  await expect(page.locator('.wk-panel')).toContainText('snapped to the trails');
  await page.locator('[data-wk-save]').click();
  const [log] = await logs(page);
  expect(log.drawn[0].rough).toEqual(rough);
  expect(log.drawn[0].path).not.toEqual(rough);
  // And back again.
  await page.locator('[data-rv-draw]').click();
  await expect(snap).toHaveAttribute('aria-pressed', 'true');
  await snap.click();
  await expect(page.locator('.wk-panel')).not.toContainText('snapped to the trails');
  await page.locator('[data-wk-save]').click();
  expect((await logs(page))[0].drawn).toEqual([{ mode: 'walk', path: rough }]);
});

test('two walks in one night: a sighting that fits both waits on both until he picks', async ({ page }) => {
  const date = yesterday();
  await page.addInitScript(([k, d]) => {
    localStorage.setItem('hf.inatUser.v1', 'lucascameron');
    const w = (spotId, found = []) => ({ id: `${d}-${spotId}`, date: d, spotId, hours: 2, method: 'walk', found, targets: [], modelVersion: 'pending', source: 'x' });
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify([w('gibberagong-track-bobbin-head', [{ speciesId: 'broad-tailed-gecko', how: 'seen' }]), w('murrua-fire-trail-ku-ring-gai')]));
  }, [KEY, date]);
  const route = (JSON.parse(readFileSync('data/routes.json'))).routes.find((r) => r.id === 'gibberagong-track-bobbin-head').options[0].path;
  const murrua = (JSON.parse(readFileSync('data/routes.json'))).routes.find((r) => r.id === 'murrua-fire-trail-ku-ring-gai').options.flatMap((o) => o.path);
  const far = [...route].sort((a, b) => Math.min(...murrua.map((m) => Math.hypot(m[0] - b[0], m[1] - b[1]))) - Math.min(...murrua.map((m) => Math.hypot(m[0] - a[0], m[1] - a[1]))))[0];
  const obs = (id, name, extra) => ({ id, observed_on: date, time_observed_at: `${date}T21:30:00+11:00`, location: `${far[0]},${far[1]}`, positional_accuracy: 10, obscured: false, photos: [], quality_grade: 'research', taxon: { id: id * 10, rank: 'species', name, preferred_common_name: name, ancestor_ids: [19350] }, ...extra });
  const results = [obs(1, 'Clear Owl'), obs(2, 'Hidden Owl', { obscured: true })];
  await page.route(/api\.inaturalist\.org\/v1\/observations\?.*d1=/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results }) }));
  await openLog(page);
  const card = page.locator('[data-rv="others"]');
  const open = async (id) => { await page.locator(`[data-review$="${id}"]`).first().click(); };
  const back = () => page.getByRole('button', { name: 'Back to the log' }).click();
  await open('murrua-fire-trail-ku-ring-gai');
  await expect(card.locator('[data-rv-pending] li')).toHaveCount(1);
  await expect(card).toContainText('Hidden Owl');
  await expect(card).not.toContainText('Clear Owl'); // its GPS is on the other track
  await back();
  await open('gibberagong-track-bobbin-head');
  await expect(card.locator('[data-rv-waiting]')).toContainText('Clear Owl');
  await expect(card.locator('[data-move-to]')).toHaveText('Move to Murrua Fire Trail');
  await card.locator('[data-add-all]').click();
  await expect(card.locator('.rv-others')).toContainText('Clear Owl');
  await card.locator('[data-rv-pending] [data-walk-of$="gibberagong-track-bobbin-head"]').click();
  await expect(card.locator('[data-rv-pending]')).toHaveCount(0);
  await expect(card.locator('.rv-others > li')).toHaveCount(2);
  // A find logged on the wrong walk can go too.
  await page.locator('[data-find="broad-tailed-gecko"] > summary').click();
  await page.locator('[data-move-find$="murrua-fire-trail-ku-ring-gai"]').click();
  await expect(page.locator('[data-find="broad-tailed-gecko"]')).toHaveCount(0);
  await back();
  await open('murrua-fire-trail-ku-ring-gai');
  await expect(page.locator('[data-find="broad-tailed-gecko"]')).toHaveCount(1);
  await expect(card).toHaveCount(0);
});

test('Pending observations: a sighting that fits two walks waits until he picks', async ({ page }) => {
  const date = yesterday();
  const taxon = (await (await page.request.get('/data/species.json')).json()).species.find((s) => s.id === 'broad-tailed-gecko').inatTaxonId;
  await page.route(/api\.inaturalist\.org\/v1\/observations\?/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [
    { id: 77, observed_on: date, time_observed_at: `${date}T21:30:00+11:00`, location: '-33.7,151.1', obscured: true, quality_grade: 'research', taxon: { id: taxon, rank: 'species', name: 'x', ancestor_ids: [20978, 26036, taxon] } }] }) }));
  await page.addInitScript(([k, d]) => {
    localStorage.setItem('hf.inatUser.v1', 'a_friend');
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(['darri-track', 'step-track-bradley-reserve'].map((spotId) => ({ id: `${d}-${spotId}`, date: d, spotId, hours: 1, method: 'walk', found: [], targets: [], modelVersion: 'pending', source: 'test' }))));
  }, [KEY, date]);
  await openLog(page);
  const card = page.locator('[data-assign-card]');
  await expect(card).toContainText('Pending observations (1)');
  await expect(card.locator('[data-to-walk]')).toHaveCount(2);
  await card.locator(`[data-to-walk="${date}-darri-track"]`).click();
  await expect(card).toContainText('All done');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hf.inatWalkOf.v1')))).toEqual({ 77: `${date}-darri-track` });
  await card.locator('[data-assign-undo]').click();
  await expect(card).toContainText('Pending observations (1)');
  await card.locator('[data-to-none]').click();
  await page.reload();
  await openLog(page);
  await expect(page.locator('#tab-log h2').first()).toBeVisible();
  await expect(page.locator('[data-assign-card]')).toHaveCount(0);
});

test('Refresh my data puts every new sighting on the walk it is from, with undo, and leaves off what I take off', async ({ page }) => {
  const date = yesterday();
  const earlier = new Date(Date.parse(date) - 3 * 86400000).toISOString().slice(0, 10);
  await page.addInitScript(([k, d, e]) => {
    localStorage.setItem('hf.inatUser.v1', 'made-up-tester');
    const w = (day, spotId, found) => ({ id: `${day}-${spotId}`, date: day, spotId, hours: 2, method: 'walk', found, targets: [], modelVersion: 'pending', source: 'x' });
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify([w(d, 'darri-track', [{ speciesId: 'broad-tailed-gecko', how: 'seen', count: 1 }]), w(e, 'step-track-bradley-reserve', []), w(e, 'murrua-fire-trail-ku-ring-gai', [])]));
  }, [KEY, date, earlier]);
  const list = (await (await page.request.get('/data/species.json')).json()).species;
  const step = (JSON.parse(readFileSync('data/routes.json'))).routes.find((r) => r.id === 'step-track-bradley-reserve').options[0].path[3];
  const taxon = (id) => list.find((s) => s.id === id).inatTaxonId;
  const obs = (id, sp, day = date, at = [-33.7192, 151.1502], extra = {}) => ({ id, observed_on: day, time_observed_at: `${day}T21:${10 + id}:00+11:00`, location: at.slice(0, 2).join(), positional_accuracy: 10, obscured: false, photos: [], quality_grade: 'needs_id', taxon: { id: taxon(sp), rank: 'species', name: sp, preferred_common_name: sp, ancestor_ids: [26036, taxon(sp)] }, ...extra });
  let results = [];
  let down = false;
  const urls = [];
  await page.route(/api\.inaturalist\.org\/v1\/observations\?/, (r) => { urls.push(r.request().url()); return down ? r.fulfill({ contentType: 'text/html', body: 'busy' }) : r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results }) }); });
  await openLog(page);
  await page.locator('[data-me-pane="saved"]').click(); // it is there whatever list is open
  const card = page.locator('.me-inat');
  const go = card.locator('[data-refresh-mine]');
  await go.click();
  await expect(card).toContainText('No new frogs or reptiles');
  expect(urls.filter((u) => u.includes('d1=')).at(-1)).toContain('ttl=-1');
  results = [obs(1, 'lesueurs-velvet-gecko'), obs(2, 'lesueurs-velvet-gecko'), obs(3, 'broad-tailed-gecko'), obs(4, 'eastern-water-skink', earlier, step), obs(5, 'lace-monitor', earlier, step, { obscured: true })];
  await go.click();
  await expect(card).toContainText('Added 3 sightings to 2 walks.');
  await expect(card.locator('li')).toHaveText([/^Darri Track.*Velvet Gecko x2$/, /^STEP Track.*Water Skink$/]);
  const mine = async () => Object.fromEntries((await logs(page)).map((l) => [l.spotId, l.found.map((f) => [f.speciesId, f.count, f.inat])]));
  const before = { 'darri-track': [['broad-tailed-gecko', 1, undefined]], 'step-track-bradley-reserve': [], 'murrua-fire-trail-ku-ring-gai': [] };
  const after = { ...before, 'darri-track': [...before['darri-track'], ['lesueurs-velvet-gecko', 2, [1, 2]]], 'step-track-bradley-reserve': [['eastern-water-skink', 1, [4]]] };
  expect(await mine()).toEqual(after);
  await card.locator('[data-inat-undo]').click();
  expect(await mine()).toEqual(before);
  await go.click();
  await expect(card).toContainText('Added 3');
  // The one that fits two walks waits in the Log.
  await card.locator('[data-inat-assign]').click();
  await expect(page.locator('[data-assign-card]')).toContainText('Pending observations (1)');
  // Taken off by hand in Edit: the next update leaves it off.
  await page.locator('[data-review$="-darri-track"]').click();
  await page.locator('[data-rv-edit]').click();
  await page.locator('[data-species="lesueurs-velvet-gecko"]').click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.rv-head')).toBeVisible();
  await expect(page.locator('.rv-inat')).toHaveCount(0);
  await go.click();
  await expect(card).toContainText('No new frogs or reptiles');
  expect(await mine()).toEqual({ ...after, 'darri-track': before['darri-track'] });
  down = true;
  await go.click();
  await expect(card).toContainText('Could not reach iNaturalist');
});

test('Pending observations: Add all puts each walk\u2019s animals on it, with undo; the card and review agree', async ({ page }) => {
  const date = yesterday();
  await page.addInitScript(([k, d]) => {
    localStorage.setItem('hf.inatUser.v1', 'made-up-tester');
    const w = (spotId, from, to) => ({ id: `${d}-${spotId}`, date: d, spotId, startedAt: `${d}T${from}:00+11:00`, endedAt: `${d}T${to}:00+11:00`, hours: 0.75, method: 'walk', found: [], targets: [], modelVersion: 'pending', source: 'x', track: [[-33.7193, 151.1501, `${d}T${from}:00+11:00`], [-33.7195, 151.1503, `${d}T${to}:00+11:00`]] });
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify([w('darri-track', '21:45', '22:30'), w('step-track-bradley-reserve', '19:00', '19:40')]));
  }, [KEY, date]);
  const gecko = (await (await page.request.get('/data/species.json')).json()).species.find((s) => s.id === 'broad-tailed-gecko').inatTaxonId;
  const obs = (id, name, up, taxon = id * 10) => ({ id, observed_on: date, time_observed_at: `${date}T21:${50 + id}:00+11:00`, location: '-33.7194,151.1502', positional_accuracy: 10, obscured: false, photos: [], quality_grade: 'needs_id', taxon: { id: taxon, rank: 'species', name, preferred_common_name: name, ancestor_ids: up } });
  const results = [obs(1, 'Made-up Lacewing', [47158]), obs(2, 'Made-up Beetle', [47158]), obs(3, 'Made-up Spider', [47119]), obs(4, 'Broad-tailed Gecko', [26036, gecko], gecko)];
  await page.route(/api\.inaturalist\.org\/v1\/observations\?.*d1=/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results }) }));
  await openLog(page);
  const box = page.locator('[data-assign-card]');
  const walk = page.locator('[data-log-id$="-darri-track"]');
  await expect(box).toContainText('Pending observations (4)');
  await expect(walk).toContainText('4 pending');
  await expect(walk).not.toContainText('nothing found');
  await expect(walk).not.toContainText('GPS');
  await expect(walk.locator('[data-review]')).toHaveText('Review');
  await box.locator('[data-add-all]').click();
  await expect(box).toContainText('All done.');
  await expect(walk).toContainText('1 species, 1 seen, 3 other animals');
  await box.locator('[data-assign-undo]').click();
  await expect(box).toContainText('Pending observations (4)');
  expect((await logs(page)).map((l) => l.found)).toEqual([[], []]);
  await box.getByRole('button', { name: 'Made-up Spider is not from this walk' }).click();
  await expect(box).toContainText('Pending observations (3)');
  await walk.locator('[data-review]').click();
  const card = page.locator('[data-rv="others"]');
  await expect(card.locator('[data-rv-waiting] > li')).toHaveCount(3);
  await card.locator('[data-add-all]').click();
  await expect(card.locator('.rv-others > li')).toHaveCount(2);
  expect((await logs(page)).flatMap((l) => l.found.map((f) => f.speciesId))).toEqual(['broad-tailed-gecko']);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GPS track' }).click();
  expect((await file).suggestedFilename()).toBe(`${date}-darri-track.gpx`);
  await page.getByRole('button', { name: 'Back to the log' }).click();
  await expect(box).toHaveCount(0);
});

test('a running walk is never hidden when the list of spots cannot load', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7193, longitude: 151.1501, accuracy: 6 });
  await openLog(page);
  await pickWhere(page, 'darri-track');
  await page.getByRole('button', { name: 'Start walk' }).click();
  const title = await page.locator('.wk-title b').textContent();
  await expect(page.locator('#wk-gps')).toContainText('good to 6 m');
  // An empty list rather than a failed request: Chromium writes those in the console, which fails every test here.
  await page.route(/data\/spots\.json/, (r) => r.fulfill({ contentType: 'application/json', body: '{"schemaVersion":1,"spots":[]}' }));
  await page.reload();
  await ready(page);
  await expect(page.locator('.wk-panel')).toBeVisible();
  await expect(page.locator('.wk-title b')).toHaveText(title);
  await page.locator('[data-wk-finish]').click();
  await page.locator('[data-wk-finish]').click();
  await expect.poll(async () => (await logs(page)).length).toBe(1);
});

test('a day walk shows nothing about the night, no match of 0 from gusts, and its finds first', async ({ page }) => {
  // Every hour over the gust limit.
  await page.route(/api\.open-meteo\.com/, (r) => { const b = JSON.parse(fakeForecastBody(r.request().url())); for (const w of [b].flat()) w.hourly.wind_gusts_10m = w.hourly.wind_gusts_10m.map(() => 55); return r.fulfill({ contentType: 'application/json', body: JSON.stringify(b) }); });
  const date = yesterday();
  await page.addInitScript(([k, d]) => {
    if (localStorage.getItem(k)) return;
    const at = (t) => new Date(`${d}T${t}:00+11:00`).toISOString();
    localStorage.setItem(k, JSON.stringify([{ id: `${d}-darri-track`, date: d, spotId: 'darri-track', hours: 3, method: 'walk', startedAt: at('12:59'), endedAt: at('16:09'), lessons: 'kept from before', targets: [],
      found: [{ speciesId: 'eastern-water-skink', how: 'seen', count: 2, at: at('13:20'), pts: [[-33.7193, 151.1501, at('13:20'), 'gps'], [-33.7203, 151.1502, at('14:20'), 'gps']] }] }]));
  }, [KEY, date]);
  await openLog(page);
  await page.locator('[data-review$="-darri-track"]').first().click();
  const fit = page.locator('[data-rv="fit"]');
  await expect(fit.locator('details.wf-row').first()).toContainText('Eastern Water Skink');
  await expect(fit.locator('[data-wm-species]').first()).toContainText('Eastern Water Skink');
  expect(await fit.locator('details.wf-row .wf-fit').allTextContents()).not.toContain('0%');
  await expect(page.locator('[data-rv="score"] .rv-g')).toHaveCount(1);
  const review = page.locator('#tab-log');
  await expect(review.locator('[data-rv="weather"]')).toBeVisible();
  expect(await review.locator('.rv-card').allTextContents().then((t) => t.join(' '))).not.toMatch(/\bnight|moon|frog|after dark|safety limit|for next time/i);
  await expect(page.locator('[data-rv="found"] .rv-finds')).not.toContainText('x2'); // two pins, one animal at each
  await expect(page.locator('[data-rv="notes"]')).toContainText('kept from before');

  await expect(page.locator('[data-rv="weather"] > summary')).toContainText(/\d+°.*humidity, wind .*gusts 55 km\/h/);

  // Editing: what was found leads, day animals before night ones, and only a frog can be heard.
  await page.locator('[data-rv-edit]').click();
  await expect(page.locator('.lg-sp').first()).toContainText('Eastern Water Skink');
  await expect(page.locator('[data-species="broad-tailed-gecko"]')).toContainText('tap if seen');
  await expect(page.locator('[data-species="red-crowned-toadlet"]')).toContainText('tap: heard, seen');
  await page.locator('[data-species="broad-tailed-gecko"]').click();
  await expect(page.locator('[data-species="broad-tailed-gecko"]')).toContainText('seen');
  await expect(page.locator('.lg-sp').first()).toContainText('Eastern Water Skink'); // nothing moves while tapping
});

test('the eraser: the drive home comes off a recorded walk, parts are rubbed out or cut, and the start is drawn in', async ({ page }) => {
  test.slow();
  const date = yesterday();
  await page.addInitScript(([k, d]) => {
    if (localStorage.getItem(k)) return;
    const from = Date.parse(`${d}T10:00:00Z`); // 9pm in summer
    const track = [];
    let [lat, s] = [-33.7193, 0];
    for (let i = 0; i < 40; i++) { lat += 0.0001; s += 30; track.push([lat, 151.1501, new Date(from + s * 1000).toISOString()]); }
    for (let i = 0; i < 60; i++) { lat += 0.002; s += 15; track.push([lat, 151.1501, new Date(from + s * 1000).toISOString()]); }
    localStorage.setItem(k, JSON.stringify([{ id: `${d}-darri-track`, date: d, spotId: 'darri-track', hours: 0.5, method: 'walk', startedAt: new Date(from).toISOString(), endedAt: track.at(-1)[2], track, found: [{ speciesId: 'broad-tailed-gecko', how: 'seen', at: track[20][2] }], targets: [], modelVersion: 'pending', source: 'x' }]));
  }, [KEY, date]);
  await openLog(page);
  const clock = (min) => new Intl.DateTimeFormat('en-US', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' }).format(Date.parse(`${date}T10:00:00Z`) + min * 60000).replace(/\s/g, '').toLowerCase();
  const open = async () => { await page.locator('[data-rv-draw]').click(); await page.locator('[data-tool="erase"]').click(); };
  await page.locator('[data-review$="-darri-track"]').first().click();
  await open();
  const note = page.locator('.wk-panel');
  const walked = page.locator('#map path.hf-walk:not(.drawn)');
  const drove = page.locator('#map path.hf-drive:not(.drawn)');
  await expect(drove).toHaveCount(1);
  // Everything, then back again.
  await page.locator('[data-wk-all]').click();
  await expect(drove).toHaveCount(0);
  await expect(note).toContainText('No route yet');
  await page.locator('[data-wk-undo]').click();
  await expect(drove).toHaveCount(1);
  await expect(note).not.toContainText('brought back');
  // The drive, in one tap. The finish time goes with it.
  await page.locator('[data-wk-undrive]').click();
  await expect(drove).toHaveCount(0);
  await expect(walked).toHaveCount(1);
  await expect(page.locator('.wk-times')).toContainText(`Also change the finish to ${clock(20)}`);
  await expect(page.locator('[data-wk-times]')).toBeChecked();
  await expect(note).toContainText('brought back');

  // Up close: a finger rubs out the middle. Two fingers move the map and take nothing.
  await page.evaluate(() => { window.__hfMap.map.setView([-33.7173, 151.1501], 17, { animate: false }); });
  const xy = (lat, lng = 151.1501) => page.evaluate(([a, b]) => { const r = document.querySelector('#map').getBoundingClientRect(); const p = window.__hfMap.map.latLngToContainerPoint([a, b]); return { x: p.x + r.x, y: p.y + r.y }; }, [lat, lng]);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: touchPoints.map((p, id) => ({ ...p, id })) });
  const mid = await xy(-33.7173);
  await touch('touchStart', { x: mid.x - 60, y: mid.y });
  await touch('touchMove', { x: mid.x, y: mid.y });
  await expect(walked).toHaveCount(2);
  await touch('touchStart', { x: mid.x, y: mid.y }, { x: mid.x + 80, y: mid.y + 80 });
  await expect(walked).toHaveCount(1);
  await touch('touchEnd');
  await touch('touchStart', { x: mid.x - 60, y: mid.y });
  for (let k = 1; k <= 6; k++) await touch('touchMove', { x: mid.x - 60 + k * 20, y: mid.y });
  await touch('touchEnd');
  await expect(walked).toHaveCount(2);
  await expect(page.locator('#map path.hf-gap')).toHaveCount(0);
  await page.locator('[data-wk-undo]').click();
  await expect(walked).toHaveCount(1);

  // A tap on the line cuts it there.
  const cut = await xy(-33.7183);
  await page.touchscreen.tap(cut.x + 8, cut.y);
  await expect(page.locator('#map path.hf-cut')).toHaveCount(1);
  await expect(page.locator('[data-wk-cut="before"]')).toHaveText(`Remove before ${clock(5)}`);
  await page.locator('[data-wk-cut="before"]').click();
  await expect(page.locator('.wk-times')).toContainText(`the start to ${clock(5)} and the finish to ${clock(20)}`);
  // Draw that part again by hand, and rub a bit of the drawing out too.
  await page.locator('[data-wk-snap]').click();
  await page.locator('[data-tool="walk"]').click();
  await page.evaluate(() => { window.__hfMap.map.setView([-33.7186, 151.1501], 17, { animate: false }); });
  const [a, b] = [await xy(-33.7184, 151.1492), await xy(-33.7178)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  const drawn = page.locator('#map path.hf-walk.drawn');
  await expect(drawn).toHaveCount(1);
  await page.locator('[data-tool="erase"]').click();
  await page.mouse.move((a.x + b.x) / 2 - 40, (a.y + b.y) / 2 - 40);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2 + 40, (a.y + b.y) / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await expect(drawn).toHaveCount(2);
  await page.locator('[data-wk-undo]').click();
  await expect(drawn).toHaveCount(1);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('[data-wk-save]').click();

  await expect(page.locator('.rv-head')).toContainText(`${clock(5)} to ${clock(20)}`);
  await expect(page.locator('.rv-head')).not.toContainText('driven');
  await expect(page.locator('[data-rv="map"]')).not.toContainText('GPS dropped out');
  const [log] = await logs(page);
  expect(log.track.length).toBeLessThan(40);
  expect(log.hours).toBe(0.25);
  expect(log.drawn).toHaveLength(1);
  expect(log.found[0].pts).toEqual([[expect.any(Number), 151.1501, expect.any(String), 'gps']]);
  // The lot: no GPS left, the times stay and the find keeps its place.
  await open();
  await page.locator('[data-wk-all]').click();
  await page.locator('[data-wk-save]').click();
  await expect(page.locator('[data-rv="map"]')).toContainText('Where did you go?');
  const [bare] = await logs(page);
  expect([bare.track, bare.drawn, bare.endedAt]).toEqual([undefined, undefined, log.endedAt]);
  expect(bare.found[0].pts).toEqual(log.found[0].pts);
});

test('a walk lists what was found at the top, and one comes off and back with a tap', async ({ page }) => {
  test.slow(); // opens the app twice
  await page.addInitScript(([k, d]) => {
    if (localStorage.getItem(k)) return;
    const t = `${d}T10:30:00Z`;
    localStorage.setItem(k, JSON.stringify([{ id: `${d}-darri-track`, date: d, spotId: 'darri-track', hours: 2, method: 'walk', found: [{ speciesId: 'broad-tailed-gecko', how: 'seen', count: 2, at: t, inat: [901, 902], pts: [[-33.7192, 151.1502, t, 'gps']] }, { speciesId: 'red-crowned-toadlet', how: 'heard' }], targets: [], modelVersion: 'pending', source: 'x' }]));
  }, [KEY, yesterday()]);
  await openLog(page);
  const open = () => page.locator('[data-review$="-darri-track"]').first().click();
  await open();
  const card = page.locator('[data-rv="found"]');
  await expect(card.locator('> .label')).toHaveText('What you found (2)');
  await expect(card.locator('[data-found="broad-tailed-gecko"]')).toContainText(/Broad-tailed Gecko.*Seen x2, \d+:30pm/);
  await expect(card.locator('[data-found="broad-tailed-gecko"] i')).toHaveText('Phyllurus platurus');
  // On the first screen, without scrolling.
  expect((await card.locator('[data-found="red-crowned-toadlet"]').boundingBox()).y).toBeLessThan(page.viewportSize().height);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  const before = (await logs(page))[0].found;
  for (const id of ['broad-tailed-gecko', 'red-crowned-toadlet']) await card.locator(`[data-find="${id}"] > summary`).click();
  await card.getByRole('button', { name: 'Remove Broad-tailed Gecko' }).click();
  await expect(card.locator('[data-found]')).toHaveCount(1);
  await expect(card).toContainText('Broad-tailed Gecko removed.');
  const picks = () => page.evaluate(() => JSON.parse(localStorage.getItem('hf.inatWalkPicks.v1')));
  expect(await picks()).toEqual({ 901: 'remove', 902: 'remove' });
  await card.locator('[data-found-undo]').click();
  await expect(card.locator('[data-found]')).toHaveCount(2);
  await expect(card).not.toContainText('removed.');
  expect((await logs(page))[0].found).toEqual(before);
  expect(await picks()).toEqual({});
  // Off for good: still gone after the app is opened again.
  await card.getByRole('button', { name: 'Remove Red-crowned Toadlet' }).click();
  await openLog(page);
  await open();
  await expect(card.locator('[data-found]')).toHaveCount(1);
  await card.locator('[data-find="broad-tailed-gecko"] > summary').click();
  await card.getByRole('button', { name: 'Remove Broad-tailed Gecko' }).click();
  await expect(card).toContainText('No frogs or reptiles on this walk.');
});
