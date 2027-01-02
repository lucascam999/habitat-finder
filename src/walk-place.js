// What was around a walk: habitat, rock, and how far to the nearest mapped
// creek and road, for each find and for the ground covered without a find
// (a pattern in finds alone may only show where Lucas goes).
//
// Habitat, rock and stream sizes come from the app's own files. Creeks, roads,
// height contours and past fires are asked of NSW Government map services for a
// rounded box around the walk, never for an exact find. Results are kept with the log on the phone.
import { detailTile } from './habitat-detail.js';
import { containsPoint, loadRock, rockAt } from './rock.js';
import { terrain } from './terrain.js';
import { tilesFor } from './tiles.js';
import { metresBetween } from './log-core.js';
import { covered, findPoints, metresToPath, pathMetres } from './walk-core.js';

const NSW = 'https://portal.spatial.nsw.gov.au/server/rest/services/';
const FIRES = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Fire/NPWS_Fire_History/MapServer/0';
const GRID = 0.01; // box edges snap to about 1 km
const PAD = 0.004; // at least 400 m of map beyond the walk
const MAX_SPAN = 0.16; // about 17 km: longer cruises skip creek and road distances
const STEP_M = 40;
const MAX_SAMPLES = 300;
const FINE_SPAN = 0.021; // boxes up to about 2 km use the 2 m contours, longer walks the 10 m ones

const files = new Map();
function getJson(url, get = () => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); })) {
  if (!files.has(url)) {
    const p = get();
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

function queryUrl(layer, box, where, fields = 'objectid', extra = {}) {
  const q = new URLSearchParams({ where, geometry: box.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: fields, returnGeometry: 'true', geometryPrecision: '6', f: 'geojson', ...extra });
  return `${layer.startsWith('http') ? layer : NSW + layer}/query?${q}`;
}
async function getAll(url) {
  const fc = await getJson(url);
  // An error, or a list cut short, would make a creek look further away than it is.
  if (!Array.isArray(fc.features) || fc.exceededTransferLimit || fc.properties?.exceededTransferLimit) throw new Error('map lines incomplete');
  return fc;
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
  const water = Promise.all([
    getAll(queryUrl('NSW_Water_Theme/MapServer/5', box, 'classsubtype=1', 'topoid,hydroname,perenniality')),
    getAll(queryUrl('NSW_Water_Theme/MapServer/6', box, '1=1', 'classsubtype')),
    getJson('data/streams.json').catch(() => null)
  ]).then(([lines, areas, streams]) => ({ lines: [...linesOf(lines), ...linesOf(areas)], areas: areas.features, creeks: creeksOf(lines, streams) }));
  // Function hierarchy 1 to 7 is roads; 8 and 9 are fire trails and paths.
  const roads = getAll(queryUrl('NSW_Transport_Theme/MapServer/5', box, 'functionhierarchy<=7')).then(linesOf);
  const fine = box[2] - box[0] <= FINE_SPAN && box[3] - box[1] <= FINE_SPAN;
  const land = getAll(queryUrl('NSW_Elevation_and_Depth_Theme/MapServer/2', box, fine ? '1=1' : 'MOD(CAST(elevation AS INT),10)=0', 'elevation', { geometryPrecision: '5', maxAllowableOffset: '0.00002' }))
    .then((fc) => terrain(fc.features.flatMap((f) => linesOf({ features: [f] }).map((line) => ({ elevation: f.properties.elevation, line })))));
  const fires = getAll(queryUrl(FIRES, box, '1=1', 'Label,FireYear,FireType', { geometryPrecision: '5', maxAllowableOffset: '0.0001' })).then((fc) => fc.features);
  const got = await Promise.allSettled([water, roads, land, fires]);
  const [w, r, t, f] = got.map((x) => (x.status === 'fulfilled' ? x.value : null));
  return { water: w, roads: r, land: t, fires: f };
}

/** Creek centrelines with their size, name and whether the tide reaches them. */
export function creeksOf(fc, streams) {
  const order = new Map();
  for (const [k, ids] of Object.entries(streams?.order || {})) for (const id of ids) order.set(id, Number(k));
  const unknown = new Set(streams?.unknown || []);
  const tidal = new Set(streams?.tidal || []);
  // Smaller creeks than the file knows are first order, but only inside its box.
  const inBox = ([lat, lng]) => streams && lng > streams.box[0] && lat > streams.box[1] && lng < streams.box[2] && lat < streams.box[3];
  return fc.features.flatMap((f) => linesOf({ features: [f] }).map((line) => {
    const { topoid: id, hydroname, perenniality } = f.properties || {};
    const known = line.length && inBox(line[0]) && id !== undefined;
    return {
      line, order: known && !unknown.has(id) ? order.get(id) ?? 1 : null, kind: known ? (tidal.has(id) ? 'tidal' : 'fresh') : null,
      name: hydroname ? hydroname.toLowerCase().replace(/(^|[\s'-])\S/g, (c) => c.toUpperCase()) : null, flows: { 1: 'all year', 2: 'on and off', 3: 'rarely' }[perenniality] ?? null
    };
  }));
}

/** The last fire mapped over a point in a national park, and how many. */
export function fireAt(fires, p) {
  if (!fires) return undefined;
  const hit = fires.filter((f) => f.geometry && containsPoint(f.geometry, p[1], p[0])).sort((a, b) => b.properties.FireYear - a.properties.FireYear);
  return hit.length ? { last: hit[0].properties.Label, count: hit.length } : null;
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

// The habitat map leaves a gap along a fire trail or road, and a phone is out by
// 5 to 20 m, so somebody on the trail read as on cleared ground (Mount Banks,
// 2 Jan 2027: 74% of a walk through woodland). The bush at the edge is what was
// searched: the nearest within 30 m counts. The distance is a judgement call.
const TRACK_EDGE_M = [0, 10, 20, 30];
/** The nearest point to `p` with habitat mapped on it, within 30 m, or null. */
export function besideTrack([lat, lng], zoneAt) {
  for (const m of TRACK_EDGE_M) {
    for (let i = 0; i < (m ? 12 : 1); i++) {
      const a = (i * Math.PI) / 6;
      const q = [lat + (m * Math.cos(a)) / 111195, lng + (m * Math.sin(a)) / (111195 * Math.cos((lat * Math.PI) / 180))];
      if (zoneAt(q)) return q;
    }
  }
  return null;
}

/** Habitat reader over the app's vegetation tiles. */
async function habitatReader(points, dir) {
  const index = await getJson(`${dir}/index.json`);
  const tile = (kind, k) => getJson(`${dir}/${kind}/${k}.json`, () => detailTile(dir, kind, k, index));
  const have = new Set(index.tiles);
  const keyOf = ([lat, lng]) => tilesFor({ west: lng, east: lng, north: lat, south: lat })[0];
  const keys = [...new Set(points.map(keyOf))].filter((k) => have.has(k));
  const tiles = new Map(await Promise.all(keys.map(async (k) => [k, await tile('zones', k)])));
  const at = (p) => tiles.get(keyOf(p))?.features.find((f) => containsPoint(f.geometry, p[1], p[0]))?.properties.z ?? null;
  const beside = (p) => besideTrack(p, at);
  const zone = (p) => { const q = beside(p); return q && at(q); };
  const community = async (find) => {
    const p = beside(find) ?? find;
    const k = keyOf(p);
    if (!tiles.has(k)) return null;
    const fc = await tile('communities', k).catch(() => null);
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

/** Raise when a lookup learns something new, so older walks are looked up again. 3: plant names could be wrong on 28 Dec 2026 (scripts/habitat/steady.mjs). 4: walks along a fire trail read as cleared ground until 2 Jan 2027. */
export const PLACE_V = 4;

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
    box ? mapLines(box) : { water: null, roads: null, land: null, fires: null }
  ]);
  const creek = (p) => (lines.water ? (lines.water.areas.some((f) => f.geometry && containsPoint(f.geometry, p[1], p[0])) ? 0 : nearest(p, lines.water.lines)) : null);
  // The nearest creek line: its size, fresh or tidal, and how far below the find it runs.
  const creekAt = (p, land) => {
    let best = null;
    for (const c of lines.water?.creeks || []) { const m = metresToPath(p, c.line); if (m < FAR_M && !(best?.m <= m)) best = { m, c }; }
    if (!best) return null;
    const { line, ...c } = best.c;
    const step = samplePath(line, 10).reduce((a, q) => { const m = metresBetween(p, q); return a && a.m <= m ? a : { q, m }; }, null);
    const below = land && step ? lines.land.height(step.q) : null;
    return { ...c, m: Math.round(best.m), above: below === null ? null : Math.max(0, Math.round(land.elevM - below)) };
  };
  const about = async (p) => {
    const land = lines.land?.at(p) ?? null;
    return {
      zone: habitat ? habitat.zone(p) : undefined, community: habitat ? await habitat.community(p) : null,
      rock: rockAt(rocks, p[1], p[0]), creekM: creek(p), roadM: nearest(p, lines.roads),
      land, wallM: lines.land?.wallM(p) ?? null, water: creekAt(p, land), fire: fireAt(lines.fires, p)
    };
  };
  const out = {
    key: placeKey(log), checkedAt: new Date().toISOString(),
    v: PLACE_V, part: !habitat || Boolean(box && (!lines.water || !lines.roads || !lines.land)),
    finds: await Promise.all(finds.map(async (f) => ({ speciesId: f.speciesId, how: f.how, at: f.at, via: f.via, ...(await about([f.lat, f.lng])) })))
  };
  if (ground.length > 1) {
    const creeks = lines.water ? ground.map(creek) : null;
    const roads = lines.roads ? ground.map((p) => nearest(p, lines.roads)) : null;
    if (habitat) out.mix = share(ground.map(habitat.zone), ground.length);
    out.rock = share(ground.map((p) => rockAt(rocks, p[1], p[0])), ground.length);
    out.samples = ground.length;
    if (creeks) { out.creekMed = median(creeks); out.creekNear = Math.round((creeks.filter((d) => d <= 50).length / creeks.length) * 100); }
    if (lines.land) {
      const spots = ground.map((p) => lines.land.at(p)).filter(Boolean);
      if (spots.length) out.land = share(spots.map((x) => x.land), spots.length);
      if (spots.length) out.heights = [Math.min(...spots.map((x) => x.elevM)), Math.max(...spots.map((x) => x.elevM))];
    }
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
