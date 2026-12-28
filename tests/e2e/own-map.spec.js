import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { routeFakeForecast } from './fake-forecast.js';
import { madeUpMap } from './made-up-map.js';

// Our own background map, with made-up tiles: the repo holds an empty list.
let dir;
test.beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'hf-own-map-')); madeUpMap(dir); });
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

/** The app's Map tab over the made-up map. */
async function openMap(page) {
  const errors = [];
  const osm = [];
  const pieces = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.route(/tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au|inaturalist-open-data/, (r) => { if (/openstreetmap/.test(r.request().url())) osm.push(r.request().url()); return r.fulfill({ contentType: 'image/png', body: BLANK_PNG }); });
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com|api\.met\.no/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await routeFakeForecast(page);
  await page.route(/\/data\/map\/index\.json/, (r) => r.fulfill({ contentType: 'application/json', body: readFileSync(join(dir, 'index.json')) }));
  await page.route(/\/packs\/\w+\.bin/, (r) => {
    const file = readFileSync(join(dir, r.request().url().split('/packs/')[1]));
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(r.request().headers().range).map(Number);
    pieces.push(to - from + 1);
    return r.fulfill({ status: 206, headers: { 'content-range': `bytes ${from}-${to}/${file.length}` }, body: file.subarray(from, to + 1) });
  });
  await page.goto('/index.html?data=tests/fixtures/good');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Map' }).click();
  const box = page.locator('#map');
  await expect(box).toHaveAttribute('data-map-ready', 'true');
  await page.evaluate(() => window.__hfMap.map.setView([-33.72, 151.15], 14, { animate: false }));
  await expect(box).toHaveAttribute('data-own-map', '12');
  return { box, errors, osm, pieces };
}

test('own map: drawn from small pieces, each layer has its switch, and past its edge the online map takes over', async ({ page }) => {
  const { box, errors, osm, pieces } = await openMap(page);
  expect(pieces.length).toBeGreaterThan(0);
  expect(osm).toEqual([]);

  /** How many dots of a layer's canvas are painted. */
  const painted = (pane) => page.evaluate((p) => {
    const shown = document.querySelector(`.leaflet-own-${p}-pane canvas`);
    const c = Object.assign(document.createElement('canvas'), { width: shown.width, height: shown.height });
    c.getContext('2d').drawImage(shown, 0, 0);
    const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < a.length; i += 4) if (a[i]) n++;
    return n;
  }, pane);
  await page.locator('#basemap-btn').click();
  const layer = (name) => page.locator(`#basemap-panel [data-layer="${name}"]`);
  // Clean to start with: hills, gates and parking are off, the rest is on.
  await expect(page.locator('#basemap-panel [data-layer][aria-checked="true"]')).toHaveCount(4);
  for (const name of ['shade', 'lines', 'gates']) await expect(layer(name)).toHaveAttribute('aria-checked', 'false');
  await expect(box).toHaveAttribute('data-own-map-parts', '');
  await layer('lines').click();
  await expect(box).toHaveAttribute('data-own-map-parts', 'lines');
  await layer('shade').click();
  await expect(box).toHaveAttribute('data-own-map-parts', 'lines shade');
  await expect(page.locator('#basemap-panel')).toBeVisible(); // it stays open while he picks
  for (const name of ['lines', 'names', 'creeks', 'roads', 'tracks']) {
    const before = await painted('detail');
    await layer(name).click();
    await expect.poll(() => painted('detail'), { message: name }).toBeLessThan(before);
  }
  expect(await painted('detail')).toBe(0);

  // Kept for next time.
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(box).toHaveAttribute('data-own-map-parts', 'shade');
  await page.locator('#basemap-btn').click();
  await expect(layer('tracks')).toHaveAttribute('aria-checked', 'false');

  // Satellite is a photo, so there is nothing to switch.
  await page.locator('[data-basemap="satellite"]').click();
  await page.locator('#basemap-btn').click();
  await expect(layer('tracks')).toBeHidden();
  await expect(box).not.toHaveAttribute('data-own-map');
  await page.locator('[data-basemap="rock"]').click();
  await expect(box).toHaveAttribute('data-own-map', '12');
  expect(osm).toEqual([]);

  // Perth: no map of ours there.
  await page.evaluate(() => window.__hfMap.map.setView([-31.95, 115.86], 12, { animate: false }));
  await expect.poll(() => osm.length).toBeGreaterThan(0);
  await page.evaluate(() => window.__hfMap.map.setView([-33.72, 151.15], 14, { animate: false }));
  await expect(page.locator('#map .leaflet-tile-pane img')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('own map: a pinch moves and scales every picture on the map together', async ({ page }) => {
  const { box, errors } = await openMap(page);
  await expect(page.locator('.leaflet-own-far-pane canvas')).toHaveAttribute('style', /scale/);
  // Where the middle of the start view is on each picture, and how far each is stretched.
  const pictures = () => page.evaluate(() => Object.fromEntries(['own-ground', 'own-detail', 'hf-habitat'].map((name) => {
    const r = document.querySelector(`.leaflet-${name}-pane canvas, .${name}-pane canvas`).getBoundingClientRect();
    return [name, { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width }];
  })));
  // No fresh picture during the pinch, so what is there has to be stretched.
  await page.evaluate(() => { Worker.prototype.postMessage = () => {}; });
  const before = await pictures();
  const finger = await page.context().newCDPSession(page);
  const touch = (type, d) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: d ? [{ x: 150 - d, y: 330 - d, id: 0 }, { x: 170 + d, y: 370 + d, id: 1 }] : [] });
  for (const [from, to] of [[30, 90], [90, 25]]) {
    await touch('touchStart', from);
    for (let i = 1; i <= 5; i++) await touch('touchMove', from + ((to - from) * i) / 5);
    await expect.poll(() => page.evaluate(() => window.__hfMap.map.getZoom())).not.toBe(14);
    const now = await pictures();
    const [zoom, middle] = await page.evaluate(() => {
      const { map } = window.__hfMap;
      const r = map.getContainer().getBoundingClientRect();
      const p = map.latLngToContainerPoint([-33.72, 151.15]);
      return [map.getZoom(), { x: r.x + p.x, y: r.y + p.y }];
    });
    for (const name of ['own-ground', 'own-detail', 'hf-habitat']) {
      if (name === 'hf-habitat' && from > to) continue; // drawn afresh after the first pinch, so its middle moved
      expect(Math.abs(now[name].width / before[name].width - 2 ** (zoom - 14)), name).toBeLessThan(0.02);
      expect(Math.abs(now[name].x - middle.x), name).toBeLessThan(3);
      expect(Math.abs(now[name].y - middle.y), name).toBeLessThan(3);
    }
    await touch('touchEnd');
    await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/);
  }
  await expect(box).toHaveAttribute('data-own-map', '12');
  expect(errors).toEqual([]);
});
