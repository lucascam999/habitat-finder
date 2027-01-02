import { cpSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import { fakeForecastBody } from './fake-forecast.js';
import { build } from '../../scripts/packs/build.mjs';
import { madeUpMap } from './made-up-map.js';
import { areasNear } from '../../src/packs.js';

// A downloaded state, with the app's real data and a real service worker.
test.use({ serviceWorkers: 'allow' });
test.describe.configure({ mode: 'serial' });

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let top;
let dir;
let mapList;
let list;
test.beforeAll(async () => {
  test.setTimeout(90000);
  top = mkdtempSync(join(tmpdir(), 'hf-packs-'));
  [dir, mapList] = [join(top, 'packs'), madeUpMap(join(top, 'map'))];
  // The repo's own files with the made-up background map in place of its empty list.
  const site = join(top, 'site');
  mkdirSync(join(site, 'data'), { recursive: true });
  for (const f of ['index.html', 'manifest.webmanifest', 'icons', 'src', 'schemas', 'vendor', 'records', ...readdirSync('data').filter((x) => x !== 'map' && x !== 'areas').map((x) => `data/${x}`)]) symlinkSync(resolve(f), join(site, f));
  cpSync('data/areas', join(site, 'data/areas'), { recursive: true }); // the build adds to these, so never the repo's own
  // The test server sends files with no version, so the pack has none either.
  list = await build({ site, version: '', out: dir, map: join(top, 'map') });
});
test.afterAll(() => rmSync(top, { recursive: true, force: true }));

async function setUp(context, page, world = {}) {
  const errors = [];
  const cors = { 'access-control-allow-origin': '*' };
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error' && !(world.offline && /Failed to load resource/.test(msg.text()))) errors.push(msg.text()); });
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG, headers: cors }));
  await context.route(/api\.inaturalist\.org|firestore\.googleapis\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}', headers: cors }));
  await context.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()), headers: cors }));
  await context.route(/\/data\/map\/index\.json/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(mapList) }));
  await context.route(/\/packs\//, async (r) => {
    const name = r.request().url().split('/packs/')[1].split('?')[0];
    if (world.offline) return r.abort();
    if (name !== 'index.json') await world.hold;
    if (name !== 'index.json' && world.refuse > 0 && !r.request().headers().range) { world.refuse--; return r.fulfill({ status: 429 }); }
    if (name === 'index.json') return r.fulfill({ contentType: 'application/json', body: JSON.stringify(world.list || list) });
    return existsSync(join(dir, name)) ? r.fulfill({ body: readFileSync(join(dir, name)) }) : r.fulfill({ status: 404 });
  });
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => navigator.serviceWorker.ready);
  return errors;
}
const walks = JSON.parse(readFileSync('data/routes-light.json')).routes.filter((r) => r.options[0]?.mode === 'walk').map((r) => r.id);
/** The areas a phone keeps: those the search needs, then the nearest others, as many as fit (they stopped all fitting on 1 Jan 2027). */
const kept = async (page) => areasNear(list.areas, await page.evaluate(() => window.__hfOffline.near()));
const near = async (page) => (await kept(page)).flatMap((a) => a.parts);
const parts = (page) => page.evaluate(async () => (await caches.has('hf-pack-v1') ? (await (await caches.open('hf-pack-v1')).keys()).length : 0));

test('offline map: download NSW, open with no signal, then remove it', async ({ page, context }) => {
  test.setTimeout(120000);
  const world = {};
  const errors = await setUp(context, page, world);
  const btn = page.locator('#offline-btn');
  await btn.click();
  const sheet = page.locator('#offline-page');
  await sheet.locator('[data-state-tap="NT"]').click();
  await expect(sheet.locator('[data-pack="NT"]')).toContainText('Not available yet');
  await sheet.locator('[data-state-tap="QLD"]').click();
  await expect(sheet.locator('[data-pack="QLD"]')).toContainText(/Queensland.*MB/s);
  await sheet.locator('[data-state-tap="NSW"]').click();
  // The ACT comes with NSW, so it is not on the map by itself.
  await expect(sheet.locator('[data-pack="NSW"]')).toContainText('NSW and ACT');
  await expect(sheet.locator('[data-state-tap="ACT"]')).toHaveCount(0);
  // The bigger layers are only for those who want them: off to start with, each with its size.
  for (const extra of ['shade', 'lines']) await expect(sheet.locator(`[data-pack="NSW"] [data-switch="${extra}"]`)).toHaveAttribute('aria-checked', 'false');
  await sheet.locator('[data-pack="NSW"] [data-switch="lines"]').click();
  await sheet.locator('[data-pack-get="NSW"]').click();
  await expect(sheet.locator('[data-state-tap="NSW"]')).toHaveAttribute('data-kind', 'saved', { timeout: 60000 });
  await expect(sheet.locator('[data-pack="NSW"]')).toContainText('On your phone and up to date');
  await expect(btn).toHaveAttribute('data-state', 'ready');
  expect(await parts(page)).toBe(new Set([...list.app, ...await near(page), ...list.packs.NSW.parts, ...list.packs.NSW.lines].map((p) => p.hash)).size + 1);

  // Every file comes from the phone, and only the list and the first page are asked for.
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const fromPhone = await page.evaluate(async () => Promise.all(['data/spot-index.json', 'data/spot-search.json', 'data/areas/sydney.json', 'data/species-profiles.json', 'src/map.js', 'records/routes/' + (await (await fetch('data/areas/sydney.json')).json()).spots[0].id + '.json'].map(async (f) => (await fetch(f)).headers.get('x-from-pack'))));
  expect(fromPhone).toEqual(Array(6).fill('1'));

  world.offline = true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(btn).toHaveAttribute('data-state', 'offline');
  // Any NSW spot, never opened before, with its line and its climb.
  const id = walks[0];
  await page.evaluate((x) => { location.hash = `#spot=${x}`; }, id);
  await expect(page.locator('#map .hf-route').first()).toBeVisible();
  await expect(page.locator('#tab-spot .profile polyline')).toHaveCount(1);
  // The background map comes from the phone, and a layer left out of the download says so.
  await page.evaluate(() => { window.location.hash = ''; window.__hfMap.map.setView([-33.72, 151.15], 14, { animate: false }); });
  await page.getByRole('tab', { name: 'Map' }).click();
  await page.locator('#basemap-btn').click();
  await page.locator('[data-layer="lines"]').click();
  await expect(page.locator('#map')).toHaveAttribute('data-own-map-parts', 'lines');
  await page.locator('[data-layer="shade"]').click();
  await expect(page.locator('#map-note')).toContainText('needs signal');
  world.offline = false;
  await context.setOffline(false);

  await page.evaluate(() => history.replaceState(null, '', location.pathname)); // the button is not on a spot's page
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await btn.click();
  await sheet.locator('[data-pack-remove]').click();
  await sheet.locator('[data-pack-remove]').click();
  await expect(sheet.locator('[data-pack-get="NSW"]')).toBeVisible();
  // The app itself stays, so it still opens with no signal.
  expect(await parts(page)).toBe(list.app.length + (await near(page)).length + 1);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(errors).toEqual([]);
});

test('offline map: a cancelled download leaves nothing behind, and an update fetches only what changed', async ({ page, context }) => {
  test.setTimeout(120000);
  let free;
  const world = { hold: new Promise((r) => { free = r; }) };
  const errors = await setUp(context, page, world);
  const btn = page.locator('#offline-btn');
  const sheet = page.locator('#offline-page');
  await btn.click();
  await sheet.locator('[data-pack-get="NSW"]').click();
  await expect(btn).toHaveAttribute('data-state', 'saving');
  await sheet.locator('[data-pack-cancel]').click();
  await expect(sheet.locator('[data-pack-get="NSW"]')).toBeVisible();
  await expect(btn).toHaveAttribute('data-state', 'off');
  expect(await parts(page)).toBe(0);

  free();
  await sheet.locator('[data-pack-get="NSW"]').click();
  await expect(sheet.locator('[data-pack="NSW"]')).toContainText('On your phone and up to date', { timeout: 60000 });

  // The live site drops a part: the phone follows without being asked.
  const gone = list.packs.NSW.parts[0].hash;
  world.list = { ...list, v: 'next', packs: { NSW: { ...list.packs.NSW, parts: list.packs.NSW.parts.slice(1) } } };
  await page.evaluate(() => window.__hfOffline.checkPack());
  expect(await page.evaluate(async (h) => Boolean(await (await caches.open('hf-pack-v1')).match(`https://pack.invalid/part/${h}`)), gone)).toBe(false);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hf-pack')).v)).toBe('next');
  expect(errors).toEqual([]);
});

test('offline map: when the website says to slow down, the download waits and finishes by itself', async ({ page, context }) => {
  test.setTimeout(90000);
  const world = {};
  await setUp(context, page, world);
  const sheet = page.locator('#offline-page');
  await page.locator('#offline-btn').click();
  world.refuse = 3;
  await sheet.locator('[data-pack-get="NSW"]').click();
  await expect(sheet.locator('[data-pack="NSW"]')).toContainText('It carries on by itself');
  await expect(sheet.locator('[data-pack="NSW"]')).toContainText('On your phone and up to date', { timeout: 60000 });
  await expect(sheet).not.toContainText('429');
});

test('nothing downloaded: the app still opens with no signal, on any spot page', async ({ page, context }) => {
  test.setTimeout(90000);
  const world = {};
  const errors = await setUp(context, page, world);
  // A phone does this by itself a few seconds after opening.
  await page.evaluate(() => window.__hfOffline.checkPack());
  expect(await parts(page)).toBe(list.app.length + (await near(page)).length + 1);
  await expect(page.locator('#offline-btn')).toHaveAttribute('data-state', 'off');
  world.offline = true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  // The furthest walk kept: a small area can hold drives alone.
  const id = (await kept(page)).flatMap((a) => JSON.parse(readFileSync(`data/areas/${a.id}.json`)).spots).map((x) => x.id).filter((x) => walks.includes(x)).at(-1);
  await page.evaluate((x) => { location.hash = `#spot=${x}`; }, id);
  await expect(page.locator('#map .hf-route').first()).toBeVisible();
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

test('offline map: an update the website keeps refusing says when it tries next, and carries on when the app is opened again', async ({ page, context }) => {
  test.setTimeout(120000);
  const world = {};
  await setUp(context, page, world);
  await page.clock.install();
  const card = page.locator('#offline-page [data-pack="NSW"]');
  await page.locator('#offline-btn').click();
  world.refuse = Infinity;
  await card.locator('[data-pack-get="NSW"]').click();
  await expect(async () => { await page.clock.fastForward(61000); await expect(card).toContainText(/tries again by itself at \d+:\d\d/, { timeout: 500 }); }).toPass({ timeout: 40000 });
  await expect(card).toContainText('asked your connection to slow down');
  await page.screenshot({ path: 'test-results/waiting.png' });
  world.refuse = 0;
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.locator('#offline-btn').click();
  await expect(card).toContainText('On your phone and up to date', { timeout: 60000 });
});

test('offline map: with NSW on the phone and an update waiting, a website that refuses everything changes nothing on the screen', async ({ page, context }) => {
  test.setTimeout(120000);
  const world = {};
  await setUp(context, page, world);
  const explore = async () => {
    await page.getByRole('tab', { name: 'Explore' }).click();
    const img = page.locator('.ex-pic img').first();
    await expect.poll(() => img.evaluate((x) => x.complete && x.naturalWidth)).toBeGreaterThan(0);
    return img.getAttribute('src');
  };
  await page.locator('#offline-btn').click();
  await page.locator('#offline-page [data-pack-get="NSW"]').click();
  await expect(page.locator('#offline-page [data-pack="NSW"]')).toContainText('On your phone and up to date', { timeout: 60000 });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const first = await explore();
  // A new version is out, every piece of NSW is new, and the website turns this phone away (Lucas, 29 Dec 2026).
  const other = (p) => ({ ...p, hash: p.hash.split('').reverse().join('') });
  world.list = { ...list, v: 'next', app: list.app.map((p) => (p.id === 'app' ? other(p) : p)), packs: { ...list.packs, NSW: { ...list.packs.NSW, parts: list.packs.NSW.parts.map(other) } } };
  let asked = 0;
  await context.route((url) => /^(localhost|127\.0\.0\.1)$/.test(url.hostname) && !url.pathname.endsWith('packs/index.json'), (r) => { asked++; return r.fulfill({ status: 429, body: '' }); });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(await explore()).toBe(first);
  await page.getByRole('tab', { name: 'Map' }).click();
  for (const zoom of [11, 13, 14]) {
    await page.evaluate((z) => { window.__hfMap.map.setView([-33.68, 151.15], z, { animate: false }); }, zoom);
    await expect(page.locator('#map')).toHaveAttribute('data-own-map-whole', 'true');
    if (zoom >= 13) await expect.poll(() => page.evaluate(() => { let n = 0; window.__hfMap.map.eachLayer((l) => { if (l.feature?.properties.z) n++; }); return n; }), { message: `habitat at zoom ${zoom}` }).toBeGreaterThan(5);
  }
  expect(asked).toBeLessThan(25);
});
