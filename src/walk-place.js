// What was around a walk: habitat, rock, and how far to the nearest mapped
// creek and road, for each find and for the ground covered without a find
// (a pattern in finds alone may only show where Lucas goes).
//
// Habitat and rock come from the app's own files. Creeks and roads are asked
// of NSW Spatial Services for a rounded box around the walk, never for an exact
// find. Results are kept with the log on the phone.
import { containsPoint, loadRock, rockAt } from './rock.js';
import { tilesFor } from './tiles.js';
import { covered, findPoints, metresToPath, pathMetres } from './walk-core.js';

const NSW = 'https://portal.spatial.nsw.gov.au/server/rest/services/';
const GRID = 0.01; // box edges snap to about 1 km
const PAD = 0.004; // at least 400 m of map beyond the walk
const MAX_SPAN = 0.16; // about 17 km: longer cruises skip creek and road distances
const STEP_M = 40;
const MAX_SAMPLES = 300;

const files = new Map();
function getJson(url) {
  if (!files.has(url)) {
    const p = fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url}: HTTP ${r.status}`))));
    p.catch(() => files.delete(url));
    files.set(url, p);
  }
  return files.get(url);
}

/** Points every `step` metres along a path. */
export function samplePath(path, step = STEP_M) {
  const out = path.length ? [path[0].slice(0, 2)] : [];
  let left = step;
  for (let i = 1; i < path.length; i++) {
    const len = pathMetres([path[i - 1], path[i]]);
    let d = left;
    for (; d <= len; d += step) {
      const f = d / len;
      out.push([path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f]);
    }
    left = d - len;
  }
  return out;
}

/** Rounded box around points, or null when there are none or it is too long. */
export function lookupBox(points) {
  if (!points.length) return null;
  const lat = points.map((p) => p[0]);
  const lng = points.map((p) => p[1]);
  const down = (x) => Math.floor((x - PAD) / GRID) * GRID;
  const up = (x) => Math.ceil((x + PAD) / GRID) * GRID;
  if (Math.max(...lat) - Math.min(...lat) > MAX_SPAN || Math.max(...lng) - Math.min(...lng) > MAX_SPAN) return null;
  return [down(Math.min(...lng)), down(Math.min(...lat)), up(Math.max(...lng)), up(Math.max(...lat))].map((x) => Number(x.toFixed(3)));
}

function queryUrl(layer, box, where) {
  const q = new URLSearchParams({ where, geometry: box.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'objectid', returnGeometry: 'true', geometryPrecision: '6', f: 'geojson' });
  return `${NSW}${layer}/query?${q}`;
}
/** GeoJSON features as [[lat, lng]] lines (polygon rings count as their edge). */
export function linesOf(fc) {
  const out = [];
  for (const f of fc?.features || []) {
    const g = f.geometry;
    if (!g) continue;
    const parts = { LineString: [g.coordinates], MultiLineString: g.coordinates, Polygon: g.coordinates, MultiPolygon: g.coordinates?.flat() }[g.type] || [];
    for (const p of parts) out.push(p.map(([x, y]) => [y, x]));
  }
  return out;
}
async function mapLines(box) {
  const get = async (layer, where) => {
    const fc = await getJson(queryUrl(layer, box, where));
    // An error, or a list cut short, would make a creek look further away than it is.
    if (!Array.isArray(fc.features) || fc.exceededTransferLimit || fc.properties?.exceededTransferLimit) throw new Error('map lines incomplete');
    return fc;
  };
  const water = Promise.all([get('NSW_Water_Theme/MapServer/5', 'classsubtype=1'), get('NSW_Water_Theme/MapServer/6', '1=1')])
    .then(([lines, areas]) => ({ lines: [...linesOf(lines), ...linesOf(areas)], areas: areas.features }));
  // Function hierarchy 1 to 7 is roads; 8 and 9 are fire trails and paths.
  const roads = get('NSW_Transport_Theme/MapServer/5', 'functionhierarchy<=7').then(linesOf);
  const [w, r] = await Promise.allSettled([water, roads]);
  return { water: w.status === 'fulfilled' ? w.value : null, roads: r.status === 'fulfilled' ? r.value : null };
}

// The box is only complete to its padding, so further than this reads as "over".
export const FAR_M = 400;
function nearest(p, lines) {
  if (!lines) return null;
  let best = Infinity;
  for (const l of lines) {
    const d = metresToPath(p, l);
    if (d < best) best = d;
  }
  return Math.min(FAR_M, Math.round(best));
}

/** Habitat reader over the app's vegetation tiles. */
async function habitatReader(points, dir) {
  const index = await getJson(`${dir}/index.json`);
  const have = new Set(index.tiles);
  const keyOf = ([lat, lng]) => tilesFor({ west: lng, east: lng, north: lat, south: lat })[0];
  const keys = [...new Set(points.map(keyOf))].filter((k) => have.has(k));
  const tiles = new Map(await Promise.all(keys.map(async (k) => [k, await getJson(`${dir}/zones/${k}.json`)])));
  const zone = (p) => tiles.get(keyOf(p))?.features.find((f) => containsPoint(f.geometry, p[1], p[0]))?.properties.z ?? null;
  const community = async (p) => {
    const k = keyOf(p);
    if (!tiles.has(k)) return null;
    const fc = await getJson(`${dir}/communities/${k}.json`).catch(() => null);
    const f = fc?.features.find((x) => containsPoint(x.geometry, p[1], p[0]));
    return f ? index.communities[f.properties.c] ?? null : null;
  };
  return { zone, community };
}

const share = (xs, n) => {
  const c = {};
  for (const x of xs) c[x ?? 'none'] = (c[x ?? 'none'] || 0) + 1;
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Math.round((v / n) * 100)]));
};
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** Which positions a lookup was for, so a redrawn route is looked up again. */
export function placeKey(log) {
  const runs = covered(log);
  return `${runs.length}:${runs.reduce((n, r) => n + r.path.length, 0)}:${Math.round(runs.reduce((m, r) => m + pathMetres(r.path), 0))}:${findPoints(log).map((p) => `${p.speciesId}${p.lat.toFixed(5)}${p.lng.toFixed(5)}`).join()}`;
}

/**
 * Look up a walk's surroundings. Returns null with nothing to place. `part`
 * is true when some of it could not be reached and is worth another try.
 */
export async function lookupPlace(log, dir = 'data/habitat', rockUrl = undefined) {
  const finds = findPoints(log);
  const runs = covered(log);
  if (!finds.length && !runs.length) return null;
  // The searched ground is what was walked; a pure cruise uses the drive.
  const walked = runs.some((r) => r.mode === 'walk') ? runs.filter((r) => r.mode === 'walk') : runs;
  const metres = walked.reduce((m, r) => m + pathMetres(r.path), 0);
  const step = Math.max(STEP_M, metres / MAX_SAMPLES);
  const ground = walked.flatMap((r) => samplePath(r.path, step));
  const all = [...finds.map((f) => [f.lat, f.lng]), ...ground];
  const box = lookupBox(all);
  const [habitat, rocks, lines] = await Promise.all([
    habitatReader(all, dir).catch(() => null),
    loadRock(rockUrl),
    box ? mapLines(box) : { water: null, roads: null }
  ]);
  const creek = (p) => (lines.water ? (lines.water.areas.some((f) => f.geometry && containsPoint(f.geometry, p[1], p[0])) ? 0 : nearest(p, lines.water.lines)) : null);
  const about = async (p) => ({
    zone: habitat ? habitat.zone(p) : undefined, community: habitat ? await habitat.community(p) : null,
    rock: rockAt(rocks, p[1], p[0]), creekM: creek(p), roadM: nearest(p, lines.roads)
  });
  const out = {
    key: placeKey(log), checkedAt: new Date().toISOString(),
    part: !habitat || Boolean(box && (!lines.water || !lines.roads)),
    finds: await Promise.all(finds.map(async (f) => ({ speciesId: f.speciesId, how: f.how, at: f.at, via: f.via, ...(await about([f.lat, f.lng])) })))
  };
  if (ground.length > 1) {
    const creeks = lines.water ? ground.map(creek) : null;
    const roads = lines.roads ? ground.map((p) => nearest(p, lines.roads)) : null;
    if (habitat) out.mix = share(ground.map(habitat.zone), ground.length);
    out.rock = share(ground.map((p) => rockAt(rocks, p[1], p[0])), ground.length);
    out.samples = ground.length;
    if (creeks) { out.creekMed = median(creeks); out.creekNear = Math.round((creeks.filter((d) => d <= 50).length / creeks.length) * 100); }
    if (roads) { out.roadMed = median(roads); out.roadNear = Math.round((roads.filter((d) => d <= 50).length / roads.length) * 100); }
  }
  return out;
}

/** "35 m", "over 400 m", rounded to suit how rough the position is. */
export function distText(m, via = 'gps') {
  if (m === null || m === undefined) return null;
  if (m >= FAR_M) return `over ${FAR_M} m`;
  const to = via === 'gps' ? 5 : 20;
  return m < to ? `under ${to} m` : `about ${Math.round(m / to) * to} m`;
}
