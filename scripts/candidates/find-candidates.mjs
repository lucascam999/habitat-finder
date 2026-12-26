// Candidate finder: finds possible spots from public data, with no AI.
//
// Habitat first (spot-finding-method.md): every named fire trail and walking
// track in the NSW road network is a lead. A track is kept when it is on land
// open at night (an NPWS park whose access record says always open, or mapped
// public bushland), long enough, through good herp habitat (data/habitat
// zones), and starts at a public road. iNaturalist records are counted as
// support only. The best new ones go into data/candidates.json as
// "unverified": a private shortlist, never shown in the app, until a person
// or an AI sweep checks access, hours, parking and cultural sites.
//
// Each run scans the next ring out from home (config.json) and saves how far
// it got in state.json, so weekly runs push outward over time.
//
// Run: node scripts/candidates/find-candidates.mjs [--ring 0-30] [--roads-only] [--dry]

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { km, ringCells, samplePaths, groupTrails, looseEnds, middle, inGeometry, tileOf, habitatMix, score, slug, titleCase, pickSpread, sideSamples, roadScore, longestRun } from './lib.mjs';
import { sync } from '../records/sync.mjs';

sync();

const ROOT = new URL('../../', import.meta.url);
const read = (rel) => JSON.parse(readFileSync(new URL(rel, ROOT), 'utf8'));
const cfg = read('scripts/candidates/config.json');
const STATE = new URL('scripts/candidates/state.json', ROOT);
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { scannedKm: 0, runs: [] };
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const ringArg = args[args.indexOf('--ring') + 1];
const today = new Date().toISOString().slice(0, 10);
const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);

let inner = state.scannedKm;
let outer = inner === 0 ? cfg.firstRingKm : Math.min(cfg.maxKm, inner + cfg.stepKm);
if (args.includes('--ring') && ringArg) [inner, outer] = ringArg.split('-').map(Number);
if (inner >= cfg.maxKm) {
  console.log(`Already scanned to ${cfg.maxKm} km. Raise maxKm in config.json to go further.`);
  process.exit(0);
}

const TRANSPORT = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Transport_Theme/MapServer/5/query';
const ESTATE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/EDP/Estate/MapServer/0/query';
const UA = { 'User-Agent': 'habitat-finder-data/0.1' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 4) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: UA });
      if (res.ok) {
        const j = await res.json();
        if (!j.error) return j;
      }
    } catch { /* retry */ }
    await sleep(2000 * i);
  }
  throw new Error(`failed: ${url}`);
}

const arcgis = (base, p) => getJson(`${base}?${new URLSearchParams({ f: 'json', outSR: '4326', inSR: '4326', ...p })}`);

async function tracksIn(box, where = 'functionhierarchy in (8,9)', thin = null) {
  const out = [];
  let offset = 0;
  for (;;) {
    const j = await arcgis(TRANSPORT, {
      where, ...(thin ? { maxAllowableOffset: String(thin) } : {}), geometry: `${box.west},${box.south},${box.east},${box.north}`,
      geometryType: 'esriGeometryEnvelope', spatialRel: 'esriSpatialRelIntersects',
      outFields: 'roadnamebase,roadnametype,functionhierarchy', returnGeometry: 'true',
      resultOffset: String(offset), resultRecordCount: '1000'
    });
    for (const f of j.features || []) out.push({ name: f.attributes.roadnamebase, type: f.attributes.roadnametype, fh: f.attributes.functionhierarchy, paths: f.geometry.paths });
    if (!j.exceededTransferLimit) return out;
    offset += 1000;
  }
}

/** Every NPWS estate the track passes through (simplified line, POST so long tracks fit). */
async function estatesOn(paths) {
  const thin = paths.map((p) => p.filter((_, i) => i % 5 === 0 || i === p.length - 1));
  const body = new URLSearchParams({ f: 'json', inSR: '4326', geometryType: 'esriGeometryPolyline', geometry: JSON.stringify({ paths: thin, spatialReference: { wkid: 4326 } }), spatialRel: 'esriSpatialRelIntersects', outFields: 'NAME', returnGeometry: 'false' });
  for (let i = 1; i <= 4; i++) {
    try {
      const res = await fetch(ESTATE, { method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      const j = await res.json();
      if (res.ok && !j.error) return [...new Set((j.features || []).map((f) => f.attributes.NAME))];
    } catch { /* retry */ }
    await sleep(2000 * i);
  }
  throw new Error('estate line query failed');
}

async function estateAt(pt) {
  const j = await arcgis(ESTATE, { geometry: `${pt.lng},${pt.lat}`, geometryType: 'esriGeometryPoint', spatialRel: 'esriSpatialRelIntersects', outFields: 'NAME', returnGeometry: 'false' });
  return j.features?.[0]?.attributes?.NAME || null;
}

/** Is there a public road (not a track) within 120 m of the point? */
async function roadNear(pt) {
  const j = await arcgis(TRANSPORT, {
    where: 'functionhierarchy in (3,4,5,6,7)', geometry: `${pt.lng},${pt.lat}`, geometryType: 'esriGeometryPoint',
    distance: '120', units: 'esriSRUnit_Meter', spatialRel: 'esriSpatialRelIntersects', outFields: 'roadnamebase,roadnametype', returnGeometry: 'false'
  });
  const f = j.features?.[0]?.attributes;
  return f ? titleCase(`${f.roadnamebase || ''} ${f.roadnametype || ''}`.trim()) || 'unnamed road' : null;
}

async function inatCount(pt, extra = {}) {
  const p = new URLSearchParams({ lat: pt.lat.toFixed(4), lng: pt.lng.toFixed(4), radius: '1', iconic_taxa: 'Reptilia,Amphibia', quality_grade: 'research', per_page: '0', ...extra });
  const j = await getJson(`https://api.inaturalist.org/v1/observations?${p}`);
  await sleep(1100);
  return j.total_results;
}

// Local data: habitat zone tiles, public bushland, access records, what we already have.
const zoneTiles = new Map();
function zoneAt(pt) {
  const t = tileOf(pt);
  if (!zoneTiles.has(t)) {
    const f = new URL(`data/habitat/zones/${t}.json`, ROOT);
    zoneTiles.set(t, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).features : null);
  }
  const feats = zoneTiles.get(t);
  if (!feats) return 'unmapped';
  return feats.find((f) => inGeometry(pt, f.geometry))?.properties.z || 'none';
}
const bushland = read('data/habitat/bushland.json').features;
const onBushland = (pt) => bushland.some((f) => inGeometry(pt, f.geometry));
const access = read('data/access.json').access;
const cruiseParks = new Set(access.filter((a) => a.npwsPark && a.roadCruiseLegal).map((a) => a.npwsPark));
const openParks = new Map(access.filter((a) => a.npwsPark && a.closure === 'none' && a.nightWalkInLegal).map((a) => [a.npwsPark, a.id]));
// Lucas, 22 Dec: closing hours never rule out a walk if there is physical
// access. Walks in parks that close (or whose hours are not recorded yet) are
// kept with a disclaimer; only private land drops a track.
const accessOfPark = (park) => access.find((a) => a.npwsPark === park && a.closure !== 'vehicle-gate') || access.find((a) => a.npwsPark === park) || null;
function hoursNote(park) {
  const a = accessOfPark(park);
  if (!a) return `${park}: opening hours not recorded yet. Check the NPWS page before going.`;
  if (a.closure === 'none') return null;
  const h = a.hours || {};
  const t = (x) => x?.close ? x.close : '?';
  if (a.closure === 'vehicle-gate') return `${park}: a vehicle gate locks at ${t(h.daylightSaving)} in daylight saving (${t(h.standard)} otherwise). Walking in is legal; park outside the gate.`;
  return `${park} closes at ${t(h.daylightSaving)} in daylight saving (${t(h.standard)} otherwise). NPWS treats entering after close as an offence.`;
}
const spots = read('data/spots.json').spots;
const candFile = read('data/candidates.json');
const taken = [...spots.map((s) => s.location), ...candFile.candidates.map((c) => c.location)];
const rejectRe = new RegExp(cfg.rejectNames.join('|'), 'i');
const noRecord = new Map(); // parks with no access record yet: a job for a person or the AI sweep
const spotRoutes = new Set(spots.map((s) => (s.route?.name || '').toLowerCase()));
const excluded = (pt, kind) => cfg.excludeAreas.find((a) => (!a.appliesTo || a.appliesTo === kind) && pt.lat >= a.south && pt.lat <= a.north && pt.lng >= a.west && pt.lng <= a.east);

console.log(`Scanning ${inner} to ${outer} km from ${cfg.home.name}`);
const cells = ringCells(cfg.home, inner, outer, cfg.cellKm);
const segs = [];
const doTracks = !args.includes('--roads-only');
for (const [i, c] of (doTracks ? cells : []).entries()) {
  segs.push(...(await tracksIn(c)));
  if (i % 20 === 0) console.log(`  cells ${i + 1}/${cells.length}, ${segs.length} track pieces`);
}
const trails = groupTrails(segs).filter((t) => t.lengthM >= cfg.minTrailM);
console.log(`${trails.length} named tracks of ${cfg.minTrailM} m or more`);

const stats = { tracks: trails.length, outOfRing: 0, rejected: 0, excluded: 0, covered: 0, lowHabitat: 0, privateLand: 0, noTrailhead: 0, kept: 0, keptClosesAtNight: 0, keptHoursUnknown: 0 };
const found = [];
for (const t of trails) {
  const samples = samplePaths(t.paths, 200);
  const mid = middle(samples);
  const d = km(cfg.home, mid);
  if (d < inner || d > outer) { stats.outOfRing++; continue; }
  if (rejectRe.test(t.name)) { stats.rejected++; continue; }
  if ([...spotRoutes].some((r) => r.includes(t.name.toLowerCase()))) { stats.covered++; continue; }
  if (excluded(mid, 'walks')) { stats.excluded++; continue; }
  if (taken.some((p) => km(p, mid) < cfg.minKmApart)) { stats.covered++; continue; }
  const zones = samples.map(zoneAt);
  const mix = habitatMix(zones);
  const known = zones.filter((z) => z !== 'unmapped');
  const habOk = known.length === 0 ? true : known.filter((z) => z !== 'none').length / known.length >= cfg.minHabitat;
  if (!habOk) { stats.lowHabitat++; continue; }
  const parks = await estatesOn(t.paths);
  for (const p of parks) if (!access.some((a) => a.npwsPark === p)) noRecord.set(p, (noRecord.get(p) || 0) + 1);
  const notes = [...new Set(parks.map(hoursNote).filter(Boolean))];
  const park = await estateAt(mid);
  let tenure;
  if (park) {
    const acc = accessOfPark(park);
    const kind = openParks.has(park) ? 'npws-open-at-night' : acc ? 'npws-closes-at-night' : 'npws-hours-unknown';
    tenure = { kind, park, ...(acc ? { accessId: acc.id } : {}), source: { url: ESTATE.replace(/\/query$/, ''), title: `NPWS Estate layer: ${park}`, checked: today } };
  } else if (onBushland(mid)) {
    tenure = { kind: 'public-bushland', source: { url: 'https://github.com/lucascam999/habitat-finder/blob/main/data/habitat/bushland.json', title: 'Mapped public bushland (data/habitat/bushland.json)', checked: today } };
  } else { stats.privateLand++; continue; }
  let trailhead = null;
  for (const e of looseEnds(t.paths).slice(0, 4)) {
    const road = await roadNear(e);
    if (road) { trailhead = { road, at: e }; break; }
  }
  if (!trailhead) { stats.noTrailhead++; continue; }
  // The way in must be public too: check a point about 300 m along from the trailhead.
  const inward = samples.filter((p) => { const k = km(p, trailhead.at); return k > 0.2 && k < 0.45; })[0];
  if (inward) {
    const p2 = await estateAt(inward);
    if (!p2 && !onBushland(inward)) { stats.privateLand++; continue; }
  }
  const allTime = await inatCount(mid);
  const last90Days = await inatCount(mid, { d1: since });
  const trailName = titleCase(`${t.name} ${t.type || ''}`.trim());
  const name = trailhead.road.toLowerCase() === trailName.toLowerCase() ? trailName : `${trailName} from ${trailhead.road}`;
  const location = { lat: Math.round(mid.lat * 1000) / 1000, lng: Math.round(mid.lng * 1000) / 1000, precision: 'area' };
  const rec = {
    id: `auto-${slug(`${t.name} ${t.type || ''} ${trailhead.road}`)}`,
    name,
    tier: 'unverified',
    location,
    distanceKm: Math.round(d * 10) / 10,
    tenure,
    ...(notes.length ? { hoursNote: notes.join(' ') } : {}),
    sightings: {
      radiusKm: 1, allTime, last90Days,
      source: { url: `https://www.inaturalist.org/observations?lat=${location.lat}&lng=${location.lng}&radius=1&iconic_taxa=Reptilia,Amphibia&quality_grade=research`, title: 'iNaturalist: research-grade herp records within 1 km', checked: today }
    },
    score: score({ mix, allTime, trailhead: true }),
    habitatMix: mix,
    checks: [
      `${titleCase(t.type || 'track')} in the NSW road network (${t.fh === 8 ? 'fire trail' : 'path'}), ${(t.lengthM / 1000).toFixed(1)} km`,
      tenure.kind === 'public-bushland' ? 'On mapped public bushland' : tenure.kind === 'npws-open-at-night' ? `In ${tenure.park}, open at night per its access record` : `In ${tenure.park}. Hours: ${notes.join(' ')}`,
      `Starts within 120 m of a public road (${trailhead.road})`,
      `Habitat along the track: ${Object.entries(mix).map(([z, p]) => `${z} ${p}%`).join(', ')}`,
      'Not checked by a person: access, parking, hours, hazards and cultural sites still to verify'
    ],
    origin: { url: 'https://github.com/lucascam999/habitat-finder/blob/main/scripts/candidates/find-candidates.mjs', title: 'Candidate finder (no AI): NSW tracks, NPWS estate, habitat zones, iNaturalist', checked: today },
    checked: today,
    method: 'walk'
  };
  found.push(rec);
  stats.kept++;
  if (tenure.kind === 'npws-closes-at-night') stats.keptClosesAtNight++;
  if (tenure.kind === 'npws-hours-unknown') stats.keptHoursUnknown++;
  console.log(`  + ${rec.score} ${name} (${rec.distanceKm} km, ${allTime}/${last90Days})`);
}

// Cruise roads (README.md: what makes a road good). Only cells with some bush
// are fetched, so suburbs cost nothing.
const GOOD = new Set(['heath-rock', 'wet-forest-gully', 'wetland-creek', 'woodland-ridge']);
const WET = new Set(['wet-forest-gully', 'wetland-creek']);
const bushyCells = cells.filter((c) => {
  let n = 0;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const pt = { lat: c.south + ((i + 0.5) / 5) * (c.north - c.south), lng: c.west + ((j + 0.5) / 5) * (c.east - c.west) };
    if (GOOD.has(zoneAt(pt)) || onBushland(pt)) n++;
  }
  return n >= 5;
});
const roadSegs = [];
for (const c of bushyCells) roadSegs.push(...(await tracksIn(c, 'functionhierarchy in (3,4,5,6,7)', 0.00005)));
const roads = groupTrails(roadSegs).filter((r) => r.lengthM >= cfg.roads.minKm * 1000);
console.log(`Roads: ${bushyCells.length} bushy cells, ${roads.length} named roads of ${cfg.roads.minKm} km or more`);
const cruiseTaken = [...spots.filter((x) => x.route?.kind === 'public-road').map((x) => x.location), ...candFile.candidates.filter((c) => c.method === 'cruise').map((c) => c.location)];
const rstats = { roads: roads.length, outOfRing: 0, excluded: 0, covered: 0, lowHabitat: 0, closedPark: 0, kept: 0 };
for (const r of roads) {
  const sides = sideSamples(r.paths, 200, 80);
  if (!sides.length) continue;
  const mid = middle(sides.map((s) => s.centre));
  const d = km(cfg.home, mid);
  if (d < inner || d > outer) { rstats.outOfRing++; continue; }
  if (excluded(mid, 'roads') || rejectRe.test(r.name)) { rstats.excluded++; continue; }
  if (cruiseTaken.some((p) => km(p, mid) < cfg.minKmApart) || [...spotRoutes].some((n) => n.includes(r.name.toLowerCase()))) { rstats.covered++; continue; }
  const both = sides.map((s) => GOOD.has(zoneAt(s.left)) && GOOD.has(zoneAt(s.right)));
  const bothSidesPct = Math.round((both.filter(Boolean).length / both.length) * 100);
  const longestKm = Math.round(longestRun(both) * 0.2 * 10) / 10;
  if (process.env.DEBUG) console.log(`    ${r.name} ${bothSidesPct}% ${longestKm}km`);
  if (bothSidesPct < cfg.roads.minBothSidesPct || longestKm < cfg.roads.minKm) { rstats.lowHabitat++; continue; }
  const sideZones = sides.flatMap((s) => [zoneAt(s.left), zoneAt(s.right)]);
  const wetPct = Math.round((sideZones.filter((z) => WET.has(z)).length / sideZones.length) * 100);
  const parks = await estatesOn(r.paths);
  if (parks.some((p) => !cruiseParks.has(p))) { rstats.closedPark++; continue; }
  const allTime = await inatCount(mid);
  const last90Days = await inatCount(mid, { d1: since });
  const roadName = titleCase(`${r.name} ${r.type || ''}`.trim());
  const location = { lat: Math.round(mid.lat * 1000) / 1000, lng: Math.round(mid.lng * 1000) / 1000, precision: 'area' };
  found.push({
    id: `auto-cruise-${slug(roadName)}`,
    name: `${roadName} cruise (${longestKm} km of bush in a row)`,
    tier: 'unverified',
    location,
    distanceKm: Math.round(d * 10) / 10,
    tenure: { kind: 'public-road', ...(parks[0] ? { park: parks[0], accessId: access.find((a) => a.npwsPark === parks[0] && a.roadCruiseLegal)?.id } : {}), source: { url: TRANSPORT.replace(/\/query$/, ''), title: `NSW Transport Theme: ${roadName}, a public road`, checked: today } },
    sightings: {
      radiusKm: 1, allTime, last90Days,
      source: { url: `https://www.inaturalist.org/observations?lat=${location.lat}&lng=${location.lng}&radius=1&iconic_taxa=Reptilia,Amphibia&quality_grade=research`, title: 'iNaturalist: research-grade herp records within 1 km', checked: today }
    },
    score: roadScore({ bothSidesPct, longestKm, wetPct, allTime, quiet: r.fh >= 5 }),
    habitatMix: habitatMix(sideZones),
    checks: [
      `Public road (NSW Transport Theme, ${r.fh >= 5 ? 'local road' : 'regional or park through-road'}), ${(r.lengthM / 1000).toFixed(1)} km`,
      `Bush on both sides at ${bothSidesPct}% of points, longest unbroken bush stretch ${longestKm} km`,
      `Creek, gully or soak zones beside the road: ${wetPct}%`,
      parks.length ? `Runs through ${parks.join(', ')}: public road open for cruising per access records (stay on the road at night)` : 'Runs through no NPWS park',
      'Not checked by a person: safe places to pull over, speed limit, gates and traffic still to verify'
    ],
    origin: { url: 'https://github.com/lucascam999/habitat-finder/blob/main/scripts/candidates/README.md', title: 'Candidate finder (no AI): cruise road rules', checked: today },
    checked: today,
    method: 'cruise',
    roadGate: { status: 'unconfirmed', note: 'Gate not checked yet: a road that locks at night is usable only while open.' }
  });
  rstats.kept++;
  console.log(`  + cruise ${found.at(-1).score} ${roadName} (${bothSidesPct}% both sides, ${longestKm} km, ${allTime}/${last90Days})`);
}
console.log(JSON.stringify(rstats));

const picked = [
  ...pickSpread(found.filter((c) => c.method === 'walk'), taken, cfg.minKmApart, cfg.maxNewPerRun),
  ...pickSpread(found.filter((c) => c.method === 'cruise'), cruiseTaken, cfg.minKmApart, cfg.maxNewPerRun)
];
console.log(JSON.stringify(stats), `picked ${picked.length}`);
// Gap check: cells of bush in the ring with no spot or candidate within
// gapKm get flagged, so big areas of bush are never quietly skipped.
const gapKm = cfg.gapKm ?? 2.5;
const have = [...spots.map((x) => x.location), ...candFile.candidates.map((c) => c.location), ...picked.map((c) => c.location)];
const gaps = [];
for (const c of cells) {
  let n = 0;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const pt = { lat: c.south + ((i + 0.5) / 5) * (c.north - c.south), lng: c.west + ((j + 0.5) / 5) * (c.east - c.west) };
    if (onBushland(pt) || GOOD.has(zoneAt(pt))) n++;
  }
  if (n < 13) continue; // at least half the cell is bush
  const centre = { lat: (c.south + c.north) / 2, lng: (c.west + c.east) / 2 };
  const near = Math.min(...have.map((p) => km(p, centre)));
  if (near > gapKm) gaps.push({ lat: Math.round(centre.lat * 1000) / 1000, lng: Math.round(centre.lng * 1000) / 1000, bushPct: n * 4, nearestKm: Math.round(near * 10) / 10 });
}
gaps.sort((x, y) => y.nearestKm - x.nearestKm);
if (gaps.length) console.log(`Bush gaps with nothing within ${gapKm} km: ${gaps.length}`, JSON.stringify(gaps.slice(0, 10)));
if (noRecord.size) console.log('NPWS parks with no access record (add one to use them):', JSON.stringify(Object.fromEntries(noRecord)));
if (dry) process.exit(0);
const ids = new Set(candFile.candidates.map((c) => c.id));
candFile.candidates.push(...picked.filter((c) => !ids.has(c.id)));
writeFileSync(new URL('data/candidates.json', ROOT), JSON.stringify(candFile, null, 1) + '\n');
state.scannedKm = Math.max(state.scannedKm, outer);
state.runs.push({ date: today, ringKm: [inner, outer], ...stats, roads: rstats, picked: picked.length, parksNeedingAccessRecords: Object.fromEntries(noRecord), bushGaps: gaps });
writeFileSync(STATE, JSON.stringify(state, null, 1) + '\n');
