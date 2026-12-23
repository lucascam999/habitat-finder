// Live walk map, start and finish times, route drawer, night review, patterns.
// All positions here are made up.
import { test, expect } from '@playwright/test';
import { fakeForecastBody } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const KEY = 'hf.walkLogs.v1';
const asked = [];

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  asked.length = 0;
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.route(/tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.inaturalist\.org/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }));
  // One made-up creek running north to south through the box, and no roads.
  await page.route(/portal\.spatial\.nsw\.gov\.au/, (r) => {
    asked.push(r.request().url());
    const features = r.request().url().includes('NSW_Water_Theme/MapServer/5') ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[151.151, -33.74], [151.151, -33.69]] } }] : [];
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features }) });
  });
  testInfo.errors_ = errors;
});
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
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7193, longitude: 151.1501, accuracy: 6 });
  await openLog(page);
  await page.locator('#tab-log select').selectOption('darri-track');
  await page.getByRole('button', { name: 'Start walk' }).click();
  const panel = page.locator('.wk-panel');
  await expect(panel).toBeVisible();
  await expect(page.locator('.dock')).toBeHidden();
  await expect(page.locator('#map .hf-me')).toHaveCount(1);
  await expect(page.locator('#map .hf-route.on')).toHaveCount(1);
  expect(await page.locator('#map .hf-pin.stop').count()).toBeGreaterThan(3);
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
  await page.locator('[data-wk-finish]').click();
  await expect(page.locator('[data-rv="score"] .rv-g')).not.toHaveCount(0);
  await expect(page.locator('[data-rv="score"]')).toContainText('when you set out');
  await expect(page.locator('[data-rv="where"]')).toContainText('Nearest mapped creek');
  await expect(page.locator('.dock')).toBeVisible();
  const [log] = await logs(page);
  expect(log.found[0].pts[0]).toEqual([-33.71918, 151.1502, expect.any(String), 'gps']);
  expect(log.before).toMatchObject({ kind: 'start', ten: expect.any(Number) });
  // The creek lookup asked for a rounded box, never the find itself.
  expect(asked.length).toBeGreaterThan(0);
  for (const u of asked) expect(new URL(u).searchParams.get('geometry').split(',').every((x) => /^-?\d+(\.\d{1,2})?$/.test(x))).toBe(true);
});

test('an old walk keeps its details and gains times, a drawn route, pins and a review', async ({ page }) => {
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

  // Draw with the walking brush, then the driving one.
  await page.locator('[data-rv-draw]').click();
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

  await expect(page.locator('[data-rv="where"] .rv-finds li')).toHaveCount(3);
  await expect(page.locator('[data-rv="where"]')).toContainText('placed by hand');
  await expect(page.locator('[data-rv="map"] path.hf-walk.drawn')).toHaveCount(1);
  const [log] = await logs(page);
  expect(log).toMatchObject({ notes: 'old note', hours: 2.5, drawn: [{ mode: 'walk' }, { mode: 'drive' }] });
  expect(log.found.find((f) => f.speciesId === 'broad-tailed-gecko')).toMatchObject({ how: 'seen', count: 1, pts: [expect.anything(), expect.anything()] });

  // The calibration export never carries a position or a drawn line.
  await page.getByRole('button', { name: 'Back to the log' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export for calibration' }).click()]);
  const text = Buffer.concat(await (await dl.createReadStream()).toArray()).toString();
  expect(JSON.parse(text).logs[0]).toMatchObject({ startTime: '21:10', endTime: '23:40' });
  expect(text).not.toMatch(/drawn|"pts"|"track"|-33\.|151\./);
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
  await page.locator('#tab-log select').first().selectOption('darri-track');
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
});
