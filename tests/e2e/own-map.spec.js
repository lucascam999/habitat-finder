import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { routeFakeForecast } from './fake-forecast.js';
import { madeUpMap } from './made-up-map.js';
import { pickWhere } from './pick-where.js';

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
  // The live site's habitat map comes in tiles for further out too: our own map then paints the colours.
  await page.route(/\/data\/habitat\/index\.json/, async (r) => { const res = await r.fetch(); return r.fulfill({ response: res, json: { ...await res.json(), bushlandZoom: 8, bushlandTiles: ['235_153'] } }); });
  await page.route(/\/data\/habitat\/bushland\/235_153\.json/, async (r) => r.fulfill({ response: await r.fetch({ url: r.request().url().replace('/bushland/235_153.json', '/bushland.json') }) }));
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
  for (const name of ['creeks', 'tracks', 'roads']) {
    const before = await painted('detail');
    await layer(name).click();
    await expect.poll(() => painted('detail'), { message: name }).toBeGreaterThan(before);
  }
  await expect(page.locator('.leaflet-own-names-pane canvas')).toBeHidden();
  await layer('names').click();
  await expect(page.locator('.leaflet-own-names-pane canvas')).toBeVisible();
  await page.evaluate(() => { window.__hfMap.map.setView([-33.72, 151.1263], 14, { animate: false }); }); // a name's best place on its line is on the screen here
  await expect.poll(() => painted('names')).toBeGreaterThan(0);
  await expect(box).toHaveAttribute('data-own-map-parts', '');
  await layer('lines').click();
  await expect(box).toHaveAttribute('data-own-map-parts', 'lines');
  await layer('shade').click();
  await expect(box).toHaveAttribute('data-own-map-parts', 'lines shade');
  await expect(page.locator('#basemap-panel')).toBeVisible(); // it stays open while he picks
  await layer('names').click();
  await expect(page.locator('.leaflet-own-names-pane canvas')).toBeHidden();
  await layer('shade').click();
  await expect(box).toHaveAttribute('data-own-map-parts', 'lines');
  for (const name of ['lines', 'creeks', 'roads', 'tracks']) {
    const before = await painted('detail');
    await layer(name).click();
    await expect.poll(() => painted('detail'), { message: name }).toBeLessThan(before);
  }
  expect(await painted('detail')).toBe(0);
  await layer('shade').click();
  await expect(box).toHaveAttribute('data-own-map-parts', 'shade');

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

/** Where the made-up track crosses the middle of the screen, top to bottom, and how much of the screen a layer covers. Read off the canvas as it is shown: it is a little larger than the screen, and pushed along or stretched. */
const seen = (page) => page.evaluate(() => {
  const view = document.querySelector('#map').getBoundingClientRect();
  const c = document.querySelector('.leaflet-own-detail-pane canvas');
  const r = c.getBoundingClientRect();
  const copy = Object.assign(document.createElement('canvas'), { width: Math.round(view.width), height: Math.round(view.height) });
  const g = copy.getContext('2d');
  g.drawImage(c, r.x - view.x, r.y - view.y, r.width, r.height);
  const a = g.getImageData(0, 0, copy.width, copy.height).data;
  let bare = 0; // squares of 40 dots with nothing in them: hill shape is on, so there are none
  for (let y = 0; y + 40 <= copy.height; y += 40) for (let x = 0; x + 40 <= copy.width; x += 40) if (![5, 20, 35].some((d) => a[((y + d) * copy.width + x + d) * 4 + 3])) bare++;
  return { bare, fits: r.x < view.x + 1 && r.y < view.y + 1 && r.right > view.right - 1 && r.bottom > view.bottom - 1 };
});
const everything = { shade: true, lines: true, creeks: true, tracks: true, roads: true, gates: true, names: true };

test('own map: whatever the fingers do, every layer stays on all of the screen', async ({ page }) => {
  test.slow();
  const { box, errors } = await openMap(page);
  await page.evaluate((on) => { window.__hfMap.setLayers(on); }, everything);
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  await page.waitForTimeout(1500); // the zooms around it
  // Nothing new is painted from here on: what is kept has to do.
  await page.evaluate(() => { Worker.prototype.postMessage = () => {}; });
  const finger = await page.context().newCDPSession(page);
  const touch = (type, ...at) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const pair = (d) => [[150 - d, 330 - d], [170 + d, 370 + d]];
  for (const [from, to] of [[30, 90], [90, 30]]) {
    await touch('touchStart', ...pair(from));
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', ...pair(from + ((to - from) * i) / 6));
      await page.waitForTimeout(30);
      expect(await seen(page), `pinch ${from} to ${to}, step ${i}`).toEqual({ bare: 0, fits: true });
    }
    await touch('touchEnd');
    await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/);
    expect(await seen(page)).toEqual({ bare: 0, fits: true });
  }
  await touch('touchStart', [60, 350]);
  for (let i = 1; i <= 25; i++) {
    await touch('touchMove', [60 + i * 10, 350]);
    if (i % 5 === 0) expect(await seen(page), `drag, step ${i}`).toEqual({ bare: 0, fits: true });
  }
  await touch('touchEnd');
  expect(errors).toEqual([]);
});

test('own map: zoomed out, hill shape and tracks stay, and the map never jumps as a pinch ends', async ({ page }) => {
  const { box, errors } = await openMap(page);
  await page.evaluate((on) => { window.__hfMap.setLayers({ ...on, lines: false, roads: false }); }, everything);
  for (const zoom of [11.6, 10.9, 10.2]) {
    await page.evaluate((z) => { window.__hfMap.map.setView([-33.72, 151.15], z, { animate: false }); }, zoom);
    await expect(box).toHaveAttribute('data-own-map-whole', 'true');
    expect(await seen(page), `zoom ${zoom}`).toEqual({ bare: 0, fits: true });
  }
  // How far the picture is stretched as a zoom that follows another one sets off: it once started from where the last had ended.
  const starts = await page.evaluate(async () => {
    const { map } = window.__hfMap;
    const out = [];
    for (const zoom of [11.2, 10.4]) {
      const over = new Promise((r) => { map.once('zoomend', r); });
      map.once('zoomanim', () => out.push(document.querySelector('.own-probe').getBoundingClientRect().width / 1024));
      map.setZoom(zoom, { animate: true });
      await over;
    }
    return out;
  });
  expect(starts).toHaveLength(2);
  for (const start of starts) expect(Math.abs(start - 1)).toBeLessThan(0.05);
  expect(errors).toEqual([]);
});

/** The middle of a patch of habitat colour, away from the pins and the buttons. */
const patch = (page) => page.evaluate(() => {
  const c = document.querySelector('.leaflet-own-bush-pane canvas');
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

test('own map: a touch on colours whose shapes are still coming opens the card once they are here', async ({ page }) => {
  const { errors } = await openMap(page);
  await page.route(/\/data\/habitat\/zones\//, async (r) => { await new Promise((go) => { setTimeout(go, 1500); }); return r.fallback(); });
  await page.evaluate(() => { window.__hfMap.map.setView([-33.72, 151.15], 10.5, { animate: false }); });
  await expect(page.locator('#map')).toHaveAttribute('data-own-map-whole', 'true');
  await page.evaluate(() => { window.__hfMap.map.setView([-33.62, 151.2], 13, { animate: false }); });
  const at = await patch(page);
  expect(at).not.toBeNull();
  await page.touchscreen.tap(at.x, at.y);
  await expect(page.locator('#map-cards .zone-card')).toBeVisible();
  expect(errors).toEqual([]);
});

test('own map: a long loss of signal mends itself soon after, with no touch', async ({ page }) => {
  test.slow();
  const { box } = await openMap(page);
  let down = true;
  await page.route(/\/packs\/\w+\.bin/, (r) => (down ? r.abort() : r.fallback()));
  await page.evaluate((on) => { window.__hfMap.setLayers(on); }, everything);
  await page.waitForTimeout(3500);
  await page.evaluate(() => { window.__hfMap.map.setView([-33.7, 151.1], 13.3, { animate: false }); }); // new squares fail for the first time while others have waited longer
  await page.waitForTimeout(6000);
  down = false;
  await expect(box).toHaveAttribute('data-own-map-whole', 'true', { timeout: 9000 });
});

test('own map: pictures an iPhone hands back empty are painted again, with no touch', async ({ page }) => {
  // Seen in Safari on a busy iPhone (30 Dec 2026): one empty picture and the map stayed blank until the app was opened again.
  const { box, errors } = await (async () => {
    await page.route(/\/src\/own-map-worker\.js/, async (r) => r.fulfill({ contentType: 'text/javascript', body: `${await (await r.fetch()).text()}
      const send = self.postMessage.bind(self);
      let empty = 14;
      self.postMessage = (what, list) => (what.done?.pictures && empty-- > 0 ? send({ ...what, done: { ...what.done, pictures: Object.fromEntries(Object.keys(what.done.pictures).map((k) => [k, null])) } }) : send(what, list));` }));
    return openMap(page);
  })();
  await page.evaluate((on) => { window.__hfMap.setLayers(on); }, everything);
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  await expect(page.locator('.leaflet-own-names-pane canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [how, told] of [['says so', true], ['says nothing', false]]) {
  test(`own map: pictures the phone has lost are painted again, with no touch: it ${how}`, async ({ page }) => {
    // Safari's drawing part stopped while a spot was open: the map came back black and stayed so (30 Dec 2026).
    if (!told) await page.addInitScript(() => { const was = CSS.supports.bind(CSS); CSS.supports = (...a) => a[0] === '-webkit-touch-callout' || was(...a); });
    const { box, errors } = await openMap(page);
    await expect(box).toHaveAttribute('data-own-map-whole', 'true');
    const dot = () => page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      window.__dot = c.canvas;
      c.drawImage(document.querySelector('.leaflet-own-ground-pane canvas'), 0, 0, 1, 1, 0, 0, 1, 1);
      return c.getImageData(0, 0, 1, 1).data.join();
    });
    const before = await dot();
    await page.evaluate((says) => {
      // Every picture reads as empty from here on, until new ones are painted.
      if (!says) { const was = CanvasRenderingContext2D.prototype.getImageData; let once = true; CanvasRenderingContext2D.prototype.getImageData = function read(...a) { if (once && this.canvas.width === 1 && this.canvas !== window.__dot) { once = false; throw new Error('gone'); } return was.apply(this, a); }; }
      for (const el of document.querySelectorAll('.own-map')) {
        const g = el.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.fillStyle = '#000';
        g.fillRect(0, 0, el.width, el.height);
        if (says) el.dispatchEvent(new Event('contextrestored'));
      }
    }, told);
    await expect.poll(dot, { timeout: 15000 }).toBe(before);
    await expect(box).toHaveAttribute('data-own-map-whole', 'true');
    expect(errors).toEqual([]);
  });
}

test('own map: after quick moves every layer comes by itself, also when the signal fails for a moment', async ({ page }) => {
  test.slow();
  const { box, errors } = await openMap(page);
  let down = true;
  let refused = 0;
  await page.route(/\/packs\/\w+\.bin/, (r) => { if (down) { refused++; return r.abort(); } return r.fallback(); });
  await page.evaluate((on) => { window.__hfMap.setLayers(on); }, everything);
  await expect.poll(() => refused).toBeGreaterThan(0);
  await page.evaluate(() => { const { map } = window.__hfMap; for (const [lat, z] of [[-33.9, 12.4], [-33.5, 11.2], [-33.7, 13.3]]) map.setView([lat, 151.1], z, { animate: false }); });
  await expect(box).not.toHaveAttribute('data-own-map-whole', 'true');
  down = false; // and nobody touches the map
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  await expect(box).toHaveAttribute('data-own-map-parts', 'lines shade');
  expect((await seen(page)).bare).toBe(0);
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('own map: a touch on a habitat zone opens its card, at every zoom that shows zones and straight after a pinch', async ({ page }) => {
  const { box, errors } = await openMap(page);
  const card = page.locator('#map-cards .zone-card');
  const zone = () => patch(page);
  for (const zoom of [13, 14, 15.5]) {
    await page.evaluate((z) => { window.__hfMap.map.setView([-33.72, 151.15], z, { animate: false }); }, zoom);
    // Once the colours are their own: those standing in from another zoom reach a few dots past a zone's edge, where there is none to open.
    await expect(box).toHaveAttribute('data-own-map-whole', 'true');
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
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  await expect.poll(zone).not.toBeNull();
  const at = await zone();
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toBeVisible();
  // The same one again closes it, like the x does, and after either a touch opens it again (Lucas, 29 Dec 2026).
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toHaveCount(0);
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /close/i }).click();
  await expect(card).toHaveCount(0);
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toBeVisible();
  expect(errors).toEqual([]);
});

test('own map: when a new habitat map goes live while the app is open, zones and names are never a mix of the two', async ({ page }) => {
  const { box } = await openMap(page);
  /** Every zone and community tile in one part, the way scripts/packs/build.mjs writes it. `shift` is what this build adds to its numbers. */
  const part = (shift) => {
    const files = ['zones', 'communities'].flatMap((kind) => readdirSync(`data/habitat/${kind}`).map((name) => {
      const fc = JSON.parse(readFileSync(`data/habitat/${kind}/${name}`, 'utf8'));
      if (kind === 'zones') for (const f of fc.features) f.properties.g += shift;
      return [`data/habitat/${kind}/${name}`, Buffer.from(JSON.stringify(fc))];
    }));
    const list = Buffer.from(JSON.stringify(files.map(([p, b]) => [p, 0, b.length])));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(list.length);
    return { front: 4 + list.length, bytes: Buffer.concat([size, list, ...files.map(([, b]) => b)]) };
  };
  const parts = { aaaa: part(0), bbbb: part(1000000) };
  const real = JSON.parse(readFileSync('data/habitat/index.json', 'utf8'));
  const squares = [...new Set(readdirSync('data/habitat/zones').map((n) => n.replace('.json', '').split('_').map((v) => v >> 3).join('_')))];
  let live = 'aaaa';
  await page.route(/\/data\/habitat\/index\.json/, (r) => r.fulfill({ json: { ...real, bushlandZoom: 8, bushlandTiles: ['235_153'], communities: real.communities.map((n) => `${live} ${n}`), parts: Object.fromEntries(squares.map((q) => [q, [live, parts[live].front]])) } }));
  await page.route(/\/packs\/(aaaa|bbbb)\.bin/, (r) => {
    const id = r.request().url().slice(-8, -4);
    if (id !== live) return r.fulfill({ status: 404, body: '' });
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(r.request().headers().range).map(Number);
    return r.fulfill({ status: 206, headers: { 'content-range': `bytes ${from}-${to}/${parts[id].bytes.length}` }, body: parts[id].bytes.subarray(from, to + 1) });
  });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Map' }).click();
  const go = (lat, lng) => page.evaluate((at) => { window.__hfMap.map.setView(at, 14, { animate: false }); }, [lat, lng]);
  const builds = () => page.evaluate(() => { const g = new Set(); window.__hfMap.map.eachLayer((l) => { if (l.feature?.properties.g) g.add(l.feature.properties.g >= 1000000 ? 'new' : 'old'); }); return [...g].join(); });
  await go(-33.72, 151.15);
  await expect.poll(builds).toBe('old');
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  const card = page.locator('#map-cards .zone-card');
  let at = await patch(page);
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toContainText('aaaa ');
  live = 'bbbb';
  await go(-33.62, 151.25);
  await expect.poll(builds).toBe('new');
  await go(-33.72, 151.15);
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  await expect.poll(builds).toBe('new');
  await page.evaluate(() => { window.__hfMap.map.fire('click', { latlng: { lat: 0, lng: 0 } }); });
  await expect(card).toHaveCount(0);
  at = await patch(page);
  await page.touchscreen.tap(at.x, at.y);
  await expect(card).toContainText('bbbb ');
  await expect(card).not.toContainText('aaaa ');
});

test('own map: labels keep their own size all through a pinch, and roads are softer in town than in the bush', async ({ page }) => {
  const { box, errors } = await openMap(page);
  await page.evaluate(() => { window.__hfMap.setLayers({ roads: true, names: true, shade: false, lines: false, creeks: false, tracks: false, gates: false }); window.__hfMap.map.setView([-33.72, 151.1263], 14, { animate: false }); });
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  /** How solid the roads are, over the built-up left half of a tile and over its right half. */
  const solid = () => page.evaluate(() => {
    const { map } = window.__hfMap;
    const c = document.querySelector('.leaflet-own-detail-pane canvas');
    const view = document.querySelector('#map').getBoundingClientRect();
    const at = c.getBoundingClientRect();
    const k = c.width / at.width;
    const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const most = [0, 0];
    for (let x = 4; x < view.width; x += 3) {
      const share = (((map.containerPointToLatLng([x, 0]).lng + 180) / 360) * 4096) % 1;
      if (Math.abs(share - 0.5) < 0.05 || share < 0.05 || share > 0.95) continue;
      for (let y = 0; y < c.height; y++) { const v = a[(y * c.width + Math.round((x + view.x - at.x) * k)) * 4 + 3]; if (v > most[+(share > 0.5)]) most[+(share > 0.5)] = v; }
    }
    return most;
  });
  await expect.poll(async () => (await solid())[1]).toBeGreaterThan(220);
  const [town, bush] = await solid();
  expect(town).toBeGreaterThan(60);
  expect(town).toBeLessThan(bush * 0.8);

  await page.evaluate(() => {
    window.__sizes = new Set();
    window.__drawn = 0;
    const g = document.querySelector('.leaflet-own-names-pane canvas').getContext('2d');
    const { drawImage } = g;
    g.drawImage = function (img, sx, sy, sw, sh, x, y, w, h) { window.__drawn++; window.__sizes.add((w / sw).toFixed(3)); return drawImage.call(this, img, sx, sy, sw, sh, x, y, w, h); };
  });
  await expect.poll(async () => { await page.evaluate(() => { window.__hfMap.map.panBy([3, 0], { animate: false }); }); return page.evaluate(() => window.__drawn); }).toBeGreaterThan(0);
  const before = await page.evaluate(() => window.__drawn);
  const finger = await page.context().newCDPSession(page);
  const touch = (type, d) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: d ? [{ x: 150 - d, y: 330 - d, id: 0 }, { x: 170 + d, y: 370 + d, id: 1 }] : [] });
  await touch('touchStart', 30);
  for (let d = 30; d <= 80; d += 5) await touch('touchMove', d);
  await touch('touchEnd');
  await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/);
  expect(await page.evaluate(() => [window.__drawn, [...window.__sizes]])).toEqual([expect.any(Number), ['1.000']]);
  expect(await page.evaluate(() => window.__drawn)).toBeGreaterThan(before);
  expect(await page.evaluate(() => { const c = document.querySelector('.leaflet-own-names-pane canvas'); return Math.round(c.getBoundingClientRect().width) === c.offsetWidth; })).toBe(true);
  expect(errors).toEqual([]);
});

test('own map: habitat pieces the site refuses are drawn from rougher shapes with clean edges, and not asked for over and over', async ({ page }) => {
  // A real website, so that what the map asks only the phone for (cache: only-if-cached) is not counted: it never gets there.
  let refused = 0;
  const site = createServer((req, res) => { refused++; res.writeHead(429, { 'access-control-allow-origin': '*', connection: 'close' }).end(); }).listen(0, '127.0.0.1');
  await new Promise((r) => { site.once('listening', r); });
  await page.route(/\/data\/habitat\/(zones|overview|private)\//, (r) => r.continue({ url: `http://127.0.0.1:${site.address().port}/` }));
  await openMap(page);
  await page.waitForTimeout(4000); // long enough for several tries
  /** Of all the habitat colour on screen, the share that is a smeared edge. A far-out picture stretched over the gap is mostly that (Lucas, 28 Dec 2026). */
  const smeared = () => page.evaluate(() => {
    const c = document.querySelector('.leaflet-own-bush-pane canvas');
    const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let [any, half] = [0, 0];
    for (let i = 3; i < a.length; i += 4) if (a[i]) { any++; if (a[i] < 250) half++; }
    return any > 1000 ? half / any : 1;
  });
  expect(await smeared()).toBeLessThan(0.15); // 0.05 is the smoothing along clean edges, 0.42 the stretched picture
  site.close();
  expect(refused).toBeGreaterThan(0);
  expect(refused).toBeLessThan(60); // the page and the worker each ask once for what is in view, then wait
});

test('loading line: creeps forward once while the app opens, and moving the map never sets it off', async ({ page }) => {
  await page.addInitScript(() => {
    window.hfLine = [];
    const look = () => {
      const line = document.getElementById('loading-line');
      if (line) window.hfLine.push(line.classList.contains('on') ? parseFloat(line.firstElementChild.style.width) : -1);
      requestAnimationFrame(look);
    };
    look();
  });
  const { box } = await openMap(page);
  await expect(page.locator('#loading-line')).toHaveAttribute('data-busy', 'false');
  const { x, y, width, height } = await box.boundingBox();
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => window.hfLine.length);
  for (const way of [-1, 1, -1]) {
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + way * 140, y + height / 2 + 90, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(400);
  }
  const line = await page.evaluate(() => window.hfLine);
  expect(line.slice(before).filter((w) => w >= 0)).toEqual([]);
  expect(line.filter((w, i) => w >= 0 && line[i - 1] > w)).toEqual([]);
});

test('own map: no sheet far larger than the screen, a new square never lays the rest out again, and nothing is drawn under another screen', async ({ page }) => {
  await page.setViewportSize({ width: 1504, height: 880 });
  const { box, errors } = await openMap(page);
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  // Two empty sheets of four screens each made every zoom crawl on a laptop (Lucas, 30 Dec 2026).
  const most = await page.evaluate(() => { const dots = Math.min(2, window.devicePixelRatio); return Math.max(...[...document.querySelectorAll('#map canvas')].map((c) => c.width * c.height)) / (1504 * 880 * dots ** 2); });
  expect(most).toBeLessThan(2);
  await page.evaluate(() => {
    window.__lands = 0;
    window.__drawn = 0;
    const g = document.querySelector('.leaflet-own-ground-pane canvas').getContext('2d');
    const { drawImage, fillRect } = g;
    g.drawImage = function (...a) { window.__drawn++; return drawImage.apply(this, a); };
    g.fillRect = function (...a) { window.__lands++; return fillRect.apply(this, a); };
  });
  await page.evaluate(() => { window.__hfMap.map.setView([-33.70, 151.13], 12.4, { animate: false }); });
  await expect(box).toHaveAttribute('data-own-map-whole', 'true');
  await expect.poll(() => page.evaluate(() => window.__drawn)).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__lands)).toBeLessThan(5);
  await page.getByRole('tab', { name: 'Intel' }).click();
  await page.evaluate(() => { window.__drawn = 0; window.__hfMap.map.setView([-33.75, 151.12], 15, { animate: false }); });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__drawn)).toBe(0);
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect.poll(() => page.evaluate(() => window.__drawn)).toBeGreaterThan(0);
  expect(await page.evaluate(() => { const [c, v] = ['.leaflet-own-ground-pane canvas', '#map'].map((q) => document.querySelector(q).getBoundingClientRect()); return c.x <= v.x && c.y <= v.y && c.right >= v.right && c.bottom >= v.bottom; })).toBe(true);
  expect(errors).toEqual([]);
});

test('own map: drawn and kept in place on the live walk and the route drawer, which open over the Me tab', async ({ page, context }) => {
  test.slow();
  // Both were taken for another screen over the map, so it stayed a black box or was left behind (Lucas, 2 Jan 2027).
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.72, longitude: 151.15, accuracy: 6 });
  await page.addInitScript(() => {
    const date = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (!localStorage.getItem('hf.walkLogs.v1')) localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: `${date}-test-gully-walk`, date, spotId: 'test-gully-walk', hours: 2, method: 'walk', drawn: [{ mode: 'walk', path: [[-33.72, 151.15], [-33.722, 151.152]] }], found: [], targets: [], modelVersion: 'pending', source: 'x' }]));
  });
  const { box, errors } = await openMap(page);
  /** The ground fills the whole screen, painted, and sits where the map is. */
  const right = async () => {
    await expect(box).toHaveAttribute('data-own-map-whole', 'true');
    await expect.poll(() => page.evaluate(() => {
      const c = document.querySelector('.leaflet-own-ground-pane canvas');
      const [a, v] = [c, document.querySelector('#map')].map((e) => e.getBoundingClientRect());
      const over = a.x <= v.x + 1 && a.y <= v.y + 1 && a.right >= v.right - 1 && a.bottom >= v.bottom - 1;
      const [r, g, b] = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data;
      return { over, size: Math.abs(a.width - c.clientWidth) < 1, black: !(r || g || b) };
    })).toEqual({ over: true, size: true, black: false });
  };
  const about = async () => {
    await right();
    const at = await box.boundingBox();
    for (const [dx, dy] of [[-150, 90], [170, -120], [-120, -130]]) {
      await page.mouse.move(at.width / 2, 300);
      await page.mouse.down();
      await page.mouse.move(at.width / 2 + dx, 300 + dy, { steps: 6 });
      await page.mouse.up();
    }
    await right();
    for (const by of [-2, 3]) { await page.evaluate((n) => { const { map } = window.__hfMap; map.setZoom(map.getZoom() + n); }, by); await right(); }
  };
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  await page.locator('[data-review$="-test-gully-walk"]').first().click();
  await page.locator('[data-rv-draw]').click();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await about();
  await page.locator('[data-wk-close]').click();
  await page.locator('.sd-back').first().click();
  await pickWhere(page, 'test-gully-walk');
  await page.getByRole('button', { name: 'Start walk' }).click();
  await expect(page.locator('[data-wk-find]')).toBeVisible();
  await about();
  // Opened afresh straight into the walk, as after a locked phone: the map was never on the screen before.
  await page.reload();
  await expect(page.locator('[data-wk-find]')).toBeVisible();
  await about();
  expect(errors).toEqual([]);
});
