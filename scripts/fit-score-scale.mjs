#!/usr/bin/env node
// What a 10 means in each region (Lucas, 28 Dec 2026): "10 should just be
// perfect conditions (as good as it can get)", and a Definitely go night
// should read high, whatever the actual chance. So a score out of 10 is
// tonight against the best that really happens there: the live scorer is run
// on real past nights (Open-Meteo archive weather at the region's climate
// point) for every spot in the region, and the reference is the 98th
// percentile of the nightly best (about the best 7 nights a year).
//
//   night, day      site value (tonight part x search time at the spot, no
//                   drive) of the region's top spot on its best nights
//   groups, species chance of the best spot for it on its best nights (groups
//                   also day-snake, day-lizard and day-turtle)
//
// src/scoring/scale.js turns these into scores out of 10. Spots outside every
// region, and regions with too few spots, use Sydney's.
//
//   NODE_USE_ENV_PROXY=1 node scripts/fit-score-scale.mjs [--cache /tmp/scale-cache.json]
//     [--step 3] [--years 10] [--region sydney] [--minutes 50]

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createScorer } from '../src/scores.js';
import { DATASETS } from '../src/data.js';
import { regionFor } from '../src/scoring/regions.js';
import { DAY_GROUP } from '../src/scoring/day.js';

const DAY_TAXA = ['snake', 'lizard', 'turtle']; // as in src/scores.js
import { OPEN_METEO_HOURLY, OPEN_METEO_DAILY } from '../src/scoring/weather.js';
import { sync } from './records/sync.mjs';

const ROOT = new URL('../', import.meta.url);
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const TZ = 'Australia/Sydney'; // the app asks for every forecast in Sydney time (src/scoring/forecast.js)
/** The share of nights that sit below a 10. */
export const TOP = 0.98;
/** A region needs this many scored spots for its own scale. */
export const MIN_SPOTS = 5;

const args = process.argv.slice(2);
const arg = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const cachePath = arg('--cache', null);
const step = Number(arg('--step', 3));
const years = Number(arg('--years', 10));
const only = arg('--region', null);
const budgetMin = Number(arg('--minutes', 0));
const today = new Date().toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function archive(point, start, end) {
  const p = new URLSearchParams({ latitude: point.lat, longitude: point.lng, start_date: start, end_date: end, hourly: OPEN_METEO_HOURLY.join(','), daily: OPEN_METEO_DAILY.join(','), timezone: TZ });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${ARCHIVE}?${p}`, { headers: { 'User-Agent': 'herp-score-scale' } });
      if (res.ok) { const d = await res.json(); await sleep(31000); return d; } // a 10-year call weighs hundreds of requests
      console.error(`HTTP ${res.status}`);
      if (res.status === 429) await sleep(65000);
    } catch (err) { console.error(`retry ${attempt + 1}: ${err.message}`); }
    await sleep(5000 * (attempt + 1));
  }
  throw new Error('archive failed');
}

/** Sydney clocks: daylight saving from October to March (a day or two out at the changes). */
const offsetOn = (day) => { const m = Number(day.slice(5, 7)); return m >= 10 || m <= 3 ? 39600 : 36000; };

/** The 98th percentile (or `p`) of a list. */
export function top(xs, p = TOP) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

async function nightsFor(base, spots, wx) {
  const taxonOf = new Map((base.species || []).map((x) => [x.id, x.taxon]));
  const hour = new Map(wx.hourly.time.map((t, i) => [t, i]));
  const days = wx.daily.time;
  const out = { night: [], day: [], groups: {}, species: {} };
  const add = (obj, k, v) => (obj[k] ??= []).push(v);
  for (let di = 10; di < days.length - 7; di += step) {
    const day = days[di];
    const h0 = hour.get(`${days[di - 10]}T00:00`);
    const h1 = hour.get(`${days[di + 7]}T00:00`);
    if (h0 === undefined || h1 === undefined) continue;
    const one = {
      utc_offset_seconds: offsetOn(day),
      hourly: Object.fromEntries(Object.entries(wx.hourly).map(([k, v]) => [k, v.slice(h0, h1)])),
      daily: Object.fromEntries(Object.entries(wx.daily).map(([k, v]) => [k, v.slice(di - 10, di + 7)]))
    };
    if (one.hourly.temperature_2m.some((x) => x === null)) continue;
    const body = JSON.stringify(one);
    const fetcher = async (u) => {
      if (!u.includes('open-meteo')) return { ok: false, status: 404 };
      const n = (new URL(u).searchParams.get('latitude') || '').split(',').length;
      return { ok: true, status: 200, json: async () => (n > 1 ? Array.from({ length: n }, () => JSON.parse(body)) : JSON.parse(body)) };
    };
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    const now = Date.parse(`${day}T${offsetOn(day) === 39600 ? '09' : '10'}:00:00Z`); // 8pm Sydney
    const sc = createScorer({ ...base, spots }, { date: day, fetcher, storage, now: () => now });
    await sc.whenAll();
    let night = 0;
    let dayV = 0;
    const g = {};
    const s = {};
    for (const spot of spots) {
      const row = sc.rows.get(spot.id);
      if (!row) continue;
      const n = sc.siteFor(row, null, 'night');
      const d = sc.siteFor(row, null, 'day');
      if (!n.vetoed) night = Math.max(night, n.value);
      if (!d.vetoed) dayV = Math.max(dayV, d.value);
      // Day animals by kind too (the day-snake, day-lizard and day-turtle tables Today uses).
      for (const x of DAY_TAXA) {
        const miss = (row.score.groups[DAY_GROUP]?.species ?? []).filter((sp) => taxonOf.get(sp.speciesId) === x).reduce((m, sp) => m * (1 - (sp.today ?? 0)), 1);
        if (miss < 1) g[`day-${x}`] = Math.max(g[`day-${x}`] ?? 0, 1 - miss);
      }
      for (const grp of Object.values(row.score.groups)) {
        g[grp.id] = Math.max(g[grp.id] ?? 0, grp.today ?? 0);
        for (const x of grp.species) s[x.speciesId] = Math.max(s[x.speciesId] ?? 0, x.today ?? 0);
      }
    }
    out.night.push(night);
    out.day.push(dayV);
    for (const [k, v] of Object.entries(g)) add(out.groups, k, v);
    for (const [k, v] of Object.entries(s)) add(out.species, k, v);
  }
  return out;
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;

async function main() {
  sync();
  const read = (f) => JSON.parse(readFileSync(new URL(`data/${f}.json`, ROOT)));
  const base = {};
  for (const f of DATASETS) {
    try { const d = read(f); base[f] = d[Object.keys(d).find((k) => Array.isArray(d[k]))]; } catch { /* optional file */ }
  }
  const regions = base['regional-profiles'];
  const ref = regions.find((r) => r.reference) ?? regions[0];
  const byRegion = new Map();
  for (const s of base.spots) {
    const id = regionFor(s.location, regions)?.id ?? ref.id;
    (byRegion.get(id) ?? byRegion.set(id, []).get(id)).push(s);
  }
  const file = existsSync(new URL('data/score-scale.json', ROOT)) ? read('score-scale') : { schemaVersion: 1, regions: [] };
  const kept = new Map(file.regions.map((r) => [r.id, r]));
  const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath)) : {};
  const end = `${Number(today.slice(0, 4)) - 1}-12-31`;
  const start = `${Number(end.slice(0, 4)) - years + 1}-01-01`;
  const started = Date.now();
  // Oldest first, so a run that stops for time leaves the rest for the next one.
  const order = regions.filter((r) => (!only || r.id === only) && (byRegion.get(r.id)?.length ?? 0) >= MIN_SPOTS)
    .sort((a, b) => (kept.get(a.id)?.updated ?? '').localeCompare(kept.get(b.id)?.updated ?? ''));
  for (const region of order) {
    if (budgetMin && Date.now() - started > budgetMin * 60000) { console.log(`stopped after ${budgetMin} minutes`); break; }
    const spots = byRegion.get(region.id);
    const point = region.climatePoint ?? region.centre;
    const key = `${region.id} ${start} ${end}`;
    const wx = cache[key] ?? await archive(point, start, end);
    if (cachePath) { cache[key] = wx; writeFileSync(cachePath, JSON.stringify(cache)); }
    const n = await nightsFor(base, spots, wx);
    const rec = {
      id: region.id,
      spots: spots.length,
      nights: n.night.length,
      night: r4(top(n.night)),
      day: r4(top(n.day)),
      groups: Object.fromEntries(Object.entries(n.groups).map(([k, v]) => [k, r4(top(v))]).filter(([, v]) => v > 0)),
      species: Object.fromEntries(Object.entries(n.species).map(([k, v]) => [k, r4(top(v))]).filter(([, v]) => v > 0)),
      years: `${start.slice(0, 4)} to ${end.slice(0, 4)}`,
      updated: today
    };
    kept.set(region.id, rec);
    file.regions = [...kept.values()].sort((a, b) => a.id.localeCompare(b.id));
    file.generated = today;
    file.reference = ref.id;
    writeFileSync(new URL('data/score-scale.json', ROOT), `${JSON.stringify(file, null, 2)}\n`);
    console.log(`${region.id}: ${spots.length} spots, ${rec.nights} nights, night ${rec.night}, day ${rec.day}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error(err); process.exit(1); });
