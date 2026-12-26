#!/usr/bin/env node
// Go-colour bands from 10 years of real Sydney nights (Lucas, 22 Dec: the
// colours must say when a night is worth going out, backed by evidence).
//
//   NODE_USE_ENV_PROXY=1 node scripts/fit-night-bands.mjs [--cache /tmp/bands-cache.json]
//
// 1. Open-Meteo historical weather at one Sydney point, every evening since
//    2016, run through the app's own model (nightInputs, groupConditions,
//    guild curves, species season). Night quality = season x weather
//    (activity x detection), 0 on a safety veto.
// 2. For each group and species, the distribution of that quality over all
//    nights becomes a table of percentiles (data/night-bands.json). The app
//    places tonight in it: "better than 9 in 10 nights".
// 3. Check: iNaturalist night records (7pm to midnight) of each group per
//    evening, against all-taxa night records the same evening (people out
//    looking). Bands are cut on 2016 to 2022 and checked on 2023 onwards,
//    so the check uses nights the cut points never saw. The weather curves
//    themselves were fitted on all years (inat-sydney-weather-fit), so the
//    check is not fully independent; docs/research/night-bands.md says so.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { OPEN_METEO_HOURLY, OPEN_METEO_DAILY } from '../src/scoring/weather.js';
import { groupInputs } from '../src/scoring/day.js';
import { groupConditions, guildModel, guildOf, seasonOn } from '../src/scoring/model.js';
import { BANDS, percentileIn } from '../src/scoring/go.js';

const args = process.argv.slice(2);
const cachePath = args.includes('--cache') ? args[args.indexOf('--cache') + 1] : null;
const POINT = { lat: -33.75, lng: 151.1 };
const START = '2016-01-01';
const SPLIT = '2023-01-01'; // cut on nights before, check on nights from
const BOX = 'nelat=-33.4&nelng=151.4&swlat=-34.2&swlng=150.6';
const TAXA = { frogs: 20979, snakes: 85553, geckos: 371057 };
const Q = Array.from({ length: 21 }, (_, i) => i * 5); // percentiles stored

const groups = JSON.parse(readFileSync('data/scoring-model.json')).groups;
const profiles = new Map(JSON.parse(readFileSync('data/activity-profiles.json')).profiles.map((p) => [p.id, p]));
const species = JSON.parse(readFileSync('data/species.json')).species;

async function getJson(url) {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'habitat-finder-refit' } });
      if (r.ok) return await r.json();
      console.error(`HTTP ${r.status} ${url.slice(0, 80)}`);
    } catch (e) {
      console.error(e.message);
    }
    await new Promise((res) => setTimeout(res, 4000 * (i + 1)));
  }
  throw new Error(`failed ${url}`);
}

const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath)) : {};
const save = () => { if (cachePath) writeFileSync(cachePath, JSON.stringify(cache)); };
const end = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);

if (!cache.weather) {
  const p = new URLSearchParams({ latitude: POINT.lat, longitude: POINT.lng, start_date: START, end_date: end, hourly: OPEN_METEO_HOURLY.join(','), daily: OPEN_METEO_DAILY.join(','), timezone: 'Australia/Sydney', wind_speed_unit: 'kmh' });
  cache.weather = await getJson(`https://archive-api.open-meteo.com/v1/archive?${p}`);
  save();
}

// Night records per evening from iNaturalist histograms (one call per year).
async function nightCounts(taxonId) {
  const out = {};
  for (let y = Number(START.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) {
    const t = taxonId ? `&taxon_id=${taxonId}` : '';
    const j = await getJson(`https://api.inaturalist.org/v1/observations/histogram?date_field=observed&interval=day&d1=${y}-01-01&d2=${y}-12-31&${BOX}&verifiable=true&hour=19,20,21,22,23${t}`);
    Object.assign(out, j.results.day);
    await new Promise((res) => setTimeout(res, 1100));
  }
  return out;
}
cache.counts ??= {};
for (const [k, id] of Object.entries({ effort: null, ...TAXA })) {
  if (!cache.counts[k]) { cache.counts[k] = await nightCounts(id); save(); }
}

// One small Open-Meteo-shaped slice per date, so nightInputs runs fast.
const W = cache.weather;
const hourIdx = new Map(W.hourly.time.map((t, i) => [t, i]));
function sliceFor(date) {
  const d = W.daily.time.indexOf(date);
  const h = hourIdx.get(`${date}T00:00`);
  if (d < 10 || h === undefined || h < 96) return null;
  const hs = h - 96;
  const he = h + 24;
  const hourly = Object.fromEntries(Object.entries(W.hourly).map(([k, v]) => [k, v.slice(hs, he)]));
  const daily = Object.fromEntries(Object.entries(W.daily).map(([k, v]) => [k, v.slice(d - 10, d + 1)]));
  return { ...W, hourly, daily };
}

const groupSpecies = {};
for (const s of species) if (profiles.has(s.id) && ['frogs', 'snakes', 'geckos', 'dusk'].includes(s.group)) (groupSpecies[s.group] ??= []).push(s.id);

// Group season: record-share weighted mean of its species' seasons.
function groupSeason(gid, date) {
  const ids = groupSpecies[gid] ?? [];
  let w = 0;
  let sum = 0;
  for (const id of ids) {
    const p = profiles.get(id);
    const share = Math.max(p.share ?? 0, 1e-4);
    w += share;
    sum += share * seasonOn(p.season, date);
  }
  return w ? sum / w : 1;
}

const nights = [];
for (const date of W.daily.time) {
  const om = sliceFor(date);
  if (!om) continue;
  const row = { date, groups: {}, species: {}, vetoed: {} };
  for (const gm of groups) {
    let inputs;
    try { inputs = groupInputs(om, date, gm, POINT); } catch { continue; }
    const cond = groupConditions(gm, inputs);
    const vetoed = cond.vetoes.length > 0;
    const weather = vetoed ? 0 : cond.activity * cond.detection;
    row.vetoed[gm.id] = vetoed;
    row.groups[gm.id] = weather * groupSeason(gm.id, date);
    const guildW = {};
    for (const id of groupSpecies[gm.id] ?? []) {
      const guild = guildOf(gm, id);
      let w = weather;
      if (guild && !vetoed) {
        guildW[guild.id] ??= (() => { const c = groupConditions(guildModel(gm, guild), inputs); return c.activity * c.detection; })();
        w = guildW[guild.id];
      }
      row.species[id] = w * seasonOn(profiles.get(id).season, date);
    }
  }
  nights.push(row);
}

function quantiles(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return Q.map((q) => {
    const i = ((s.length - 1) * q) / 100;
    const lo = Math.floor(i);
    return Math.round((s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo)) * 10000) / 10000;
  });
}
const levelOf = (pc) => BANDS.filter((b) => pc >= b.fromPercentile).length - 1;

const fitNights = nights.filter((n) => n.date < SPLIT);
const testNights = nights.filter((n) => n.date >= SPLIT);
const bands = [];
for (const g of ['frogs', 'snakes', 'geckos', 'dusk']) {
  bands.push({ id: g, kind: 'group', basis: 'group', q: quantiles(fitNights.map((n) => n.groups[g] ?? 0)) });
}
for (const s of species) {
  if (!profiles.has(s.id) || !groupSpecies[s.group]?.includes(s.id)) continue;
  const p = profiles.get(s.id);
  // Season from fewer than 20 records is mostly the group's shape (refit-profiles
  // blends toward it), so say the band is borrowed.
  const basis = (p.records?.total ?? 0) >= 20 ? 'species' : 'group-season';
  bands.push({ id: s.id, kind: 'species', basis, q: quantiles(fitNights.map((n) => n.species[s.id] ?? 0)) });
}

// Check on held-out nights: records per 100 night observations by band.
const check = {};
for (const g of ['frogs', 'snakes', 'geckos']) {
  const q = bands.find((b) => b.id === g).q;
  // Safety-veto nights (gusts, storms, flood rain) are shown apart: the app
  // calls them Don't bother for safety, not because animals hide.
  const by = [...BANDS.map((b) => ({ band: b.word, nights: 0, records: 0, effort: 0 })), { band: 'Safety veto', nights: 0, records: 0, effort: 0 }];
  for (const n of testNights) {
    const effort = cache.counts.effort[n.date] ?? 0;
    if (effort < 5) continue; // too few people out to say anything
    const lv = n.vetoed[g] ? BANDS.length : levelOf(percentileIn(q, n.groups[g] ?? 0));
    const rec = cache.counts[g][n.date] ?? 0;
    by[lv].nights += 1;
    by[lv].records += rec;
    by[lv].effort += effort - rec;
  }
  for (const b of by) b.per100 = b.effort ? Math.round((b.records / b.effort) * 1000) / 10 : null;
  const mid = by[2].per100 || null;
  for (const b of by) b.vsFair = mid && b.per100 != null ? Math.round((b.per100 / mid) * 100) / 100 : null;
  check[g] = by;
}

const out = {
  schemaVersion: 1,
  generated: new Date().toISOString().slice(0, 10),
  method: `Night quality (season x weather, the app's own model) on every Sydney evening ${START} to ${end} at ${POINT.lat}, ${POINT.lng}. Percentiles from nights before ${SPLIT}; checked on nights from ${SPLIT}.`,
  percentiles: Q,
  bands
};
writeFileSync('data/night-bands.json', `${JSON.stringify(out, null, 1)}\n`);
writeFileSync('docs/research/night-bands-check.json', `${JSON.stringify({ generated: out.generated, split: SPLIT, fitNights: fitNights.length, testNights: testNights.length, check }, null, 2)}\n`);
console.log(JSON.stringify(check, null, 1));
