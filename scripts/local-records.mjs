#!/usr/bin/env node
// Daily: research-grade iNaturalist herp records near every spot, stored in
// data/local-records.json so every page load scores on the same records
// (Lucas, 22 Dec: same conditions must give the same answer). Uses the app's
// own URL builder and parser (src/scoring/local.js), so the numbers match what
// the app used to fetch live.
//
// A failed lookup never becomes zero records: the spot keeps its last good
// record (and its older asOf). The script fails only if no spot could be read.
//
//   NODE_USE_ENV_PROXY=1 node scripts/local-records.mjs [YYYY-MM-DD] [--missing]
// --missing: only spots with no record yet (for a PR that adds spots).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { localUrls, parseLocal, since90, visitsUrl, countVisits, VISIT_YEARS } from '../src/scoring/local.js';
import { sync } from './records/sync.mjs';
import { turnOf } from './sightings-turn.mjs';

sync();

const OUT = new URL('../data/local-records.json', import.meta.url);
const args = process.argv.slice(2);
const onlyMissing = args.includes('--missing');
const today = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
const spots = JSON.parse(readFileSync(new URL('../data/spots.json', import.meta.url))).spots;
const species = JSON.parse(readFileSync(new URL('../data/species.json', import.meta.url))).species;
const routes = new Map(JSON.parse(readFileSync(new URL('../data/routes.json', import.meta.url))).routes.map((r) => [r.id, r]));
const visitsSince = `${Number(today.slice(0, 4)) - VISIT_YEARS}${today.slice(4)}`;
const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT)) : { spots: [] };
// Days a frog is already counted beside a walk, from FrogID and the wildlife atlases.
const countedDays = new Map();
for (const file of ['frogid-visits', 'atlas-visits']) {
  for (const s of JSON.parse(readFileSync(new URL(`../data/${file}.json`, import.meta.url))).spots) {
    const days = countedDays.get(s.id) ?? {};
    for (const [id, list] of Object.entries(s.days)) days[id] = [...(days[id] ?? []), ...list];
    countedDays.set(s.id, days);
  }
}
const oldById = new Map(old.spots.map((r) => [r.id, r]));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'herp-data/0.1' } });
      if (res.ok) return await res.json();
      console.warn(`HTTP ${res.status} ${url}`);
    } catch (e) {
      console.warn(`${e.message} ${url}`);
    }
    await wait(3000 * attempt);
  }
  return null;
}

const turn = turnOf(spots, old.spots);
const out = [];
let fresh = 0;
for (const spot of spots) {
  if ((onlyMissing || !turn.has(spot.id)) && oldById.has(spot.id)) { out.push(oldById.get(spot.id)); continue; }
  const urls = localUrls(spot, since90(today));
  const allTime = await get(urls.allTime); await wait(1100);
  const recent = await get(urls.recent); await wait(1100);
  const total = await get(urls.total); await wait(1100);
  // Recent public records near the walks, for repeat visits (up to 2,000).
  let rows = [];
  for (let page = 1; page <= 10; page++) {
    const r = await get(visitsUrl(spot, visitsSince, page)); await wait(1100);
    if (!r) { rows = null; break; }
    rows.push(...r.results);
    if (r.results.length < 200) break;
  }
  if (!allTime || !recent || !total || !rows) {
    const prev = oldById.get(spot.id);
    console.warn(`${spot.id}: lookup failed, ${prev ? `keeping ${prev.asOf}` : 'no earlier record (not scored until the next run)'}`);
    if (prev) out.push(prev);
    continue;
  }
  const { local, herpTotal } = parseLocal({ allTime, recent, total }, species, spot.location.lat, spot.location.lng);
  const visits = countVisits(rows, species, spot, routes.get(spot.id), countedDays.get(spot.id));
  out.push({
    id: spot.id,
    asOf: today,
    radiusKm: spot.sightings?.radiusKm ?? 2,
    herpTotal,
    species: Object.entries(local).sort(([a], [b]) => a.localeCompare(b)).map(([id, c]) => ({ id, allTime: c.allTime, last90: c.last90, ...(visits[id] ? { visits: visits[id] } : {}) })),
    source: urls.allTime
  });
  fresh++;
  console.log(`${spot.id}: ${herpTotal} herp records, ${Object.keys(local).length} listed species`);
}
if (!fresh && !(onlyMissing && out.length === spots.length)) throw new Error('no spot could be read from iNaturalist');
writeFileSync(OUT, `${JSON.stringify({ schemaVersion: 1, spots: out }, null, 2)}\n`);
sync(); // save the records that changed
console.log(`${fresh} of ${spots.length} spots refreshed`);
