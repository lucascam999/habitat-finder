import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { fakeForecastBody } from './fake-forecast.js';
import { madeUpMap } from './made-up-map.js';

// Offline mode: the service worker is on here (it is blocked in other specs).
test.use({ serviceWorkers: 'allow' });

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

let mapDir;
test.beforeAll(() => { mapDir = mkdtempSync(join(tmpdir(), 'hf-near-map-')); madeUpMap(mapDir); });
test.afterAll(() => rmSync(mapDir, { recursive: true, force: true }));
/** Our own background map, made up. `hold(route)` true leaves a piece hanging. */
async function ownMap(context, hold = () => false) {
  await context.route(/\/data\/map\/index\.json/, (r) => r.fulfill({ contentType: 'application/json', body: readFileSync(join(mapDir, 'index.json')) }));
  await context.route(/\/packs\/\w{20}\.bin/, (r) => (hold() ? undefined : r.fulfill({ body: readFileSync(join(mapDir, r.request().url().split('/packs/')[1])) })));
}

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

  await ownMap(context);
  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  // Off and grey until tapped (Lucas, 21 Dec).
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'off');
  await page.evaluate(() => navigator.serviceWorker.ready);

  await page.evaluate(() => window.__hfOffline.saveNow());
  const meta = await page.evaluate(() => JSON.parse(localStorage.getItem('hf-offline')));
  expect(meta.spotIds.length).toBeGreaterThan(0);
  expect(meta.map).toBeGreaterThan(0);
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'ready');

  offline = true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator(`#tab-tonight [data-score-id="${meta.spotIds[0]}"], #tab-tonight [data-spot-id="${meta.spotIds[0]}"]`).first()).toBeAttached();
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'offline');
  // The background map around a saved spot is drawn from the phone.
  await page.getByRole('tab', { name: 'Map' }).click();
  await page.evaluate(async (id) => {
    const { spots } = await (await fetch('tests/fixtures/good/spots.json')).json();
    const { location } = spots.find((s) => s.id === id);
    window.__hfMap.map.setView([location.lat, location.lng], 16, { animate: false });
  }, meta.spotIds[0]);
  await expect(page.locator('#map')).toHaveAttribute('data-own-map', '12');
  await page.locator('#offline-btn').click();
  await expect(page.locator('#offline-page')).toContainText('Downloading a state needs signal');
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

/** A live site with nothing to download, for tests of the map near the start point alone. */
const noStates = (context) => context.route(/\/packs\/index\.json/, (r) => r.fulfill({ contentType: 'application/json', body: '{"format":1,"v":"","app":[],"packs":{}}' }));
const nearSwitch = (page) => page.locator('#offline-page [data-switch="near"]');

test('offline page: nothing saved by default, the map near me switch saves, and turns off again', async ({ page, context }) => {
  await noStates(context);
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
  await expect(nearSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await nearSwitch(page).click();
  await expect(btn).toHaveAttribute('data-state', 'ready', { timeout: 20000 });
  await expect(nearSwitch(page)).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('hf-offline-mode'))).toBe('always');
  await page.locator('#offline-page [data-mode="wifi"]').click();
  expect(await page.evaluate(() => localStorage.getItem('hf-offline-mode'))).toBe('wifi');
  await nearSwitch(page).click();
  await expect(btn).toHaveAttribute('data-state', 'off');
  expect(await page.evaluate(() => localStorage.getItem('hf-offline'))).toBeNull();
  await page.keyboard.press('Escape');
  await expect(page.locator('#offline-page')).toHaveCount(0);
});

test('offline cloud: a tap while it spins cancels, and a cancelled download never counts as saved', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  let stall = false; // true: the background map hangs, so the download is caught half way
  let asked = 0;
  await noStates(context);
  const png = { contentType: 'image/png', body: BLANK_PNG, headers: { 'access-control-allow-origin': '*' } };
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) => route.fulfill(png));
  await ownMap(context, () => { asked++; return stall; });
  await context.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}', headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
  const btn = page.locator('#offline-btn');
  const copies = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('hf-offline')));
  const meta = () => page.evaluate(() => localStorage.getItem('hf-offline'));

  // First download, cancelled: back to off with nothing left on the phone.
  const close = () => page.locator('#offline-page .help-x').click();
  // The map on screen gets its own pieces first: left hanging, it asks again by itself and that looks like the download.
  await expect(page.locator('#map')).toHaveAttribute('data-own-map-whole', 'true');
  await page.waitForTimeout(500);
  stall = true;
  const before = asked;
  await btn.click();
  await nearSwitch(page).click();
  await close();
  await expect(btn).toHaveAttribute('data-state', 'saving');
  await expect.poll(() => asked).toBeGreaterThan(before);
  await btn.click();
  await expect(btn).toHaveAttribute('data-state', 'off', { timeout: 1000 });
  await expect.poll(copies).toEqual([]);
  expect(await meta()).toBeNull();
  const stopped = asked;
  await page.waitForTimeout(500);
  expect(asked).toBe(stopped);

  // Tapped again: a full download works straight after a cancel.
  stall = false;
  await btn.click();
  await nearSwitch(page).click();
  await close();
  await expect(btn).toHaveAttribute('data-state', 'ready', { timeout: 20000 });
  const good = await copies();
  expect(good).toHaveLength(1);
  const saved = await meta();

  // An update, cancelled: the earlier copy stays, and still opens with no signal.
  // Its app files hang here, because a saved piece of the map is not fetched twice.
  let held = 0;
  const hold = () => { held++; };
  await context.route(/\/src\//, hold);
  await btn.click();
  await page.locator('[data-save-now]').click();
  await close();
  await expect(btn).toHaveAttribute('data-state', 'saving');
  await expect.poll(() => held).toBeGreaterThan(0);
  await btn.click();
  await expect(btn).toHaveAttribute('data-state', 'ready', { timeout: 1000 });
  await expect.poll(copies).toEqual(good);
  expect(await meta()).toBe(saved);
  await context.unroute(/\/src\//, hold);
  expect(errors).toEqual([]);

  // A save cut off when the app closed leaves an unmarked copy: never used.
  await page.evaluate(async () => {
    const c = await caches.open(`hf-offline-v1-${Date.now() + 1000}`);
    await c.put(new URL('./', location.href).href, new Response('half finished'));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(btn).toHaveAttribute('data-state', 'offline');
  await context.setOffline(false);
});

test('offline: the lines of every saved spot are there, opened before or not, and for a walk being recorded', async ({ page, context }) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const cors = { 'access-control-allow-origin': '*' };
  // No account database here, so a walk can start without logging in.
  await context.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG, headers: cors }));
  await context.route(/api\.inaturalist\.org|firestore\.googleapis\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}', headers: cors }));
  await context.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()), headers: cors }));
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Before the save, which fetches every line itself.
  const opened = new Set(await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name.match(/records\/routes\/([^/.]+)/)?.[1]).filter(Boolean)));
  await expect.poll(() => page.evaluate(async () => { await window.__hfOffline.saveNow(); return JSON.parse(localStorage.getItem('hf-offline'))?.spotIds.length ?? 0; }), { timeout: 60000 }).toBeGreaterThan(0);

  // One of the spots near the start point, never opened.
  const { spotIds } = await page.evaluate(() => JSON.parse(localStorage.getItem('hf-offline')));
  const { id: far, options: { length: count } } = JSON.parse(readFileSync('data/routes.json')).routes.find((x) => spotIds.includes(x.id) && !opened.has(x.id) && x.options[0]?.mode === 'walk');
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate((id) => { location.hash = `#spot=${id}`; }, far);
  await expect(page.locator('#map .hf-route')).toHaveCount(count);
  await expect(page.locator('#tab-spot .profile polyline')).toHaveCount(1);
  await expect(page.locator('#tab-spot [data-lines-failed]')).toHaveCount(0);

  // Start a walk there, and lose the app in the middle of it.
  await page.locator('#tab-spot [data-log-here]').click();
  await page.getByRole('button', { name: 'Start walk' }).click();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await expect(page.locator('#map .hf-route')).toHaveCount(count);
  await page.reload();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await expect(page.locator('#map .hf-route')).toHaveCount(count);
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

test('offline: with a signal too weak to answer, the saved app opens after one wait, not one for each file', async ({ page, context }) => {
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG, headers: { 'access-control-allow-origin': '*' } }));
  await context.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}', headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
  await page.evaluate(() => window.__hfOffline.saveNow());
  await context.route(/127\.0\.0\.1:4173/, () => {}); // every request hangs
  const from = Date.now();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(Date.now() - from).toBeLessThan(13000);
});

test('a slow photo with no copy on the phone still arrives', async ({ page, context }) => {
  await context.route(/data\/explore\/slow\.png/, async (r) => { await new Promise((done) => setTimeout(done, 8500)); await r.fulfill({ contentType: 'image/png', body: BLANK_PNG }); });
  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  expect(await page.evaluate(() => new Promise((done) => {
    const img = new Image();
    img.onload = () => done('there');
    img.onerror = () => done('broken');
    img.src = 'data/explore/slow.png';
  }))).toBe('there');
});
