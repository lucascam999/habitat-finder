// Make the packs a phone can download, one per state, from a built site.
//
//   node scripts/packs/build.mjs <site-dir> <version> [--photos <dir>] [--map <dir>] [--sample]
//
// --map: our own background map, as scripts/own-map/bundle.mjs leaves it. Its files are
// the live map and the download in one, so the site holds each only once.
// --sample: the site has only the repo's own map, a piece of Sydney (the checks
// on GitHub), so a state with no map in it is fine. Never used for the live site.
//
// Writes <site-dir>/packs: index.json (the list, asked for each time the app
// opens) and one file per part, named by its contents. A deploy that changes one
// spot therefore changes a few small parts, and a phone fetches only those.
//
// A state gets a pack once its first pass is done (`filled` in src/states.js).
// Every pack comes with the app and the lists it starts with, which cover every
// state. The state's own part is its spots, habitat map, trails and photos. Detailed
// habitat is kept around spots, not for the whole state: all of NSW is about
// four times the size.
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { AREA_SETS, INDEX, areaFile } from '../../src/areas.js';
import { DATASETS } from '../../src/data.js';
import { PARK_SPECIES } from '../../src/found-here.js';
import { optionBounds } from '../../src/route-lines.js';
import { SEARCH_FILE } from '../../src/spot-search.js';
import { unpackSpots } from '../../src/spot-index.js';
import { STATES } from '../../src/states.js';
import { tilesFor } from '../../src/tiles.js';
import { squareOf } from '../../src/habitat-detail.js';
import { isPacked } from '../../src/habitat-tile.js';
import { readIndex } from '../../src/own-map-tile.js';
import { FORMAT, makePart, packGeo } from './format.mjs';

const PAD = 0.01; // about 1 km of detailed habitat past each walk: a judgement call
const PHOTO_GROUPS = 8; // for each set of states that share species, so a change fetches a few again, not all
/** The checked lists a phone asks for whole. The rest come by area (src/areas.js). */
export const WHOLE = DATASETS.filter((d) => !AREA_SETS.includes(d)).map((d) => `data/${d}.json`);
// App files and data a phone asks for besides those.
const APP = ['index.html', 'manifest.webmanifest', 'icons', 'src', 'schemas', 'vendor'];
export const EXTRA = [INDEX, SEARCH_FILE, PARK_SPECIES, 'data/streams.json', 'data/geology/rock.json', 'data/habitat/index.json', 'data/habitat/bushland.json', 'data/trails/index.json', 'data/map/index.json', 'data/range-maps.json'];

const json = async (file) => JSON.parse(await readFile(file, 'utf8'));
/** The app's page, saying its many small files are zipped (src/packed.js). */
export function zippedPage(html) {
  if (!html.includes('<html ')) throw new Error('index.html has no <html> tag to mark');
  return html.replace('<html ', '<html data-packed="gz" ');
}
/** The same group for the same id every time, whatever else is added. */
const groupOf = (id, n) => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % n; };

async function walk(dir) {
  const out = [];
  for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const file = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(file)); else out.push(file);
  }
  return out;
}

/** [west, south, east, north] of a map tile. */
function tileBox(key, zoom) {
  const [x, y] = key.split('_').map(Number);
  const n = 2 ** zoom;
  const lat = (t) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) * 180) / Math.PI;
  return [(x / n) * 360 - 180, lat(y + 1), ((x + 1) / n) * 360 - 180, lat(y)];
}

function insideRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** [west, south, east, north] around a state, worked out once. */
const extents = new WeakMap();
function extentOf(shape, polygons) {
  if (!extents.has(shape)) {
    const e = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of polygons.flatMap((p) => p[0])) { e[0] = Math.min(e[0], x); e[1] = Math.min(e[1], y); e[2] = Math.max(e[2], x); e[3] = Math.max(e[3], y); }
    extents.set(shape, e);
  }
  return extents.get(shape);
}
/** Does a state's outline touch a box? Border corners inside it, or any of a grid of its points inside the state. */
export function touches(shape, [w, s, e, n]) {
  const polygons = shape.type === 'MultiPolygon' ? shape.coordinates : [shape.coordinates];
  const [west, south, east, north] = extentOf(shape, polygons);
  if (e < west || w > east || n < south || s > north) return false;
  const inBox = ([x, y]) => x >= w && x <= e && y >= s && y <= n;
  if (polygons.some((p) => p.some((r) => r.some(inBox)))) return true;
  const steps = [0, 0.25, 0.5, 0.75, 1];
  return steps.some((a) => steps.some((b) => polygons.some((p) => {
    const [x, y] = [w + (e - w) * a, s + (n - s) * b];
    return insideRing(p[0], x, y) && !p.slice(1).some((r) => insideRing(r, x, y));
  })));
}

/** Tiles around a spot, its parking and each of its walks. */
export function spotTiles(spot, route) {
  const boxes = [spot.location, spot.parking].filter((p) => p?.lat != null).map((p) => [[p.lat, p.lng], [p.lat, p.lng]]);
  for (const o of route?.options || []) { const b = optionBounds(o); if (b) boxes.push(b); }
  return new Set(boxes.flatMap(([[s, w], [n, e]]) => tilesFor({ west: w - PAD, east: e + PAD, north: n + PAD, south: s - PAD })));
}

/** Species of a state: anything recorded in it, and the lookalikes shown beside them. */
export function stateSpecies(shape, ranges, lookalikes, step = 0.2) {
  const seen = new Map(); // many species share a square, and a border has thousands of corners
  const inState = ([lat, lng]) => {
    const key = `${lat},${lng}`;
    if (!seen.has(key)) seen.set(key, touches(shape, [lng, lat, lng + step, lat + step]));
    return seen.get(key);
  };
  const out = new Set(ranges.filter((r) => r.squares.some(inState)).map((r) => r.id));
  const pairs = lookalikes.map(({ a, b }) => [a.speciesId, b.speciesId]).filter((pair) => pair.some((id) => out.has(id)));
  for (const id of pairs.flat()) out.add(id);
  return out;
}

/**
 * `zipped`: scripts/slim.mjs zips this site next, so the phone's copy of the page must say so like the live one does. Without
 * it a phone asks for plain names the website doesn't have, and every walk newer than its download has no line (1 Jan 2027).
 * @param {{ site: string, version: string, photos?: string, map?: string, states?: string[], out?: string, zipped?: boolean }} o
 * @returns {Promise<object>} The list that was written.
 */
export async function build({ site, version, photos, map, states, out = join(site, 'packs'), zipped = false }) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const at = (path) => join(site, path);
  const missing = [];
  let plain = 0;

  /** A site file as pack files are read: unzipped, tiles made small. */
  async function load(path, geo = false) {
    let body;
    if (existsSync(at(path))) body = await readFile(at(path));
    else if (existsSync(at(`${path}.gz`))) body = gunzipSync(await readFile(at(`${path}.gz`)));
    else { missing.push(path); return null; }
    if (geo) {
      const small = isPacked(body) ? body : packGeo(JSON.parse(body));
      if (small) return { path, body: small, how: 'geo' };
      plain++;
    }
    return { path, body, how: 'gz' };
  }
  /** Put a changed file back the way it was found. */
  const save = (path, body) => (existsSync(at(path)) ? writeFile(at(path), body) : writeFile(at(`${path}.gz`), gzipSync(body, { level: 9 })));
  async function part(id, files) {
    const good = files.filter(Boolean);
    if (!good.length) return null;
    const { hash, bytes } = makePart(good);
    await writeFile(join(out, `${hash}.bin`), bytes);
    const front = 4 + bytes.readUInt32LE(0);
    const where = {}; // path -> [start, bytes]
    let start = front;
    for (const [path, , length] of JSON.parse(bytes.subarray(4, front).toString())) { where[path] = [start, length]; start += length; }
    return { id, hash, size: bytes.length, front, where, files: good.map((f) => f.path) };
  }
  const slim = ({ hash, size }) => ({ hash, size });
  const loadAll = (paths, geo) => Promise.all(paths.map((p) => load(p, geo)));

  // Our own background map: every part as it is, and its list where the app looks for it.
  const mapParts = [];
  if (map) {
    const list = await json(join(map, 'index.json'));
    if (readIndex(list).empty) throw new Error('the background map has nothing in it');
    for (const [name, x, y, hash, size] of list.parts) {
      await copyFile(join(map, `${hash}.bin`), join(out, `${hash}.bin`));
      // A part covers 16 by 16 tiles; the furthest zooms are one part for the whole country.
      const level = Number(name.slice(1));
      mapParts.push({ kind: name[0], hash, size, box: tileBox(`${x}_${y}`, level <= 6 ? 0 : level - 4) });
    }
    await mkdir(at('data/map'), { recursive: true });
    await writeFile(at('data/map/index.json'), JSON.stringify(list));
  }

  const { spots } = await json(at('data/spots.json'));
  const areaOf = new Map(unpackSpots(await json(at(INDEX))).map((s) => [s.id, s.light.area]));
  const routes = new Map((await json(at('data/routes-light.json'))).routes.map((r) => [r.id, r]));
  const habitat = await json(at('data/habitat/index.json'));
  const inPack = ([k, state]) => !state.packWith && (states ? states.includes(k) : state.filled);
  // A state that comes with another (`packWith`: the ACT with NSW) is part of it.
  const codesOf = (k) => [k, ...Object.keys(STATES).filter((c) => STATES[c].packWith === k)];
  const spotsOf = (k) => { const codes = codesOf(k); return spots.filter((x) => codes.includes(x.state ?? 'NSW')); };

  // Every habitat detail around spots, one part for each square. The live map reads
  // its tiles out of the same parts (src/habitat-detail.js), so the site holds each
  // tile once: scripts/slim.mjs takes out the single files.
  const detail = new Map(); // square -> its part
  const have = { zones: new Set(habitat.tiles), communities: new Set(habitat.tiles), private: new Set(habitat.privateTiles) };
  const tilesOf = (k) => new Set(spotsOf(k).flatMap((s) => [...spotTiles(s, routes.get(s.id))]));
  const bySquare = new Map();
  for (const k of [...new Set(Object.entries(STATES).filter(inPack).flatMap(([k]) => [...tilesOf(k)]))].sort()) {
    const files = Object.keys(have).filter((kind) => have[kind].has(k)).map((kind) => `data/habitat/${kind}/${k}.json`);
    if (files.length) bySquare.set(squareOf(k), [...(bySquare.get(squareOf(k)) || []), ...files]);
  }
  for (const [square, files] of bySquare) detail.set(square, await part(`habitat-${square}`, await loadAll(files, true)));
  const HABITAT = 'data/habitat/index.json';
  const habitatIndex = { ...habitat, parts: Object.fromEntries([...detail].filter(([, p]) => p).map(([square, p]) => [square, [p.hash, p.front]])) };
  await writeFile(join(out, 'habitat.json'), JSON.stringify(habitatIndex));

  // The app and everything it starts with.
  const app = [];
  const code = [];
  for (const p of APP) code.push(...(/\./.test(p) ? [p] : (await walk(at(p))).map((f) => relative(site, f))));
  const appFiles = await loadAll(code);
  if (zipped) for (const f of appFiles) if (f?.path === 'index.html') f.body = Buffer.from(zippedPage(f.body.toString()));
  app.push(await part('app', appFiles));
  for (const p of [...WHOLE, ...EXTRA]) app.push(await part(p, [p === HABITAT ? { path: p, body: Buffer.from(JSON.stringify(habitatIndex)), how: 'gz' } : await load(p)]));
  // Every area's spots, then its route lines (which change far less often), so any
  // spot page there opens with no signal. A phone keeps the areas near where it is
  // used (src/packs.js), and a state brings all of its own.
  const areas = [];
  const inArea = Map.groupBy(spots, (s) => areaOf.get(s.id));
  for (const [id, own] of [...inArea].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const middle = (k) => Number((own.reduce((n, s) => n + s.location[k], 0) / own.length).toFixed(2));
    const lines = own.filter((s) => routes.has(s.id)).map((s) => `records/routes/${s.id}.json`).sort();
    const held = await part(`lines-${id}`, await loadAll(lines));
    // The area's list says where each line is in that part, so a spot's is read with one request (src/route-lines.js).
    const area = await load(areaFile(id));
    if (area && held) {
      const at = Object.fromEntries(Object.entries(held.where).map(([path, place]) => [path.slice('records/routes/'.length, -'.json'.length), place]));
      area.body = Buffer.from(JSON.stringify({ ...JSON.parse(area.body), lines: { hash: held.hash, at } }));
      await save(areaFile(id), area.body);
    }
    const made = [await part(`area-${id}`, [area]), held];
    areas.push({ id, at: [middle('lat'), middle('lng')], parts: made.filter(Boolean).map(slim) });
  }
  // The red species heatmaps are a quarter of the size of all that, and the app opens
  // without them, so they come with a state. Every state names the same one part.
  const heatFiles = existsSync(at('data/heat')) ? (await walk(at('data/heat'))).map((f) => relative(site, f)) : [];
  const heat = await part('heat', await loadAll(heatFiles));
  // When each spot is at its best (src/spot-best.js), read only when that screen opens: the same way.
  const bestFiles = existsSync(at('data/spot-best')) ? (await walk(at('data/spot-best'))).map((f) => relative(site, f)) : [];
  const best = await part('spot-best', await loadAll(bestFiles));

  // Each state's own.
  const trails = await json(at('data/trails/index.json'));
  const ranges = (await json(at('data/species-ranges.json'))).ranges;
  const lookalikes = (await json(at('data/lookalikes.json'))).pairs;
  const idPhotos = (await json(at('data/species-photos.json'))).photos;
  const regions = (await json(at('data/explore-regions.json'))).regions;
  const borders = (await json(new URL('../states/borders.json', import.meta.url))).states;
  // An animal's photos are in one part however many states it lives in, so the site
  // holds them once and a second state fetches only what is new to the phone.
  const livesIn = new Map(); // species id -> the states with it, whether or not they are filled yet
  if (photos) for (const k of Object.keys(STATES)) if (!STATES[k].packWith) for (const id of codesOf(k).flatMap((c) => [...stateSpecies(borders[c], ranges, lookalikes)])) livesIn.set(id, (livesIn.get(id) ?? new Set()).add(k));
  const photoParts = new Map(); // made once, by name
  const photosIn = {};
  const packs = {};
  for (const [code_, state] of Object.entries(STATES)) {
    if (!inPack([code_, state])) continue;
    const codes = codesOf(code_);
    const covers = (x) => codes.includes(x.state ?? 'NSW');
    const mine = spotsOf(code_);
    const shapes = codes.map((k) => borders[k]);
    const inState = (keys, zoom) => (keys || []).filter((k) => shapes.some((shape) => touches(shape, tileBox(k, zoom))));
    const parts = [heat, best];
    const ownAreas = new Set(mine.map((s) => areaOf.get(s.id)));

    // The whole state zoomed out, by the big squares.
    const far = [...inState(habitat.bushlandTiles, habitat.bushlandZoom).map((k) => `data/habitat/bushland/${k}.json`)];
    parts.push(await part('bushland', await loadAll(far, true)));
    const wide = new Map();
    for (const k of inState(habitat.overviewTiles, habitat.overviewZoom)) {
      const square = k.split('_').map((v) => v >> (habitat.overviewZoom - 7)).join('_');
      wide.set(square, [...(wide.get(square) || []), `data/habitat/overview/${k}.json`]);
    }
    for (const [square, files] of [...wide].sort()) parts.push(await part(`overview-${square}`, await loadAll(files, true)));

    // Every detail around its spots.
    for (const square of new Set([...tilesOf(code_)].map((k) => squareOf(k)))) parts.push(detail.get(square) ?? null);
    parts.push(await part('trails', await loadAll(inState(trails.tiles, 12).map((k) => `data/trails/${k}.json`))));

    // Photos, if the small copies were made (scripts/packs/photos.py).
    const pics = [];
    if (photos) {
      const read = async (path, dir, name) => {
        for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
          const file = join(photos, dir, `${name}.${ext}`);
          if (existsSync(file)) return { path, body: await readFile(file), how: 'raw' };
        }
        missing.push(path);
        return null;
      };
      const groups = new Map();
      for (const s of idPhotos) {
        if (!livesIn.get(s.id)?.has(code_)) continue;
        const name = `id-photos-${[...livesIn.get(s.id)].sort().join('-')}-${groupOf(s.id, PHOTO_GROUPS)}`;
        groups.set(name, [...(groups.get(name) ?? []), ...s.photos]);
      }
      for (const [name, list] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (!photoParts.has(name)) photoParts.set(name, await part(name, await Promise.all(list.map((p) => read(`photo/${p.photoId}`, 'id', p.photoId)))));
        const made = photoParts.get(name);
        pics.push(made);
        // What is in it, so a phone with all of them puts it together itself (src/packs.js).
        if (made) photosIn[made.hash] = made.files.map((path) => path.slice('photo/'.length));
      }
      for (const r of regions.filter(covers)) {
        pics.push(await part(`explore-${r.id}`, await Promise.all(r.photos.map((p) => read(`data/explore/${p.file}`, 'explore', p.file.replace(/\.\w+$/, ''))))));
      }
    }
    // The background map comes with every state. Hill shape and height lines are the
    // bigger half of it, so they are extras to pick, like the photos (Lucas, 28 Dec 2026).
    const ground = (kind) => mapParts.filter((p) => p.kind === kind && shapes.some((shape) => touches(shape, p.box))).map(slim);
    packs[code_] = { name: state.packName ?? state.name, spots: mine.length, parts: [...parts.filter(Boolean).map(slim), ...areas.filter((a) => ownAreas.has(a.id)).flatMap((a) => a.parts), ...ground('m'), ...ground('t')], photos: pics.filter(Boolean).map(slim), shade: ground('s'), lines: ground('c') };
  }

  const list = { format: FORMAT, v: version, app: app.filter(Boolean).map(({ id, hash, size, files }) => ({ id, hash, size, files })), areas, packs, photos: photosIn };
  await writeFile(join(out, 'index.json'), JSON.stringify(list));
  if (plain) console.warn(`${plain} habitat tiles did not pack exactly, so they are only zipped`);
  if (missing.length) console.warn(`${missing.length} files not found, left out: ${missing.slice(0, 5).join(', ')}`);
  return list;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [site, version] = process.argv.slice(2);
  const option = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const list = await build({ site, version, photos: option('--photos'), map: option('--map'), zipped: true });
  const mb = (xs) => `${(xs.reduce((n, x) => n + x.size, 0) / 1e6).toFixed(1)} MB`;
  console.log(`app and lists: ${mb(list.app)} in ${list.app.length} parts; ${list.areas.length} areas: ${mb(list.areas.flatMap((a) => a.parts))}`);
  for (const [k, pack] of Object.entries(list.packs)) console.log(`${k}: ${pack.spots} spots, map ${mb(pack.parts)} in ${pack.parts.length} parts, photos ${mb(pack.photos)} in ${pack.photos.length} parts, hill shape ${mb(pack.shade)}, height lines ${mb(pack.lines)}`);
  // Nothing but photos may be missing: the live site without its habitat map is not worth downloading.
  if (!process.argv.includes('--sample') && Object.values(list.packs).some((x) => x.parts.length < 2 || !x.spots)) { console.error('a pack came out empty'); process.exit(1); }
}
