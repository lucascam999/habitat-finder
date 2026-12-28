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
  test.slow(); // opens the app three times and tries every switch: over 30 s on a busy GitHub machine
  const { box, errors, osm, pieces } = await openMap(page);
  expect(pieces.length).toBeGreaterThan(0);
  expect(osm).toEqual([]);

  /** How much of a layer's canvas is painted, counted on a copy a quarter the width. */
  const painted = (pane) => page.evaluate((p) => {
    const shown = document.querySelector(`.leaflet-own-${p}-pane canvas`);
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(shown.width / 4), height: Math.round(shown.height / 4) });
    c.getContext('2d').drawImage(shown, 0, 0, c.width, c.height);
    const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < a.length; i += 4) if (a[i]) n++;
    return n;
  }, pane);
  await page.locator('#basemap-btn').click();
  const layer = (name) => page.locator(`#basemap-panel [data-layer="${name}"]`);
  // Every switch is off to start with, and then nothing is drawn over the habitat (Lucas, 28 Dec 2026).
  await expect(page.locator('#basemap-panel [data-layer]')).toHaveCount(7);
  await expect(page.locator('#basemap-panel [data-layer][aria-checked="true"]')).toHaveCount(0);
  expect(await painted('detail')).toBe(0);
  for (const name of ['creeks', 'tracks', 'roads', 'names']) {
    const before = await painted('detail');
    await layer(name).click();
    await expect.poll(() => painted('detail'), { message: name }).toBeGreaterThan(before);
  }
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
  await page.reload(); // and that is kept too
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(box).toHaveAttribute('data-basemap', 'satellite');
  await page.locator('#basemap-btn').click();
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
    // A picture that no longer fills the screen has given way to the rough one, so its edge never shows.
    const [fills, seen] = await page.evaluate(() => {
      const c = document.querySelector('.leaflet-own-ground-pane canvas');
      const [r, v] = [c, document.querySelector('#map')].map((e) => e.getBoundingClientRect());
      return [r.left <= v.left && r.right >= v.right && r.top <= v.top && r.bottom >= v.bottom, Number(c.style.opacity || 1)];
    });
    if (!fills) expect(seen).toBe(0);
    await touch('touchEnd');
    await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/);
  }
  await expect(box).toHaveAttribute('data-own-map', '12');
  expect(errors).toEqual([]);
});

test('own map: a long drag never comes to the end of any layer, with every switch on', async ({ page }) => {
  const { box, errors } = await openMap(page);
  await page.evaluate(() => window.__hfMap.setLayers({ shade: true, lines: true, creeks: true, tracks: true, roads: true, gates: true, names: true }));
  await expect(box).toHaveAttribute('data-own-map-parts', /lines shade/);
  await expect(page.locator('.leaflet-own-near-ground-pane canvas')).toHaveAttribute('style', /width/); // the last picture made once it rests
  await page.evaluate(() => {
    window.__bare = [];
    const view = document.querySelector('#map').getBoundingClientRect();
    const look = () => {
      for (const name of ['own-ground', 'own-shade', 'own-detail', 'hf-habitat']) {
        const r = document.querySelector(`.leaflet-${name}-pane canvas, .${name}-pane canvas`).getBoundingClientRect();
        if (r.left > view.left + 1 || r.top > view.top + 1 || r.right < view.right - 1 || r.bottom < view.bottom - 1) window.__bare.push(name);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  const finger = await page.context().newCDPSession(page);
  const touch = (type, x) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 350 }] });
  for (let n = 0; n < 3; n++) { // three slow drags, near two screens in all
    await touch('touchStart', 60);
    for (let i = 1; i <= 50; i++) { await touch('touchMove', 60 + i * 5); await page.waitForTimeout(20); }
    await touch('touchEnd');
  }
  expect(await page.evaluate(() => window.__bare)).toEqual([]);
  expect(errors).toEqual([]);
});

test('own map: a touch on a habitat zone opens its card, at every zoom that shows zones and straight after a pinch', async ({ page }) => {
  const { box, errors } = await openMap(page);
  const card = page.locator('#map-cards .zone-card');
  // The middle of the biggest patch of colour, away from the pins and the buttons.
  const zone = () => page.evaluate(() => {
    const c = document.querySelector('.leaflet-hf-habitat-pane canvas');
    const r = c.getBoundingClientRect();
    const g = c.getContext('2d');
    const full = (x, y) => g.getImageData(Math.round(((x - r.x) * c.width) / r.width), Math.round(((y - r.y) * c.height) / r.height), 1, 1).data[3] > 200;
    for (let y = 260; y < 520; y += 8) {
      for (let x = 40; x < 370; x += 8) {
        if ([[0, 0], [-7, 0], [7, 0], [0, -7], [0, 7]].every(([a, b]) => full(x + a, y + b)) && document.elementFromPoint(x, y)?.closest('#map') && !document.elementFromPoint(x, y).closest('.leaflet-marker-icon')) return { x, y };
      }
    }
    return null;
  });
  for (const zoom of [13, 14, 15.5]) {
    await page.evaluate((z) => { window.__hfMap.map.setView([-33.72, 151.15], z, { animate: false }); }, zoom);
    await expect.poll(zone, { message: `a zone at zoom ${zoom}` }).not.toBeNull();
    const at = await zone();
    await page.touchscreen.tap(at.x, at.y);
    await expect(card, `zoom ${zoom}`).toBeVisible();
    await page.evaluate(() => { window.__hfMap.map.fire('click', { latlng: { lat: 0, lng: 0 } }); });
    await expect(card).toHaveCount(0);
  }
  const finger = await page.context().newCDPSession(page);
  const touch = (type, d) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: d ? [{ x: 150 - d, y: 330 - d, id: 0 }, { x: 170 + d, y: 370 + d, id: 1 }] : [] });
  await touch('touchStart', 60);
  for (let d = 60; d >= 40; d -= 4) await touch('touchMove', d);
  await touch('touchEnd');
  await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/);
  await expect(box).toHaveAttribute('data-zone-mode', 'zones');
  await expect.poll(zone).not.toBeNull();
  const at = await zone();
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toBeVisible();
  expect(errors).toEqual([]);
});
