import test from 'node:test';
import assert from 'node:assert/strict';
import { packGeo, makePart, FORMAT } from '../../scripts/packs/format.mjs';
import { loadReader } from '../../scripts/packs/reader.mjs';
import { EXTRA, WHOLE, spotTiles, stateSpecies, touches } from '../../scripts/packs/build.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import * as packs from '../../src/packs.js';

const SITE = 'http://localhost/';
const ring = (x, y, d = 0.00123) => [[x, y], [x + d, y], [x + d, y + d], [x, y]].map((p) => p.map((v) => Number(v.toFixed(5))));
const tile = { type: 'FeatureCollection', features: [
  { type: 'Feature', properties: { z: 'heath-rock', g: 7 }, geometry: { type: 'Polygon', coordinates: [ring(151.21, -33.61), ring(151.2102, -33.6098, 0.0001)] } },
  { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [[ring(-0.5, 0.5)], [ring(150, -30)]] } }] };

/** A phone's cache store, kept in memory. */
function phone() {
  const stores = new Map();
  const url = (k) => (typeof k === 'string' ? k : k.url);
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (k) => m.get(url(k))?.clone(), put: async (k, res) => { m.set(url(k), new Response(await res.blob())); },
      keys: async () => [...m.keys()].map((u) => ({ url: u })), delete: async (k) => m.delete(url(k))
    };
  };
  return { open, has: async (n) => stores.has(n), delete: async (n) => stores.delete(n), stores };
}
/** A live site made of parts: { id: { path: text } }. */
function site(v, app, own = {}, photos = {}) {
  const files = new Map();
  const part = (id, content) => {
    const list = Object.entries(content).map(([path, body]) => ({ path, how: Buffer.isBuffer(body) ? 'raw' : 'gz', body: Buffer.from(body) }));
    const { hash, bytes } = makePart(list);
    files.set(`packs/${hash}.bin`, bytes);
    return { id, hash, size: bytes.length, files: Object.keys(content) };
  };
  const all = (x) => Object.entries(x).map(([id, c]) => part(id, c));
  const list = { format: FORMAT, v, app: all(app), packs: { NSW: { name: 'NSW', spots: 1, parts: all(own), photos: all(photos) } } };
  list.photos = Object.fromEntries(list.packs.NSW.photos.map((p) => [p.hash, p.files.map((f) => f.replace('photo/', ''))]));
  files.set('packs/index.json', Buffer.from(JSON.stringify(list)));
  return { files, list };
}

/** A phone and a live site joined up, with every request to the network written down. */
function setup(t, live) {
  const world = { live, online: true, asked: [] };
  const caches = phone();
  const fetcher = async (input) => {
    const path = String(input.url ?? input).replace(SITE, '').split('?')[0];
    world.asked.push(path);
    if (!world.online) throw new TypeError('Failed to fetch');
    const body = world.live.files.get(path);
    return body ? new Response(body) : new Response('', { status: 404 });
  };
  const box = new Map();
  const globals = { caches, fetch: fetcher, localStorage: { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) }, location: { href: SITE } };
  for (const [k, value] of Object.entries(globals)) {
    const was = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
    t.after(() => { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; });
  }
  const worker = loadReader();
  world.caches = caches;
  world.worker = worker;
  world.open = async () => (await worker.respond({ url: SITE, mode: 'navigate' }))?.text() ?? null;
  world.get = async (path, more = {}) => (await worker.respond({ url: path.startsWith('http') ? path : SITE + path, mode: 'cors', ...more }))?.text() ?? null;
  world.install = async (choice = { packs: ['NSW'], photos: true }) => { const got = await packs.download(await packs.fetchList(), choice); worker.changed(); return got; };
  return world;
}

test('a habitat tile comes back exactly the same, and is refused when it would not', () => {
  const bytes = packGeo(tile);
  assert.deepEqual(loadReader().unpackGeo(bytes), tile);
  assert.ok(bytes.length < JSON.stringify(tile).length / 2);
  const odd = structuredClone(tile);
  odd.features[0].geometry.coordinates[0][0][0] = Math.PI;
  assert.equal(packGeo(odd), null);
  assert.equal(packGeo({ ...tile, name: 'extra' }), null);
});

test('the page unpacks a tile with the same code as the worker, and still reads a plain one', async () => {
  const body = (fn) => String(fn).replace(/^\s+/gm, '');
  const { unpackGeo } = await import('../../src/unpack-geo.js');
  assert.equal(body(unpackGeo), body(loadReader().unpackGeo));
  const { readTile } = await import('../../src/habitat-tile.js');
  assert.deepEqual(readTile(new Uint8Array(packGeo(tile))), tile);
  assert.deepEqual(readTile(new TextEncoder().encode(JSON.stringify(tile))), tile);
});

test('a part keeps its name until its contents change', () => {
  const file = (body) => [{ path: 'data/a.json', how: 'gz', body: Buffer.from(body) }];
  assert.equal(makePart(file('one')).hash, makePart(file('one')).hash);
  assert.notEqual(makePart(file('one')).hash, makePart(file('two')).hash);
});

test('with nothing downloaded the worker stays out of the way', async (t) => {
  const w = setup(t, site('1', { app: { 'index.html': 'page 1' } }));
  assert.equal(await w.open(), null);
  assert.equal(await w.get('data/spots.json'), null);
  assert.deepEqual(w.asked, []);
});

const first = () => site('1', { app: { 'index.html': 'page 1', 'src/main.js': 'main 1' }, spots: { 'data/spots.json': '["a","b"]' }, notes: { 'data/notes.json': 'same' } },
  { h: { 'data/habitat/zones/1_1.json': 'zone' } }, { p: { 'photo/55': Buffer.from([0xff, 0xd8, 1]) } });

test('a downloaded state: opening the app asks only for the list', async (t) => {
  const w = setup(t, first());
  await w.install();
  w.asked.length = 0;
  assert.equal(await w.open(), 'page 1');
  assert.equal(await w.get('src/main.js?v=1'), 'main 1');
  assert.equal(await w.get('data/spots.json'), '["a","b"]');
  assert.equal(await w.get('data/habitat/zones/1_1.json.gz'), 'zone');
  assert.equal(await w.get('data/spots.json.gz'), '["a","b"]', 'zipped files on the live site (src/packed.js)');
  const photo = await w.worker.respond({ url: 'https://inaturalist-open-data.s3.amazonaws.com/photos/55/medium.jpg', mode: 'no-cors' });
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(w.asked, ['packs/index.json']);
  // The check for a new version must reach the live site.
  assert.equal(await w.get('index.html?now=5', { cache: 'no-store' }), null);
});

test('a spot added, changed or removed on the live site shows at once, and only that is fetched', async (t) => {
  const w = setup(t, first());
  await w.install();
  w.live = site('2', { app: { 'index.html': 'page 2', 'src/main.js': 'main 2' }, spots: { 'data/spots.json': '["b","c"]' }, notes: { 'data/notes.json': 'same' } }, { h: { 'data/habitat/zones/1_1.json': 'zone' } });
  w.asked.length = 0;
  assert.equal(await w.open(), 'page 2');
  assert.equal(await w.get('src/main.js?v=2'), 'main 2');
  assert.equal(await w.get('data/spots.json'), '["b","c"]');
  assert.equal(await w.get('data/notes.json'), 'same');
  assert.equal(await w.get('src/main.js?v=0'), null, 'another version of a script is never mixed in');
  assert.equal(w.asked.length, 3);
  // The update finishes from what the page already fetched, and the old spot list is gone from the phone.
  w.asked.length = 0;
  await w.install({ packs: ['NSW'], photos: false });
  assert.deepEqual(w.asked, ['packs/index.json']);
  assert.deepEqual([...await packs.heldParts()].sort(), [...w.live.list.app, ...w.live.list.packs.NSW.parts].map((p) => p.hash).sort());
  w.online = false;
  assert.equal(await w.open(), 'page 2');
  assert.equal(await w.get('data/spots.json'), '["b","c"]');
});

test('no signal: everything comes from the last complete download, one version throughout', async (t) => {
  const w = setup(t, first());
  await w.install();
  w.online = false;
  assert.equal(await w.open(), 'page 1');
  assert.equal(await w.get('src/main.js?v=1'), 'main 1');
  assert.equal(await w.get('data/spots.json'), '["a","b"]');
  assert.equal(await w.get('data/nowhere.json'), null);
});

test('a habitat tile that changed is still read from the phone until its state is updated', async (t) => {
  const w = setup(t, first());
  await w.install();
  w.live = site('2', { app: { 'index.html': 'page 2' } }, { h: { 'data/habitat/zones/1_1.json': 'new zone' } });
  w.asked.length = 0;
  await w.open();
  assert.equal(await w.get('data/habitat/zones/1_1.json'), 'zone');
  assert.equal(await (await packs.heldFile('data/habitat/zones/1_1.json')).size > 0, true);
  assert.equal(await packs.heldFile('data/habitat/zones/9_9.json'), null);
  assert.ok(!w.asked.some((p) => p.includes('habitat')));
  await w.install();
  assert.equal(await w.get('data/habitat/zones/1_1.json'), 'new zone');
});

test('the phone never goes back to an older version of the app than one it has opened (Lucas, 29 Dec 2026)', async (t) => {
  const w = setup(t, first());
  await w.install();
  const two = site('2', { app: { 'index.html': 'page 2', 'src/main.js': 'main 2' }, spots: { 'data/spots.json': '["b"]' } });
  w.live = two;
  assert.equal(await w.open(), 'page 2');
  // From here on the website answers nothing, and the worker has been restarted.
  w.online = false;
  w.worker = null;
  const again = loadReader();
  const read = async (path, mode = 'cors') => (await again.respond({ url: SITE + path, mode }))?.text() ?? null;
  assert.equal(await read('data/spots.json'), '["b"]', 'also before the next opening');
  assert.equal(await read('', 'navigate'), 'page 2');
  assert.equal(await read('src/main.js?v=2'), 'main 2');
  assert.equal(await read('src/main.js?v=1'), 'main 1', 'a page still open on the version before');
  assert.equal(await read('data/habitat/zones/1_1.json'), 'zone');
});

test('a new version is opened whole or not at all', async (t) => {
  const w = setup(t, first());
  await w.install();
  w.live = site('2', { app: { 'index.html': 'page 2', 'src/main.js': 'main 2' }, spots: { 'data/spots.json': '["b"]' } });
  const spots = w.live.list.app.find((p) => p.id === 'spots');
  const kept = w.live.files.get(`packs/${spots.hash}.bin`);
  w.live.files.delete(`packs/${spots.hash}.bin`); // the app itself arrives, one of its lists does not
  assert.equal(await w.open(), 'page 1');
  assert.equal(await w.get('src/main.js?v=1'), 'main 1');
  assert.equal(await w.get('data/spots.json'), '["a","b"]');
  w.live.files.set(`packs/${spots.hash}.bin`, kept);
  w.asked.length = 0;
  assert.equal(await w.open(), 'page 2');
  assert.deepEqual(w.asked, ['packs/index.json', `packs/${spots.hash}.bin`], 'the rest was here already');
});

test('a download cut off half way changes nothing, and carries on where it stopped', async (t) => {
  const w = setup(t, first());
  const last = w.live.list.packs.NSW.photos[0];
  const kept = w.live.files.get(`packs/${last.hash}.bin`);
  w.live.files.delete(`packs/${last.hash}.bin`);
  await assert.rejects(w.install());
  assert.equal(packs.readPack(), null);
  assert.equal(await w.open(), null, 'half a download is never used');
  w.live.files.set(`packs/${last.hash}.bin`, kept);
  const { missing } = packs.plan(w.live.list, { packs: ['NSW'], photos: true }, await packs.heldParts());
  assert.deepEqual(missing.map(([h]) => h), [last.hash]);
  await w.install();
  assert.equal(await w.open(), 'page 1');
  await packs.removePacks();
  w.worker.changed();
  assert.equal(await w.open(), null);
  assert.equal(await w.caches.has(packs.PACK_CACHE), false);
});

test('a new version of the site going live half way through does not stop a download', async (t) => {
  const w = setup(t, first());
  const old = await packs.fetchList();
  w.live = site('2', { app: { 'index.html': 'page 2' }, notes: { 'data/notes.json': 'same' } }, { h: { 'data/habitat/zones/1_1.json': 'zone' } });
  const used = await packs.downloadLatest(old, { packs: ['NSW'], photos: true }, {}, { wait: 0 });
  assert.equal(used.v, '2');
  assert.equal(packs.readPack().v, '2');
  w.worker.changed();
  assert.equal(await w.open(), 'page 2');
  // A part that never turns up still ends in an error, not a loop.
  w.live.files.delete(`packs/${w.live.list.app[0].hash}.bin`);
  await packs.removePacks();
  await assert.rejects(packs.downloadLatest(w.live.list, { packs: ['NSW'], photos: true }, {}, { tries: 2, wait: 0 }), /404/);
});

test('states, tiles and species are sorted into the right pack', () => {
  const square = { type: 'Polygon', coordinates: [[[150, -34], [152, -34], [152, -32], [150, -32], [150, -34]]] };
  assert.equal(touches(square, [150.5, -33.5, 150.6, -33.4]), true);
  assert.equal(touches(square, [149, -35, 153, -31]), true);
  assert.equal(touches(square, [153, -33, 154, -32]), false);
  const species = stateSpecies(square, [{ id: 'here', squares: [[-33, 151]] }, { id: 'far', squares: [[-20, 140]] }, { id: 'twin', squares: [[-20, 140]] }], [{ a: { speciesId: 'here' }, b: { speciesId: 'twin' } }]);
  assert.deepEqual([...species].sort(), ['here', 'twin']);
  const tiles = spotTiles({ location: { lat: -33.7, lng: 151.1 } }, { options: [{ box: [-33.7, 151.1, -33.69, 151.3] }] });
  assert.ok(tiles.size >= 3);
});


test('every data file the app names is in the download, so it works with no signal', () => {
  const src = new URL('../../src/', import.meta.url);
  const named = new Set(readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js')).flatMap((f) => [...readFileSync(new URL(f, src), 'utf8').matchAll(/['"`](data\/[a-z0-9/-]+\.json)['"`]/g)].map((m) => m[1])));
  const held = new Set([...EXTRA, ...WHOLE]);
  assert.deepEqual([...named].filter((f) => !held.has(f)), [], 'add it to EXTRA in scripts/packs/build.mjs');
});

test('a phone that took the ACT by itself moves to NSW, and keeps the parts it already has', async (t) => {
  const w = setup(t, first());
  await w.install();
  const had = await packs.heldParts();
  for (const [was, now] of [[['ACT'], ['NSW']], [['ACT', 'NSW'], ['NSW']], [['VIC', 'ACT'], ['VIC', 'NSW']], [[], []]]) {
    localStorage.setItem(packs.PACK_KEY, JSON.stringify({ at: 1, v: '1', packs: was, photos: true, bytes: 1 }));
    assert.deepEqual(packs.readKept().packs, now);
  }
  localStorage.setItem(packs.PACK_KEY, JSON.stringify({ at: 1, v: '1', packs: ['ACT', 'NSW'], photos: true, bytes: 1 }));
  assert.equal(packs.plan(w.live.list, packs.readKept(), had).missing.length, 0);
});

test('a file that drops out half way is tried again, and the download still finishes', async (t) => {
  const w = setup(t, first());
  const real = globalThis.fetch;
  const drops = new Map();
  let limit = 2;
  globalThis.fetch = async (input) => {
    const path = String(input);
    const n = drops.get(path) ?? 0;
    if (path.endsWith('.bin') && n < limit) { drops.set(path, n + 1); throw new TypeError('Failed to fetch'); }
    return real(input);
  };
  await packs.download(w.live.list, { packs: ['NSW'], photos: true }, { retryWait: 0 });
  assert.deepEqual(packs.readPack().packs, ['NSW']);
  // With no signal at all it still stops and says so.
  await packs.removePacks();
  drops.clear();
  limit = Infinity;
  await assert.rejects(packs.download(w.live.list, { packs: ['NSW'], photos: true }, { retryWait: 0 }), /Failed to fetch/);
});

const area = (id, at, size, n = 1) => ({ id, at, parts: Array.from({ length: n }, (_, i) => ({ hash: `${id}${i}`, size })) });

test('with no state, a phone keeps the areas in use and then the nearest ones that fit', () => {
  const list = [area('far', [-20, 145], 3), area('near', [-33.8, 151], 3, 2), area('mid', [-30, 151], 3), area('star', [-38, 145], 3)];
  const ids = (near, room) => packs.areasNear(list, near, room).map((a) => a.id);
  const from = { lat: -33.7, lng: 151.1 };
  assert.deepEqual(ids({ from, first: ['star'] }, 9), ['star', 'near']);
  assert.deepEqual(ids({ from, first: ['star'] }, 12), ['star', 'near', 'mid']);
  assert.deepEqual(ids({ from }, 100), ['near', 'mid', 'star', 'far']);
  assert.equal(ids(undefined, 100).length, 4);
  assert.ok(packs.AREAS_KEPT < packs.APP_ALONE);
});

test('an area is kept by a phone near it, answered from there, and its new spots fetched once', async (t) => {
  const base = site('1', { app: { 'index.html': 'one' } });
  const more = (v, files) => {
    const s = site(v, { app: { 'index.html': 'one' }, ...files });
    s.list.areas = ['near', 'far'].map((id, i) => ({ id, at: [-30 - i * 5, 150], parts: s.list.app.filter((p) => p.id.endsWith(`-${id}`)).map(({ hash, size }) => ({ hash, size })) }));
    s.list.app = s.list.app.filter((p) => p.id === 'app');
    s.files.set('packs/index.json', Buffer.from(JSON.stringify(s.list)));
    return s;
  };
  const files = (now) => Object.fromEntries(['near', 'far'].flatMap((id) => [[`area-${id}`, { [`data/areas/${id}.json`]: `${id} ${now}` }], [`lines-${id}`, { [`records/routes/${id}-walk.json`]: `line ${id}` }]]));
  const w = setup(t, base);
  w.live = more('1', files('a'));
  const near = { first: ['near'], from: { lat: -30, lng: 150 } };
  // Only one area fits.
  w.live.list.areas[1].parts[0].size = packs.AREAS_KEPT;
  assert.deepEqual([...packs.plan(w.live.list, { packs: [], near }).all.keys()], [w.live.list.app[0].hash, ...w.live.list.areas[0].parts.map((p) => p.hash)]);
  w.live.list.areas = w.live.list.areas.slice(0, 1);
  w.live.files.set('packs/index.json', Buffer.from(JSON.stringify(w.live.list)));
  await w.install({ packs: [], near });
  await w.open();
  assert.equal(await w.get('data/areas/near.json.gz'), 'near a');
  assert.equal(await w.get('records/routes/near-walk.json.gz'), 'line near');
  assert.equal(await w.get('data/areas/far.json'), null, 'not kept, so the network answers');
  // New spots there: the new part is fetched once. The lines did not change.
  w.live = more('2', files('b'));
  await w.open();
  w.asked.length = 0;
  assert.equal(await w.get('data/areas/near.json'), 'near b');
  assert.equal(await w.get('data/areas/near.json'), 'near b');
  assert.equal(await w.get('records/routes/near-walk.json'), 'line near');
  assert.equal(await w.get('data/areas/far.json'), null);
  assert.deepEqual(w.asked, [`packs/${w.live.list.areas[0].parts[0].hash}.bin`]);
});

/** The live site refuses `n` requests for parts, as GitHub Pages does after too many (HTTP 429). */
function refuse(w, n) {
  const real = globalThis.fetch;
  const seen = { asked: 0, refused: 0 };
  globalThis.fetch = async (input) => {
    if (!String(input.url ?? input).split('?')[0].endsWith('.bin')) return real(input);
    seen.asked++;
    if (seen.refused >= n) return real(input);
    seen.refused++;
    return new Response('', { status: 429 });
  };
  return seen;
}

test('told to slow down, a download waits and finishes by itself', async (t) => {
  const w = setup(t, first());
  const seen = refuse(w, 6);
  const waits = [];
  const began = Date.now();
  await packs.download(w.live.list, { packs: ['NSW'], photos: true }, { busyWait: [30, 30, 30], onWait: (wait) => waits.push(wait) });
  assert.deepEqual(packs.readPack().packs, ['NSW']);
  assert.equal(seen.refused, 6);
  assert.ok(Date.now() - began >= 30);
  assert.equal(waits[0].asked, true);
  assert.ok(waits[0].until > began);
  assert.equal(waits.at(-1), null);
  // Refused for good, it ends, says why, and can still be cancelled while it waits.
  await packs.removePacks();
  refuse(w, Infinity);
  await assert.rejects(packs.download(w.live.list, { packs: ['NSW'], photos: true }, { busyWait: [5, 5] }), (err) => err.busy === true);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(packs.download(w.live.list, { packs: ['NSW'], photos: true }, { busyWait: [60000], signal: ctl.signal }), { name: 'AbortError' });
});

test('told to slow down while the app opens, the phone keeps to one version of the app', async (t) => {
  const w = setup(t, first());
  await w.install();
  w.live = site('2', { app: { 'index.html': 'page 2', 'src/main.js': 'main 2' }, spots: { 'data/spots.json': '["b"]' } });
  const seen = refuse(w, Infinity);
  assert.equal(await w.open(), 'page 1');
  assert.equal(await w.get('data/spots.json'), '["a","b"]');
  assert.equal(await w.get('src/main.js?v=1'), 'main 1');
  assert.equal(await w.get('src/main.js?v=2'), null);
  assert.ok(seen.asked <= 2, 'once refused, it stops asking for a while');
  const last = async (path, mode) => (await w.worker.lastResort({ url: SITE + path, mode }))?.text() ?? null;
  assert.equal(await last('', 'navigate'), 'page 1');
  assert.equal(await last('data/spots.json', 'cors'), '["a","b"]');
});

test('photos moved to other parts are put together on the phone, and only a new or changed one is fetched', async (t) => {
  const [a, b, c] = ['frog', 'gecko', 'python'].map((x) => Buffer.from(`${x} \u0000\u00ff`, 'latin1'));
  const w = setup(t, site('1', { app: { 'index.html': 'one' } }, {}, { one: { 'photo/1': a, 'photo/2': b }, two: { 'photo/3': c } }));
  await w.install();
  // Regrouped, as when an animal turns up in one more state: nothing to download.
  w.live = site('2', { app: { 'index.html': 'one' } }, {}, { one: { 'photo/2': b }, two: { 'photo/1': a, 'photo/3': c } });
  assert.equal(packs.plan(w.live.list, packs.readKept(), await packs.heldParts()).bytes, 0);
  w.asked.length = 0;
  await w.install();
  assert.deepEqual(w.asked, ['packs/index.json']);
  for (const { hash } of w.live.list.packs.NSW.photos) {
    const kept = await (await (await w.caches.open(packs.PACK_CACHE)).match(packs.PART + hash)).arrayBuffer();
    assert.deepEqual(Buffer.from(kept), w.live.files.get(`packs/${hash}.bin`));
  }
  assert.equal([...await packs.heldParts()].filter((x) => !x.startsWith('photo/')).length, 3, 'the old parts are cleared');
  w.online = false;
  assert.equal(await w.get('photo/1'), a.toString());
  w.online = true;
  // One new photo: only the part it is in. One redone under the same number: noticed, and fetched.
  w.live = site('3', { app: { 'index.html': 'one' } }, {}, { one: { 'photo/2': b, 'photo/4': a }, two: { 'photo/1': c, 'photo/3': c } });
  w.asked.length = 0;
  await w.install();
  assert.deepEqual(w.asked.slice(1).sort(), w.live.list.packs.NSW.photos.map((p) => `packs/${p.hash}.bin`).sort());
  w.online = false;
  assert.equal(await w.get('photo/1'), c.toString());
});

test('a download someone asked for keeps trying for as long as it is refused, and at once on another network', async (t) => {
  const w = setup(t, first());
  const seen = refuse(w, 12);
  await packs.download(w.live.list, { packs: ['NSW'], photos: true }, { busyWait: [1, 2], patient: true });
  assert.equal(seen.refused, 12);
  assert.deepEqual(packs.readPack().packs, ['NSW']);
  await packs.removePacks();
  refuse(w, 1);
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  globalThis.window = new EventTarget();
  t.after(() => { if (had) Object.defineProperty(globalThis, 'window', had); else delete globalThis.window; });
  const began = Date.now();
  await packs.download(w.live.list, { packs: ['NSW'], photos: true }, { busyWait: [60000], patient: true, onWait: (wait) => { if (wait) setTimeout(() => window.dispatchEvent(new Event('online')), 20); } });
  assert.ok(Date.now() - began < 30000);
});

test('a request that hangs is given up and asked for again', async (t) => {
  const w = setup(t, first());
  const real = globalThis.fetch;
  const hung = { before: 0, half: 0 };
  globalThis.fetch = async (input, o) => {
    if (!String(input).endsWith('.bin')) return real(input);
    const never = new Promise((_, reject) => { o.signal.addEventListener('abort', () => reject(o.signal.reason)); });
    if (!hung.before) { hung.before++; return never; } // no answer at all
    if (!hung.half) { hung.half++; return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3)); never.catch((err) => c.error(err)); } })); }
    return real(input);
  };
  await packs.download(w.live.list, { packs: ['NSW'], photos: true }, { retryWait: 0, stuck: 50 });
  assert.deepEqual(hung, { before: 1, half: 1 });
  assert.deepEqual(packs.readPack().packs, ['NSW']);
});
