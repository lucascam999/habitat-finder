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
//   best            each spot's own value and chances on its own best nights,
//                   for its best score (src/spot-scores.js)
//   groups, species chance of the best spot for it on its best nights (groups
//                   also day-snake, day-lizard and day-turtle)
//
// src/scoring/scale.js turns these into scores out of 10. A region with fewer
// than MIN_SPOTS spots uses the nearest fitted one within NEAR_KM. One with none
// that close (Perth, outback South Australia) is fitted on the spots it has, so
// it is always measured against its own climate, never Sydney's.
//
//   NODE_USE_ENV_PROXY=1 node scripts/fit-score-scale.mjs [--cache /tmp/scale-cache.json]
//     [--step 3] [--years 10] [--region sydney] [--minutes 50]
//     [--missing]  only regions that have no scale yet
//     [--regions a,b] [--nightly <dir>]  split a run, keeping nightly values to finish it

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createScorer } from '../src/scores.js';
import { DATASETS, kmBetween } from '../src/data.js';
import { regionFor } from '../src/scoring/regions.js';
import { NEAR_KM, kindTen, balancedTen, KIND_TOP } from '../src/scoring/scale.js';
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

/** The regions that get their own scale: enough spots, already fitted once, or some spots and no region with enough within NEAR_KM. */
export function regionsToFit(regions, countOf, fitted = new Map()) {
  const enough = regions.filter((r) => countOf(r.id) >= MIN_SPOTS);
  return regions.filter((r) => countOf(r.id) >= MIN_SPOTS
    || (countOf(r.id) > 0 && (fitted.has(r.id) || !enough.some((e) => kmBetween(e.centre, r.centre) <= NEAR_KM))));
}

const args = process.argv.slice(2);
const arg = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const cachePath = arg('--cache', null);
const step = Number(arg('--step', 3));
const years = Number(arg('--years', 10));
const only = arg('--region', null);
const onlyList = arg('--regions', null)?.split(',');
// Each spot's nightly kind values, one file a region, so runs split across
// processes can be joined and finished afterwards.
const nightlyDir = arg('--nightly', null);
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
/** Percentiles kept of each kind's nightly best: 0.80 to 1.00. */
export const TAIL = Array.from({ length: 21 }, (_, i) => Math.round((0.8 + i * 0.01) * 100) / 100);

/**
 * The national reference for each kind: the TOP percentile of every fitted
 * region's nights pooled, each region counting the same (its tail from TAIL).
 */
export function nationalOf(records) {
  const out = { night: {}, day: {} };
  for (const part of ['night', 'day']) {
    const kinds = new Set(records.flatMap((r) => Object.keys(r.kinds?.[part] ?? {})));
    for (const k of kinds) {
      const tails = records.map((r) => r.kinds?.[part]?.[k]).filter((t) => t?.length === TAIL.length);
      if (!tails.length) continue;
      // Share of a region's nights at or below x, read off its tail (below the 80th: 0.8 at most).
      const below = (t, x) => {
        if (x < t[0]) return TAIL[0];
        for (let i = 1; i < t.length; i++) if (x < t[i]) return TAIL[i - 1] + ((TAIL[i] - TAIL[i - 1]) * (x - t[i - 1])) / Math.max(1e-9, t[i] - t[i - 1]);
        return 1;
      };
      let lo = 0;
      let hi = Math.max(...tails.map((t) => t.at(-1)));
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (tails.reduce((a, t) => a + below(t, mid), 0) / tails.length < KIND_TOP[part]) lo = mid; else hi = mid;
      }
      out[part][k] = r4(hi);
    }
  }
  return out;
}

/** A spot's balanced score out of 10 on each of its nights: the average of its kinds, each against the national reference. */
export function balancedNights(kinds, refs, part = 'night') {
  const names = Object.keys(refs ?? {});
  const n = Math.max(0, ...names.map((k) => kinds[k]?.length ?? 0));
  return Array.from({ length: n }, (_, i) => balancedTen(names.map((k) => kindTen(kinds[k]?.[i] ?? 0, refs[k], part)), part));
}

export function top(xs, p = TOP) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

async function nightsFor(base, spots, wx) {
  const taxonOf = new Map((base.species || []).map((x) => [x.id, x.taxon]));
  const hour = new Map(wx.hourly.time.map((t, i) => [t, i]));
  const days = wx.daily.time;
  const out = { night: [], day: [], groups: {}, species: {}, spots: {}, days: [], kinds: { night: {}, day: {} }, weather: {} };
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
    out.days.push(di);
    const now = Date.parse(`${day}T${offsetOn(day) === 39600 ? '09' : '10'}:00:00Z`); // 8pm Sydney
    const sc = createScorer({ ...base, spots }, { date: day, fetcher, storage, now: () => now });
    await sc.whenAll();
    let night = 0;
    let dayV = 0;
    let weatherDone = false;
    const topKind = { night: {}, day: {} };
    const g = {};
    const s = {};
    for (const spot of spots) {
      const row = sc.rows.get(spot.id);
      if (!row) continue;
      const n = sc.siteFor(row, null, 'night');
      const d = sc.siteFor(row, null, 'day');
      // The spot's own nights, for its best (its own best few nights of the year).
      const own = (out.spots[spot.id] ??= { night: [], day: [], groups: {}, species: {}, at: [], kinds: { night: {}, day: {} } });
      own.at.push(out.days.length - 1);
      own.night.push(n.vetoed ? 0 : n.value);
      own.day.push(d.vetoed ? 0 : d.value);
      // The balanced scale: each kind's value, and the score once national references exist.
      for (const [part, site] of [['night', n], ['day', d]]) {
        for (const [k, x] of Object.entries(site.kinds ?? {})) {
          add(own.kinds[part], k, x.value);
          topKind[part][k] = Math.max(topKind[part][k] ?? 0, x.value);
        }
      }
      // Weather alone (activity x detection) for each group's and guild's conditions: one climate point, so once a night.
      if (!weatherDone) {
        weatherDone = true;
        for (const grp of Object.values(row.score.groups)) {
          const w = (c) => (c && !c.vetoes?.length ? c.activity * c.detection : 0);
          if (grp.conditions) add(out.weather, grp.id, w(grp.conditions));
          for (const [gid, gu] of Object.entries(grp.guilds ?? {})) if (gu.conditions) add(out.weather, `${grp.id}/${gid}`, w(gu.conditions));
        }
      }
      if (!n.vetoed) night = Math.max(night, n.value);
      if (!d.vetoed) dayV = Math.max(dayV, d.value);
      // Day animals by kind too (the day-snake, day-lizard and day-turtle tables Today uses).
      for (const x of DAY_TAXA) {
        const these = (row.score.groups[DAY_GROUP]?.species ?? []).filter((sp) => taxonOf.get(sp.speciesId) === x);
        if (!these.length) continue;
        const any = 1 - these.reduce((m, sp) => m * (1 - (sp.today ?? 0)), 1);
        g[`day-${x}`] = Math.max(g[`day-${x}`] ?? 0, any);
        add(own.groups, `day-${x}`, any);
      }
      for (const grp of Object.values(row.score.groups)) {
        g[grp.id] = Math.max(g[grp.id] ?? 0, grp.today ?? 0);
        add(own.groups, grp.id, grp.today ?? 0);
        for (const x of grp.species) { s[x.speciesId] = Math.max(s[x.speciesId] ?? 0, x.today ?? 0); add(own.species, x.speciesId, x.today ?? 0); }
      }
    }
    for (const part of ['night', 'day']) for (const [k, v] of Object.entries(topKind[part])) add(out.kinds[part], k, v);
    out.night.push(night);
    out.day.push(dayV);
    for (const [k, v] of Object.entries(g)) add(out.groups, k, v);
    for (const [k, v] of Object.entries(s)) add(out.species, k, v);
  }
  return out;
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r1 = (x) => Math.round(x * 10) / 10;

/** The middle half of a list, [25th, 75th percentile]. */
const middle = (xs) => (xs.length ? [r1(top(xs, 0.25)), r1(top(xs, 0.75))] : null);

/**
 * When a spot's own best nights (or days) fall, and their weather: the months
 * they are in, and the middle half of temperature, rain in the 3 days before,
 * humidity and wind at 9pm (1pm by day) at the region's climate point.
 */
function bestTimes(values, at, nDays, wx, part) {
  const cut = top(values);
  if (!(cut > 0)) return null;
  const hour = new Map(wx.hourly.time.map((t, i) => [t, i]));
  const months = new Array(12).fill(0);
  const w = { temp: [], rain72: [], rh: [], wind: [] };
  values.forEach((v, i) => {
    if (v < cut) return;
    const day = wx.daily.time[nDays[at[i]]];
    months[Number(day.slice(5, 7)) - 1] += 1;
    const h = hour.get(`${day}T${part === 'day' ? '13' : '21'}:00`);
    if (h === undefined || h < 72) return;
    w.temp.push(wx.hourly.temperature_2m[h]);
    w.rh.push(wx.hourly.relative_humidity_2m[h]);
    w.wind.push(wx.hourly.wind_speed_10m[h]);
    w.rain72.push(wx.hourly.precipitation.slice(h - 72, h).reduce((a, b) => a + (b ?? 0), 0));
  });
  return { nights: months.reduce((a, b) => a + b, 0), months, temp: middle(w.temp), rain72: middle(w.rain72), rh: middle(w.rh), wind: middle(w.wind) };
}

/** A data file's records, by the key its schema names: some files hold a second list (atlas-records has its sources first). */
export function readRecords(name) {
  const at = (path) => JSON.parse(readFileSync(new URL(path, ROOT)));
  return at(`data/${name}.json`)[at(`schemas/${name}.schema.json`).file.key];
}

async function main() {
  sync();
  const read = (f) => JSON.parse(readFileSync(new URL(`data/${f}.json`, ROOT)));
  const base = {};
  for (const f of DATASETS) {
    if (existsSync(new URL(`data/${f}.json`, ROOT))) base[f] = readRecords(f);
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
  const fresh = new Map(); // spot id -> its nightly kind values, for spots fitted in this run
  // Oldest first, so a run that stops for time leaves the rest for the next one.
  const order = regionsToFit(regions, (id) => byRegion.get(id)?.length ?? 0, kept)
    .filter((r) => (!only || r.id === only) && (!onlyList || onlyList.includes(r.id)) && !(args.includes('--missing') && kept.has(r.id)))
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
      // Each spot's own best few nights (same percentile), on the same footing.
      best: Object.fromEntries(Object.entries(n.spots).map(([id, o]) => [id, {
        night: r4(top(o.night)),
        day: r4(top(o.day)),
        groups: Object.fromEntries(Object.entries(o.groups).map(([k, v]) => [k, r4(top(v))])),
        kinds: Object.fromEntries(['night', 'day'].map((part) => [part, Object.fromEntries(Object.entries(o.kinds[part]).map(([k, v]) => [k, r4(top(v))]))])),
        ...(kept.get(region.id)?.best?.[id]?.ten ? { ten: kept.get(region.id).best[id].ten } : {})
      }])),
      // The tail of each kind's nightly best, for the national reference (80th to 100th percentile).
      kinds: Object.fromEntries(['night', 'day'].map((part) => [part, Object.fromEntries(Object.entries(n.kinds[part]).map(([k, v]) => [k, TAIL.map((p) => r4(top(v, p)))]))])),
      weather: Object.fromEntries(Object.entries(n.weather).map(([k, v]) => [k, r4(top(v))]).filter(([, v]) => v > 0)),
      ...(file.regions.find((r) => r.national)?.national ? { national: file.regions.find((r) => r.national).national } : {}),
      years: `${start.slice(0, 4)} to ${end.slice(0, 4)}`,
      updated: today
    };
    kept.set(region.id, rec);
    for (const [id, o] of Object.entries(n.spots)) fresh.set(id, { region: region.id, kinds: o.kinds });
    if (nightlyDir) {
      mkdirSync(nightlyDir, { recursive: true });
      writeFileSync(`${nightlyDir}/${region.id}.json`, JSON.stringify(Object.fromEntries(Object.entries(n.spots).map(([id, o]) => [id, o.kinds]))));
    }
    file.regions = [...kept.values()].sort((a, b) => a.id.localeCompare(b.id));
    file.generated = today;
    file.reference = ref.id;
    // One region a line, so a refit shows as one changed line per region.
    writeFileSync(new URL('data/score-scale.json', ROOT), `${JSON.stringify({ ...file, regions: undefined }).slice(0, -1)},"regions":[\n${file.regions.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
    // For a spot's page only (data/spot-best/<region>.json, fetched when it
    // opens, never at start): each species' own best chance (0.5% or more),
    // and when its best nights and days fall.
    const mine = Object.entries(n.spots).map(([id, o]) => ({
      id,
      species: Object.fromEntries(Object.entries(o.species).map(([k, v]) => [k, r4(top(v))]).filter(([, v]) => v >= 0.005)),
      night: bestTimes(o.night, o.at, n.days, wx, 'night'),
      day: bestTimes(o.day, o.at, n.days, wx, 'day'),
      // The same for each kind of animal (frogs, snakes, geckos by night; dusk and day-snake and so on by day).
      groups: Object.fromEntries(Object.entries(o.groups).map(([k, v]) => [k, bestTimes(v, o.at, n.days, wx, k === DAY_GROUP || k.startsWith('day-') ? 'day' : 'night')]).filter(([, t]) => t))
    })).sort((a, b) => a.id.localeCompare(b.id));
    mkdirSync(new URL('data/spot-best/', ROOT), { recursive: true });
    writeFileSync(new URL(`data/spot-best/${region.id}.json`, ROOT), `{"schemaVersion":1,"region":"${region.id}","generated":"${today}","spots":[\n${mine.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`);
    console.log(`${region.id}: ${spots.length} spots, ${rec.nights} nights, night ${rec.night}, day ${rec.day}`);
  }
  // The national references, once every region has its kinds (or when asked):
  // the same record in every region, since the app loads regions one by one.
  const withKinds = file.regions.filter((r) => r.kinds);
  if (withKinds.length && (withKinds.length === file.regions.length || args.includes('--national'))) {
    const national = nationalOf(withKinds);
    for (const r of file.regions) r.national = national;
    // Each spot fitted in this run: its own best few nights on the balanced scale.
    for (const [id, f] of fresh) {
      const b = kept.get(f.region)?.best?.[id];
      if (!b) continue;
      const nights = Object.fromEntries(['night', 'day'].map((part) => [part, balancedNights(f.kinds[part], national[part], part)]));
      b.ten = Object.fromEntries(['night', 'day'].map((part) => [part, r1(top(nights[part]))]));
      // How often it reaches 90 or more: the share of its nights.
      b.over90 = Object.fromEntries(['night', 'day'].map((part) => [part, r4(nights[part].filter((x) => x >= 9).length / Math.max(1, nights[part].length))]));
    }
    writeFileSync(new URL('data/score-scale.json', ROOT), `${JSON.stringify({ ...file, regions: undefined }).slice(0, -1)},"regions":[\n${file.regions.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
    console.log(`national (${withKinds.length} regions): ${JSON.stringify(national)}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error(err); process.exit(1); });
