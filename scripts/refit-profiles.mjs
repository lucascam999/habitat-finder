#!/usr/bin/env node
// Rebuild data/activity-profiles.json from iNaturalist, so the model keeps
// learning as new records come in. Run by .github/workflows/refit.yml weekly,
// or by hand: node scripts/refit-profiles.mjs [--cache /tmp/inat-cache.json]
//
// Method (docs/research/scoring-model.md has the reasoning):
// 1. Season: each species' records per month divided by all-taxa records per
//    month in the same box. Dividing by everyone's records removes general
//    observer effort (target-group correction, Phillips et al. 2009).
// 2. Hour: the same, by local hour of observation.
// 3. Small samples lean on their group's pooled curve: weight n / (n + 60).
// 4. Base find rate p2: among "herp nights" (one observer, one evening, one
//    2 km cell, 2+ herp records after 6pm) in cells where the species has ever
//    been recorded, the share that logged it. Day reptiles use outings by
//    day (7am to 7pm) instead. People skip common species and
//    some nights are short, so this undercounts. Group floors in FLOORS are
//    judgement calls until Lucas's walk logs calibrate them.

// 5. Time of night (afterSunset): the same effort-corrected method as 2, by
//    hours after that day's sunset instead of by the clock, so a December
//    evening is not judged by June records. Feeds the best times chart.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { sunsetUtc } from '../src/scoring/astro.js';
import { AFTER_SUNSET_FROM, AFTER_SUNSET_HOURS } from '../src/scoring/night-clock.js';

const ROOT = new URL('../', import.meta.url);
const BOX = { nelat: -33.4, nelng: 151.4, swlat: -34.2, swlng: 150.6 };
const API = 'https://api.inaturalist.org';
const HERPS = '20978,26036'; // Amphibia, Reptilia
const SHRINK = 60;
const CELL = 0.02; // degrees, about 2 km
// Floors (judgement calls). Frogs are mostly heard, and iNaturalist undercounts
// calls, so common callers (share of herp records 1% or more) start at 0.5,
// below the 0.70 per-visit night detection in Heard et al. 2006. Day snakes share
// the night snakes' floor: nobody skips logging one, so few finds means rarely found.
const FLOORS = { frogs: 0.15, frogsCommon: 0.5, snakes: 0.03, geckos: 0.1, dusk: 0.1, daySnakes: 0.03 };
const CEILING = 0.9;

const args = process.argv.slice(2);
const cachePath = args.includes('--cache') ? args[args.indexOf('--cache') + 1] : null;
const today = new Date().toISOString().slice(0, 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path) {
  const url = `${API}${path}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'herp-refit' } });
      if (res.ok) {
        await sleep(1100); // iNaturalist asks for about 1 request a second
        return await res.json();
      }
      console.error(`HTTP ${res.status} ${url}`);
    } catch (err) {
      console.error(`retry ${attempt + 1}: ${err.message}`);
    }
    await sleep(4000 * (attempt + 1));
  }
  throw new Error(`failed: ${url}`);
}

const box = new URLSearchParams(Object.entries(BOX).map(([k, v]) => [k, String(v)])).toString();

async function monthHistogram(taxonIds) {
  const t = taxonIds ? `&taxon_id=${taxonIds}` : '';
  const d = await get(`/v1/observations/histogram?${box}&verifiable=true&date_field=observed&interval=month_of_year${t}`);
  return Array.from({ length: 12 }, (_, i) => d.results.month_of_year[String(i + 1)] ?? 0);
}

// Hourly time series of every record in UTC since 2015.
async function hourlyEffort() {
  const d = await get(`/v1/observations/histogram?${box}&verifiable=true&date_field=observed&interval=hour&d1=2015-01-01`);
  return Object.entries(d.results.hour).filter(([, n]) => n);
}

/** Folded into Sydney local hours. */
function allTaxaHours(effort) {
  const fmt = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', hourCycle: 'h23' });
  const hours = new Array(24).fill(0);
  for (const [iso, n] of effort) hours[Number(fmt.format(new Date(iso)))] += n;
  return hours;
}

// Sunset in the middle of the box, by local date.
const MID = { lat: (BOX.nelat + BOX.swlat) / 2, lng: (BOX.nelng + BOX.swlng) / 2 };
const sunsets = new Map();
const EVENING = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Hours from the evening's sunset to a UTC time in ms (mornings count from the evening before). */
function sinceSunset(ms) {
  const date = EVENING.format(new Date(ms - 9 * 3600000)); // up to 9am belongs to the night before
  if (!sunsets.has(date)) sunsets.set(date, sunsetUtc(date, MID.lat, MID.lng));
  return (ms - sunsets.get(date)) / 3600000;
}
const nightBins = () => new Array(AFTER_SUNSET_HOURS).fill(0);

/** Effort per hour after sunset: each clock hour is shared between the two bins it straddles. */
function effortAfterSunset(effort) {
  const bins = nightBins();
  for (const [iso, n] of effort) {
    const from = sinceSunset(Date.parse(iso)) - AFTER_SUNSET_FROM;
    const i = Math.floor(from);
    const f = from - i;
    if (i >= 0 && i < bins.length) bins[i] += n * (1 - f);
    if (i + 1 >= 0 && i + 1 < bins.length) bins[i + 1] += n * f;
  }
  return bins;
}

async function herpRecords(cache, save) {
  // Resumable: progress is kept in the cache so a stopped run picks up again.
  cache.herpsPartial ??= { idAbove: 0, out: [] };
  const out = cache.herpsPartial.out;
  let idAbove = cache.herpsPartial.idAbove;
  const fields = 'id,user.id,time_observed_at,location,taxon.id,taxon.ancestor_ids';
  for (;;) {
    const d = await get(`/v2/observations?${box}&verifiable=true&taxon_id=${HERPS}&per_page=200&order_by=id&order=asc&id_above=${idAbove}&fields=${fields}`);
    if (!d.results.length) break;
    for (const o of d.results) {
      out.push({
        user: o.user?.id ?? null,
        time: o.time_observed_at ?? null,
        loc: o.location ?? null,
        taxa: o.taxon ? [o.taxon.id, ...(o.taxon.ancestor_ids ?? [])] : []
      });
    }
    idAbove = d.results[d.results.length - 1].id;
    cache.herpsPartial.idAbove = idAbove;
    if (out.length % 5000 < 200) {
      console.error(`${out.length} herp records`);
      save();
    }
  }
  return out;
}

const smooth = (xs) => xs.map((_, i) => 0.25 * xs[(i + xs.length - 1) % xs.length] + 0.5 * xs[i] + 0.25 * xs[(i + 1) % xs.length]);
/** Smoothing for a run of hours that does not wrap round. */
const smoothRun = (xs) => xs.map((x, i) => 0.25 * (xs[i - 1] ?? x) + 0.5 * x + 0.25 * (xs[i + 1] ?? x));
const norm = (xs) => {
  const m = Math.max(...xs);
  return m > 0 ? xs.map((x) => x / m) : xs.map(() => 1);
};
const perEffort = (counts, effort) => {
  const tc = counts.reduce((a, b) => a + b, 0) || 1;
  const te = effort.reduce((a, b) => a + b, 0) || 1;
  return counts.map((c, i) => (effort[i] ? c / tc / (effort[i] / te) : 0));
};
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;

/** Local hour and evening date from an ISO time with offset, e.g. 2026-12-12T21:49:00+10:00. */
function localParts(iso) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})/.exec(iso);
  if (!m) return null;
  const hour = Number(m[2]);
  let evening = m[1];
  if (hour < 6) {
    const d = new Date(`${m[1]}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    evening = d.toISOString().slice(0, 10);
  }
  return { hour, evening };
}

async function main() {
  const species = JSON.parse(readFileSync(new URL('data/species.json', ROOT))).species;
  const calling = new Map();
  // Find rates from published surveys, never gone below: a threatened species'
  // iNaturalist places are shifted by kilometres, so its 2 km cells mean little.
  const surveyed = new Map();
  try {
    for (const p of JSON.parse(readFileSync(new URL('data/species-profiles.json', ROOT))).profiles) {
      if (p.callingRecordsByMonth) calling.set(p.id, p.callingRecordsByMonth.counts);
      if (p.surveyDetection) surveyed.set(p.id, p.surveyDetection.twoHours);
    }
  } catch { /* optional */ }

  const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath)) : {};
  const save = () => { if (cachePath) writeFileSync(cachePath, JSON.stringify(cache)); };
  cache.allMonths ??= await monthHistogram(null);
  cache.effort ??= await hourlyEffort();
  cache.months ??= {};
  for (const s of species) {
    if (!cache.months[s.id]) cache.months[s.id] = await monthHistogram(s.inatTaxonId);
  }
  save();
  if (!cache.herps) {
    cache.herps = await herpRecords(cache, save);
    delete cache.herpsPartial;
    save();
  }

  const { allMonths, herps } = cache;
  const allHours = allTaxaHours(cache.effort);
  const allNight = effortAfterSunset(cache.effort);
  const groupOf = (s) => (s.activity === 'diurnal' ? 'dusk' : s.group);

  // Per species: hour counts, present cells; per visit: herp-night sets.
  const hours = new Map(species.map((s) => [s.id, new Array(24).fill(0)]));
  const nights = new Map(species.map((s) => [s.id, nightBins()]));
  const cells = new Map(species.map((s) => [s.id, new Set()]));
  const visits = new Map();
  const cellOf = (loc) => {
    const [lat, lng] = loc.split(',').map(Number);
    return `${Math.floor(lat / CELL)}:${Math.floor(lng / CELL)}`;
  };
  for (const r of herps) {
    const hits = species.filter((s) => r.taxa.includes(s.inatTaxonId));
    const cell = r.loc ? cellOf(r.loc) : null;
    const lp = r.time ? localParts(r.time) : null;
    const bin = lp ? Math.floor(sinceSunset(Date.parse(r.time)) - AFTER_SUNSET_FROM) : -1;
    for (const s of hits) {
      if (cell) cells.get(s.id).add(cell);
      if (lp) hours.get(s.id)[lp.hour]++;
      if (bin >= 0 && bin < AFTER_SUNSET_HOURS && r.time >= '2015') nights.get(s.id)[bin]++;
    }
    // Night visits (6pm to 3am) for night groups; day visits (7am to 7pm) for
    // the day group (id dusk).
    const kinds = [];
    if (lp && (lp.hour >= 18 || lp.hour < 3)) kinds.push('night');
    if (lp && lp.hour >= 7 && lp.hour < 19) kinds.push('day');
    if (cell && r.user) {
      for (const kind of kinds) {
        const key = `${kind}|${r.user}|${lp.evening}|${cell}`;
        if (!visits.has(key)) visits.set(key, { kind, cell, n: 0, species: new Set() });
        const v = visits.get(key);
        v.n++;
        for (const s of hits) v.species.add(s.id);
      }
    }
  }
  const herpNights = [...visits.values()].filter((v) => v.n >= 2);
  const nightCount = herpNights.filter((v) => v.kind === 'night').length;
  const totalHerps = herps.length;

  // Raw effort-corrected curves per species, then pooled per group.
  const raw = new Map();
  for (const s of species) {
    const m = cache.months[s.id];
    const h = hours.get(s.id);
    raw.set(s.id, {
      n: m.reduce((a, b) => a + b, 0),
      nTimed: h.reduce((a, b) => a + b, 0),
      season: norm(smooth(perEffort(m, allMonths))),
      hour: norm(smooth(perEffort(h, allHours))),
      nNight: nights.get(s.id).reduce((a, b) => a + b, 0),
      night: norm(smoothRun(perEffort(nights.get(s.id), allNight)))
    });
  }
  const pooled = {};
  for (const g of ['frogs', 'snakes', 'geckos', 'dusk']) {
    const members = species.filter((s) => groupOf(s) === g);
    const m = new Array(12).fill(0);
    const h = new Array(24).fill(0);
    const e = nightBins();
    for (const s of members) {
      cache.months[s.id].forEach((v, i) => { m[i] += v; });
      hours.get(s.id).forEach((v, i) => { h[i] += v; });
      nights.get(s.id).forEach((v, i) => { e[i] += v; });
    }
    pooled[g] = { season: norm(smooth(perEffort(m, allMonths))), hour: norm(smooth(perEffort(h, allHours))), night: norm(smoothRun(perEffort(e, allNight))) };
  }

  // A species with no records in the Sydney box keeps the profile it has:
  // those were set by hand from FrogID calling months, studies or a borrowed
  // group curve, and the pooled curve here would only wipe them.
  const before = new Map(existsSync(new URL('data/activity-profiles.json', ROOT))
    ? JSON.parse(readFileSync(new URL('data/activity-profiles.json', ROOT))).profiles.map((p) => [p.id, p])
    : []);
  const profiles = species.map((s) => {
    const g = groupOf(s);
    const r = raw.get(s.id);
    if (r.n === 0 && before.has(s.id)) return before.get(s.id);
    const ws = r.n / (r.n + SHRINK);
    const wh = r.nTimed / (r.nTimed + SHRINK);
    let season = r.season.map((v, i) => ws * v + (1 - ws) * pooled[g].season[i]);
    const basis = [`${r.n} records (season weight ${r2(ws)})`, `${r.nTimed} timed`];
    if (calling.has(s.id)) {
      const c = norm(smooth(calling.get(s.id)));
      season = season.map((v, i) => (v + c[i]) / 2);
      basis.push('season averaged with Lemckert and Mahony 2008 calling records');
    }
    season = norm(season).map((v) => Math.max(0.02, r2(v)));
    const hour = norm(r.hour.map((v, i) => wh * v + (1 - wh) * pooled[g].hour[i])).map(r2);
    const wn = r.nNight / (r.nNight + SHRINK);
    const afterSunset = norm(r.night.map((v, i) => wn * v + (1 - wn) * pooled[g].night[i])).map(r2);

    const present = cells.get(s.id);
    const kind = g === 'dusk' ? 'day' : 'night';
    const nightsHere = herpNights.filter((v) => v.kind === kind && present.has(v.cell));
    const withS = nightsHere.filter((v) => v.species.has(s.id)).length;
    const floor = g === 'frogs' && r.n / Math.max(1, totalHerps) >= 0.01 ? FLOORS.frogsCommon : g === 'dusk' && s.taxon === 'snake' ? FLOORS.daySnakes : FLOORS[g];
    // Empirical rate with a weak pull to the floor when visits are few.
    const rate = (withS + 2 * floor) / (nightsHere.length + 2);
    const p2 = Math.min(CEILING, Math.max(floor, rate, surveyed.get(s.id) ?? 0));
    basis.push(`found on ${withS} of ${nightsHere.length} herp ${kind === 'day' ? 'days' : 'nights'} in its 2 km cells; floor ${floor}${surveyed.has(s.id) ? `; published surveys ${surveyed.get(s.id)}` : ''}`);
    return {
      id: s.id,
      season,
      hour,
      afterSunset,
      share: r4(r.n / Math.max(1, totalHerps)),
      p2: r2(p2),
      records: { total: r.n, timed: r.nTimed, evening: r.nNight, herpNights: nightsHere.length, nightsWithSpecies: withS },
      basis: basis.join('; '),
      updated: today
    };
  });

  writeFileSync(new URL('data/activity-profiles.json', ROOT), `${JSON.stringify({ schemaVersion: 1, profiles }, null, 2)}\n`);
  console.error(`wrote ${profiles.length} profiles from ${totalHerps} herp records, ${nightCount} herp nights`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
