#!/usr/bin/env node
// Regional profiles: make scores fair in any climate, not just Sydney's.
// Rebuilds data/regional-profiles.json. Run after refit-profiles.mjs (it leans
// on the Sydney profiles it writes). Weekly in .github/workflows/refit.yml, or:
//   node scripts/fit-regions.mjs [--cache /tmp/regions-cache.json] [--climate] [--minutes 45]
//   node scripts/fit-regions.mjs --climate-only narooma,watagans   (their climate and nothing else)
//
// Regions are listed in the data file itself: to cover a new area, add
// { id, label, centre, radiusKm } and run this. Method (docs/research/scoring-model.md,
// "Fair in any climate"):
// 1. Share (rarity): the species' records over all herp records within the
//    region's circle, shrunk toward its Sydney share with the weight of
//    SHARE_PRIOR records, so a region with few records keeps close to Sydney.
// 2. Season: records per month over all-taxa records per month in the circle
//    (the same effort correction as the Sydney fit), shrunk toward the Sydney
//    season by n / (n + 60), the same weight the Sydney fit gives its group.
// 3. Climate: the region's mean evening (8 to 11pm) temperature and mean daily
//    minimum per month, 2016 to 2025, from the Open-Meteo archive at its
//    centre. Only fetched with --climate (or when missing): normals barely move.
//    The scorer shifts the cool side of each temperature curve by part of the
//    gap to Sydney's normal (see src/scoring/regions.js).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { taxonMap } from '../src/scoring/local.js';

const ROOT = new URL('../', import.meta.url);
const API = 'https://api.inaturalist.org';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const HERPS = '20978,26036'; // Amphibia, Reptilia
const SHRINK = 60; // as scripts/refit-profiles.mjs
const SHARE_PRIOR = 500; // records' worth of weight on the Sydney share (judgement call)
const MIN_SEASON = 5; // fewer regional records than this: keep the Sydney season
const CLIMATE_YEARS = ['2016-01-01', '2025-12-31'];
const EVENING = [20, 21, 22]; // the 8 to 11pm walk window
/** The clock a region keeps: climate is its own evening. Queensland and South Australia are within an hour of Sydney. */
const zoneAt = ({ lat, lng }) => (lng < 129 ? 'Australia/Perth' : lng < 138 && lat > -26 ? 'Australia/Darwin' : 'Australia/Sydney');

const args = process.argv.slice(2);
const budgetMin = args.includes('--minutes') ? Number(args[args.indexOf('--minutes') + 1]) : 0;
const cachePath = args.includes('--cache') ? args[args.indexOf('--cache') + 1] : null;
const refreshClimate = args.includes('--climate');
const climateOnly = args.includes('--climate-only') ? args[args.indexOf('--climate-only') + 1].split(',') : null;
const today = new Date().toISOString().slice(0, 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, pause = 1100) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'herp-refit' } });
      if (res.ok) {
        await sleep(pause); // iNaturalist asks for about 1 request a second
        return await res.json();
      }
      console.error(`HTTP ${res.status} ${url}`);
      if (res.status === 429 && url.startsWith(ARCHIVE)) throw new Error('Open-Meteo daily limit');
    } catch (err) {
      if (err.message === 'Open-Meteo daily limit') throw err;
      console.error(`retry ${attempt + 1}: ${err.message}`);
    }
    await sleep(4000 * (attempt + 1));
  }
  throw new Error(`failed: ${url}`);
}

const smooth = (xs) => xs.map((_, i) => 0.25 * xs[(i + 11) % 12] + 0.5 * xs[i] + 0.25 * xs[(i + 1) % 12]);
const norm = (xs) => {
  const m = Math.max(...xs);
  return m > 0 ? xs.map((x) => x / m) : xs.map(() => 1);
};
const perEffort = (counts, effort) => {
  const tc = counts.reduce((a, b) => a + b, 0) || 1;
  const te = effort.reduce((a, b) => a + b, 0) || 1;
  return counts.map((c, i) => (effort[i] ? c / tc / (effort[i] / te) : 0));
};
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const r5 = (x) => Math.round(x * 100000) / 100000;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

const circle = (r) => `lat=${r.centre.lat}&lng=${r.centre.lng}&radius=${r.radiusKm}`;
async function months(region, taxon) {
  const t = taxon ? `&taxon_id=${taxon}` : '';
  const d = await get(`${API}/v1/observations/histogram?${circle(region)}&verifiable=true&date_field=observed&interval=month_of_year${t}`);
  return Array.from({ length: 12 }, (_, i) => d.results.month_of_year[String(i + 1)] ?? 0);
}

/** Monthly mean evening temperature and mean daily minimum at a point. */
export function climateOf(hourly) {
  // Times come back in local time (timezone parameter), e.g. 2016-01-01T20:00.
  const eve = Array.from({ length: 12 }, () => []);
  const mins = new Map();
  hourly.time.forEach((iso, i) => {
    const t = hourly.temperature_2m[i];
    if (t === null || t === undefined) return;
    const m = Number(iso.slice(5, 7)) - 1;
    const h = Number(iso.slice(11, 13));
    if (EVENING.includes(h)) eve[m].push(t);
    const day = iso.slice(0, 10);
    mins.set(day, Math.min(mins.get(day) ?? Infinity, t));
  });
  const minByMonth = Array.from({ length: 12 }, () => []);
  for (const [day, t] of mins) minByMonth[Number(day.slice(5, 7)) - 1].push(t);
  const mean = (xs) => r1(sum(xs) / xs.length);
  return { evening: eve.map(mean), dailyMin: minByMonth.map(mean) };
}

async function fetchClimate(point) {
  const p = new URLSearchParams({ latitude: point.lat, longitude: point.lng, start_date: CLIMATE_YEARS[0], end_date: CLIMATE_YEARS[1], hourly: 'temperature_2m', timezone: zoneAt(point) });
  const d = await get(`${ARCHIVE}?${p}`, 31000); // a 10-year call weighs hundreds of requests: keep under the per-minute limit
  return { ...climateOf(d.hourly), elevationM: Math.round(d.elevation), point, years: CLIMATE_YEARS.map((x) => x.slice(0, 4)).join(' to ') };
}

const isParentHere = (s, region) => s.inatRollupLat && taxonMap([s], region.centre.lat, region.centre.lng).has(s.inatRollupId);

async function main() {
  const file = JSON.parse(readFileSync(new URL('data/regional-profiles.json', ROOT)));
  const species = JSON.parse(readFileSync(new URL('data/species.json', ROOT))).species;
  const sydney = new Map(JSON.parse(readFileSync(new URL('data/activity-profiles.json', ROOT))).profiles.map((p) => [p.id, p]));
  const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath)) : {};
  const save = () => cachePath && writeFileSync(cachePath, JSON.stringify(cache));

  // Once a region's climatePoint has moved to the height its walks are at.
  if (climateOnly) {
    for (const region of file.regions.filter((r) => climateOnly.includes(r.id))) {
      region.climate = await fetchClimate(region.climatePoint ?? region.centre);
      console.log(`${region.id}: climate at ${region.climate.elevationM} m`);
      writeFileSync(new URL('data/regional-profiles.json', ROOT), `${JSON.stringify(file, null, 2)}\n`);
    }
    return;
  }

  // With 100+ regions a full pass takes hours of iNaturalist requests, so
  // --minutes N refits the regions updated longest ago until N minutes have
  // passed, saving after each one; the rest wait for the next run.
  const started = Date.now();
  const order = [...file.regions].sort((a, b) => (a.updated ?? '').localeCompare(b.updated ?? ''));
  const write = () => writeFileSync(new URL('data/regional-profiles.json', ROOT), `${JSON.stringify(file, null, 2)}\n`);
  let done = 0;
  for (const region of order) {
    if (budgetMin && Date.now() - started > budgetMin * 60000) {
      console.log(`stopped after ${budgetMin} minutes; ${order.length - done} regions wait for the next run`);
      break;
    }
    done += 1;
    if (refreshClimate || !region.climate) {
      try {
        region.climate = await fetchClimate(region.climatePoint ?? region.centre);
        console.log(`${region.id}: climate at ${region.climate.elevationM} m`);
      } catch (err) {
        // Keep the last good normals; without any, the region gets no shift.
        console.error(`${region.id}: climate not refreshed (${err.message})`);
      }
    }
    if (region.reference) continue; // the Sydney profiles themselves
    const c = (cache[region.id] ??= {});
    c.all ??= await months(region, null);
    c.herps ??= await months(region, HERPS);
    c.species ??= {};
    for (const s of species) {
      if (!c.species[s.id]) {
        // Species that share a parent record (Carpet Python) count under it where it is theirs.
        c.species[s.id] = await months(region, isParentHere(s, region) ? s.inatRollupId : s.inatTaxonId);
        save();
      }
    }
    const herpTotal = sum(c.herps);
    const out = [];
    for (const s of species) {
      const syd = sydney.get(s.id);
      if (!syd) continue;
      const m = c.species[s.id];
      const n = sum(m);
      const share = (n + SHARE_PRIOR * syd.share) / (herpTotal + SHARE_PRIOR);
      const rec = { id: s.id, records: n, share: r5(share) };
      if (n >= MIN_SEASON) {
        const w = n / (n + SHRINK);
        const raw = norm(smooth(perEffort(m, c.all)));
        rec.season = norm(raw.map((v, i) => w * v + (1 - w) * syd.season[i])).map((v) => Math.max(0.02, r2(v)));
        rec.seasonWeight = r2(w);
      }
      // Nothing new to say: leave the Sydney profile in charge.
      if (!rec.season && Math.abs(share - syd.share) < 1e-5) continue;
      out.push(rec);
    }
    region.herpRecords = herpTotal;
    region.species = out;
    region.updated = today;
    console.log(`${region.id}: ${herpTotal} herp records, ${out.length} species with regional numbers`);
    write();
  }
  file.generated = today;
  write();
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error(err); process.exit(1); });
