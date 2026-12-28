#!/usr/bin/env node
// Trip plans for the Explore tab: for every Explore region and every time from
// this week to about two months ahead, which three nights, which walks, and
// the chance of each species over the trip. Rules only, no AI
// (.github/workflows/trips.yml runs it each morning).
//
//   node scripts/trips/build.mjs --out trips.json --past past-nights.json [--budget 4000]
//
// Each walk is scored by the app's own model (src/scores.js):
// - nights a forecast can still see (10 days): on that forecast, leaning on
//   the usual weather more each day (TRUST in src/trips-core.js);
// - every other night: on what the weather really was at that time of year on
//   about 60 past nights (past-nights.mjs), averaged.
// How far a forecast helps, and why no seasonal outlook is used, was measured:
// docs/research/trip-plans.md.
//
// Regions come from data/explore-regions.json and walks from where they are,
// so new ones join by themselves.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spotsByRegion } from '../../src/explore-core.js';
import { buildSchema, checkAll, DATASETS } from '../../src/data.js';
import { closuresFor } from '../../src/closures.js';
import { createScorer } from '../../src/scores.js';
import { localDate } from '../../src/scoring/live.js';
import { moonlight } from '../../src/scoring/astro.js';
import { DAY_GROUP, groupInputs } from '../../src/scoring/day.js';
import { goLevel, nightOf } from '../../src/scoring/go.js';
import { regionFor, regionalContext } from '../../src/scoring/regions.js';
import { worthOf } from '../../src/scoring/site.js';
import { addStorms, stormUrl } from '../../src/scoring/storms.js';
import { gridKey, splitStorms } from '../../src/scoring/forecast.js';
import { onLocalClock } from '../../src/scoring/local-clock.js';
import { stateOf } from '../../src/states.js';
import { OPEN_METEO_DAILY, OPEN_METEO_HOURLY } from '../../src/scoring/weather.js';
import { addDays, daysBetween, timesFrom, TRIP_NIGHTS, TRUST, trustAt } from '../../src/trips-core.js';
import { sync } from '../records/sync.mjs';
import { dropMonths, fillPast, unpackNight } from './past-nights.mjs';

/** Nights that beat this many in 100 count as suiting the animals: Good or better in the app's words. */
export const SUITS = 70;
/** Past nights looked at: this many days either side of the planned date, every third one, in each past year. */
const EITHER_SIDE = 7;
const EVERY = 3;
/** Walks named by day, and spare night walks for when one closes. Judgement calls. */
const DAY_WALKS = 2;
const SPARES = 3;
/** A species under this chance over the trip is left out of its list. */
const MIN_CHANCE = 0.01;

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (x, n = 2) => (x === null ? null : Math.round(x * 10 ** n) / 10 ** n);
const utcHour = (date, hour) => new Date(Date.parse(`${date}T00:00:00+11:00`) + hour * 3600000);

/** Moonlight from 8 to 11pm on a date under this much cloud, 0 to 1. */
export const moonOn = (date, point, cloud = 0) => mean([20.5, 21.5, 22.5].map((h) => moonlight(utcHour(date, h), point.lat, point.lng, cloud)));

/** The three nights with the least moon, for times past the forecast: there the moon is all that is known. */
export function darkestStart(from, to, point) {
  const starts = Array.from({ length: Math.max(1, daysBetween(from, to) - TRIP_NIGHTS + 2) }, (_, i) => addDays(from, i));
  const moon = (s) => round(mean(nightsFrom(s).map((d) => moonOn(d, point))));
  const dark = Math.min(...starts.map(moon)) + 0.02;
  const same = starts.filter((s) => moon(s) <= dark);
  return same[Math.floor((same.length - 1) / 2)];
}
export const nightsFrom = (start) => Array.from({ length: TRIP_NIGHTS }, (_, i) => addDays(start, i));

/** Dates in past years around a planned one. */
export function pastDates(date, months) {
  const out = [];
  for (let off = -EITHER_SIDE; off <= EITHER_SIDE; off += EVERY) {
    const day = addDays(date, off).slice(5);
    for (const d of Object.keys(months[day.slice(0, 2)]?.nights ?? {})) if (d.slice(5) === day) out.push(d);
  }
  return out;
}

/** Species chances and how the night compares, from one score. Over a safety limit nothing is found. */
function readScore(score) {
  const chances = { night: {}, day: {} };
  for (const [gid, g] of Object.entries(score.groups)) {
    const part = chances[gid === DAY_GROUP ? 'day' : 'night'];
    for (const s of g.species) part[s.speciesId] = 1 - (1 - (part[s.speciesId] ?? 0)) * (1 - s.today);
  }
  const n = nightOf(score);
  return { ...chances, pct: n.overallVetoed ? 0 : n.overall, vetoed: n.overallVetoed };
}

/** Many scores of one spot as one: mean chances, the mean percentile and the share of nights that suit. */
function average(list) {
  const out = { night: {}, day: {}, pct: null, suits: null };
  for (const part of ['night', 'day']) for (const r of list) for (const [id, p] of Object.entries(r[part])) out[part][id] = (out[part][id] ?? 0) + p / list.length;
  const rated = list.filter((r) => r.pct !== null);
  if (rated.length) {
    out.pct = mean(rated.map((r) => r.pct));
    out.suits = rated.filter((r) => r.pct >= SUITS).length / rated.length;
  }
  return out;
}

/** `share` of the forecast night, the rest from the usual ones. */
function blend(forecast, usual, share) {
  if (!forecast || !share) return usual;
  const mix = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((id) => [id, share * (a[id] ?? 0) + (1 - share) * (b[id] ?? 0)]));
  const pct = forecast.pct === null || usual.pct === null ? usual.pct : share * forecast.pct + (1 - share) * usual.pct;
  return { night: mix(forecast.night, usual.night), day: mix(forecast.day, usual.day), pct, suits: usual.suits };
}

/**
 * Pick outings one at a time, each adding the most: a species already likely
 * from an earlier outing adds little, so walks with different animals win.
 * @param {{ id: string, night: string, chances: object }[]} options
 * @param {(speciesId: string) => number} worth
 */
export function pickOutings(options, count, worth) {
  const missed = {};
  const picks = [];
  let value = 0;
  while (picks.length < count) {
    let best = null;
    for (const o of options) {
      if (picks.some((p) => p.id === o.id || p.night === o.night)) continue;
      let adds = 0;
      for (const [id, p] of Object.entries(o.chances)) adds += worth(id) * (missed[id] ?? 1) * p;
      if (adds > 0 && (!best || adds > best.adds + 1e-9)) best = { o, adds };
    }
    if (!best) break;
    picks.push(best.o);
    value += best.adds;
    for (const [id, p] of Object.entries(best.o.chances)) missed[id] = (missed[id] ?? 1) * (1 - p);
  }
  return { picks, value, chances: Object.fromEntries(Object.entries(missed).map(([id, m]) => [id, 1 - m])) };
}

/** A region's plan for three nights, or null when nothing can be walked. at(spotId, date) gives its chances. */
export function planTrip({ nights, spots, at, worth }) {
  const options = (part) => spots.flatMap((s) => nights.map((night) => { const r = at(s, night); return r && { id: s.id, night, chances: r[part], r }; })).filter(Boolean);
  const byNight = options('night');
  const out = pickOutings(byNight, nights.length, worth);
  if (!out.picks.length) return null;
  const used = new Set(out.picks.map((p) => p.id));
  const byDay = pickOutings(options('day').filter((o) => !used.has(o.id)), DAY_WALKS, worth);
  const spare = pickOutings(byNight.filter((o) => !used.has(o.id)).map((o, i) => ({ ...o, night: `spare ${i}` })), SPARES, worth);
  const chances = { ...byDay.chances };
  for (const [id, p] of Object.entries(out.chances)) chances[id] = 1 - (1 - (chances[id] ?? 0)) * (1 - p);
  const rated = out.picks.map((p) => p.r);
  return {
    value: round(out.value + byDay.value),
    pct: mean(rated.map((r) => r.pct).filter((x) => x !== null)),
    suits: mean(rated.map((r) => r.suits).filter((x) => x !== null)),
    walks: [...out.picks].sort((a, b) => a.night.localeCompare(b.night)).map((p) => p.id),
    days: byDay.picks.map((p) => p.id),
    spare: spare.picks.map((p) => p.id),
    species: Object.entries(chances).filter(([, p]) => p >= MIN_CHANCE).sort((a, b) => b[1] - a[1]).map(([id, p]) => [id, round(p)])
  };
}

/** Where a region's weather is read: the weather point of the scoring region most of its walks sit in. */
export function weatherPoint(region, spots, scoring) {
  const tally = new Map();
  for (const s of spots) {
    const r = regionFor(s.location, scoring);
    if (r && !(r.reference && regionFor(region.centre, scoring) !== r)) tally.set(r, (tally.get(r) ?? 0) + 1);
  }
  const top = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { point: top?.climatePoint ?? top?.centre ?? region.centre, scoring: top };
}

/** Everything a plan rests on, joined into the file the app reads. */
export function buildTrips({ data, today, store, forecasts, closures = new Map(), log = () => {} }) {
  const scorer = createScorer(data, { date: today, learn: false, storage: null, fetcher: async () => ({ ok: false }) });
  const regions = plannedRegions(data, closures);
  const speciesById = new Map(data.species.map((s) => [s.id, s]));
  const times = timesFrom(today).map((t) => ({ ...t, basis: trustAt(daysBetween(today, t.to)) ? 'forecast' : trustAt(daysBetween(today, t.from)) ? 'part' : 'usual', trips: [] }));

  for (const region of regions) {
    const past = store.regions[region.id];
    const om = onLocalClock(forecasts[gridKey(region.point.lat, region.point.lng)], stateOf(region).timeZone) ?? null;
    if (!past) { log(`${region.id}: no past weather yet`); continue; }
    const profiles = new Map(region.spots.map((s) => [s.id, scorer.profilesAt(s)]));
    const anyProfiles = profiles.get(region.spots[0].id);
    const worth = (id) => worthOf(speciesById.get(id), anyProfiles.get(id));
    const forecastOn = new Map();
    /** This night's forecast score at a spot, or null past the forecast. */
    const forecastAt = (spot, night) => {
      if (!om || !trustAt(daysBetween(today, night))) return null;
      const key = `${spot.id}|${night}`;
      if (!forecastOn.has(key)) {
        let read = null;
        try {
          const models = scorer.modelsAt(spot, night);
          const inputs = Object.fromEntries([...models].map(([id, gm]) => [id, groupInputs(om, night, gm, region.point)]));
          const score = scorer.scoreGiven(spot, night, inputs);
          read = score && readScore(score);
        } catch { /* the forecast stops short of this night */ }
        forecastOn.set(key, read);
      }
      return forecastOn.get(key);
    };

    for (const time of times) {
      const start = time.basis === 'usual' ? darkestStart(time.from, time.to, region.point) : time.from;
      const middle = time.basis === 'usual' ? addDays(start, 1) : addDays(time.from, Math.floor(daysBetween(time.from, time.to) / 2));
      const dates = pastDates(middle, past.months);
      if (dates.length < 30) { log(`${region.id}: only ${dates.length} past nights for ${time.label}`); continue; }
      const nightsThen = dates.map((d) => {
        const [night, day] = past.months[d.slice(5, 7)].nights[d].map(unpackNight);
        night.moonlight = moonOn(middle, region.point, night.cloudWindow ?? 0);
        day.moonlight = 0;
        return Object.fromEntries([...scorer.groupModels.keys()].map((id) => [id, id === DAY_GROUP ? day : night]));
      });
      const usual = new Map(region.spots.map((s) => {
        const scores = nightsThen.map((inputs) => scorer.scoreGiven(s, middle, inputs)).filter(Boolean).map(readScore);
        return [s.id, scores.length ? average(scores) : null];
      }));
      const spots = region.spots.filter((s) => usual.get(s.id));
      if (!spots.length) continue;
      const at = (s, night) => blend(forecastAt(s, night), usual.get(s.id), trustAt(daysBetween(today, night)));
      const starts = time.basis === 'usual' ? [start] : Array.from({ length: daysBetween(time.from, time.to) - TRIP_NIGHTS + 2 }, (_, i) => addDays(time.from, i));
      const plans = starts.map((s) => ({ nights: nightsFrom(s), ...planTrip({ nights: nightsFrom(s), spots, at, worth }) })).filter((p) => p.walks);
      if (!plans.length) continue;
      const plan = plans.reduce((a, b) => (b.value > a.value ? b : a));
      time.trips.push({ region: region.id, ...plan, pct: plan.pct === null ? null : Math.round(plan.pct), suits: round(plan.suits), weather: weatherOf({ plan, om, today, nightsThen, point: region.point }) });
    }
    log(`${region.id}: ${times.map((t) => t.trips.find((x) => x.region === region.id)?.value ?? '-').join(' ')}`);
  }
  rankTrips(times);
  return { schemaVersion: 1, date: today, madeAt: new Date().toISOString(), forecastDays: TRUST.length, source: 'Open-Meteo', times: times.filter((t) => t.trips.length) };
}

/**
 * Order within a time. A trip's worth counts, and so does how close this is to
 * the region's own best time in the plans: each place comes up when it is
 * worth going, not every time because it has the most species.
 */
export function rankTrips(times) {
  const best = new Map();
  for (const t of times) for (const trip of t.trips) best.set(trip.region, Math.max(best.get(trip.region) ?? 0, trip.value));
  for (const t of times) {
    for (const trip of t.trips) trip.rank = round(trip.value * (trip.value / best.get(trip.region)) ** 4);
    t.trips.sort((a, b) => b.rank - a.rank);
  }
}

/** The weather a plan expects, for its "Why then" line. */
function weatherOf({ plan, om, today, nightsThen, point }) {
  const seen = plan.nights.every((d) => trustAt(daysBetween(today, d))) && om;
  const moon = round(mean(plan.nights.map((d) => moonOn(d, point))));
  const middle = (xs) => { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  if (seen) {
    try {
      const nights = plan.nights.map((d) => groupInputs(om, d, { window: { start: '20:00', end: '23:00' } }, point));
      return { from: 'forecast', evening: Math.round(mean(nights.map((n) => n.tempWindow))), rain72: Math.round(nights[0].rain72), gust: Math.round(Math.max(...nights.map((n) => n.gustMax ?? 0))), moon };
    } catch { /* fall through to the usual weather */ }
  }
  const nights = nightsThen.map((n) => n.frogs);
  return { from: 'usual', evening: Math.round(middle(nights.map((n) => n.tempWindow))), wet: round(nights.filter((n) => n.rain72 >= 5).length / nights.length), moon };
}

/** Explore regions with their open walks and weather point. */
export function plannedRegions(data, closures = new Map()) {
  const scoring = data['regional-profiles'];
  const found = spotsByRegion(data['explore-regions'], data.spots);
  const groupModels = new Map(data['scoring-model'].map((g) => [g.id, g]));
  const context = regionalContext(scoring, new Map(), groupModels);
  return data['explore-regions'].map((r) => {
    const spots = found.get(r.id).filter((s) => closures.get(s.id)?.status !== 'closed');
    const { point, scoring: home } = weatherPoint(r, spots, scoring);
    return { ...r, spots, point, models: (date) => context.modelsFor(home, date) };
  }).filter((r) => r.spots.length);
}

/** The app's data, checked as the app checks it. */
export function loadData() {
  sync();
  const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}.json`, import.meta.url)));
  const common = read('schemas/common');
  return checkAll(Object.fromEntries(DATASETS.map((n) => [n, read(`data/${n}`)])), Object.fromEntries(DATASETS.map((n) => [n, buildSchema(read(`schemas/${n}.schema`), common)]))).data;
}

/** Past weather stops filling after this long, well inside the job's 45 minutes, so what it has is always saved. */
const FILL_MINUTES = 25;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** One request, kept under Open-Meteo's 600 calls a minute. A refusal is tried again a few times, then given up. */
async function ask(url, calls = 1) {
  for (let tries = 0; tries < 5; tries++) {
    let lost = '';
    const res = await fetch(url, { headers: { 'User-Agent': 'herp-trip-plans', Connection: 'close' }, signal: AbortSignal.timeout(120000) })
      .catch((err) => { lost = err.cause?.code || err.name; return null; });
    if (res?.ok) { const body = await res.json(); await sleep(Math.min(60000, calls * 120)); return body; }
    const why = await res?.json().catch(() => null);
    console.error(`HTTP ${res?.status ?? 'error'} ${why?.reason ?? lost}`);
    if (/daily/i.test(why?.reason ?? '')) break;
    // A dropped connection is not a refusal: the first is tried again straight away.
    if (!res && tries === 0) { await sleep(3000); continue; }
    await sleep(65000);
  }
  throw new Error('Open-Meteo did not answer');
}

/** The coming nights at each region's weather point, storms compared across three models as in the app. */
export async function fetchForecasts(points, get = ask) {
  const keys = [...new Set(points.map((p) => gridKey(p.lat, p.lng)))].sort();
  const at = keys.map((k) => k.split(','));
  const p = new URLSearchParams({
    latitude: at.map((x) => x[0]).join(','), longitude: at.map((x) => x[1]).join(','),
    hourly: OPEN_METEO_HOURLY.join(','), daily: OPEN_METEO_DAILY.join(','), timezone: 'Australia/Sydney',
    past_days: '10', forecast_days: String(TRUST.length + 1), wind_speed_unit: 'kmh'
  });
  const body = await get(`https://api.open-meteo.com/v1/forecast?${p}`, keys.length * 1.5);
  const byKey = Object.fromEntries((Array.isArray(body) ? body : [body]).map((om, i) => [keys[i], om]));
  if (Object.keys(byKey).length !== keys.length) throw new Error('forecast answer does not match the request');
  const cells = [...new Set(keys.map((k) => k.split(',').map((x) => (Math.round(x * 10) / 10).toFixed(1)).join(',')))].sort();
  try {
    return addStorms(byKey, splitStorms(await get(stormUrl(cells), cells.length), cells));
  } catch (err) {
    console.error(`Storm check left out: ${err.message}`);
    return byKey;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, or = null) => (args.includes(k) ? args[args.indexOf(k) + 1] : or);
  const today = opt('--date', localDate());
  const data = loadData();
  const routeNames = new Map(data.routes.map((r) => [r.id, (r.options || []).flatMap((o) => o.mappedNames || [])]));
  const closures = closuresFor(data.spots, data.access, data['park-alerts'], routeNames);
  const regions = plannedRegions(data, closures);

  const pastFile = opt('--past');
  const store = pastFile && existsSync(pastFile) ? JSON.parse(readFileSync(pastFile)) : { schemaVersion: 1, source: 'Open-Meteo archive (ERA5), CC BY 4.0', regions: {} };
  const months = [...new Set([-EITHER_SIDE, ...Array.from({ length: 12 }, (_, i) => i * 7), 84].map((d) => Number(addDays(today, d).slice(5, 7))))];
  try {
    await fillPast(store, regions, months, { get: ask, today, budget: Number(opt('--budget', 4000)), until: Date.now() + FILL_MINUTES * 60000 });
  } catch (err) {
    console.error(`Past weather incomplete, using what is saved: ${err.message}`);
  }
  if (pastFile) writeFileSync(pastFile, JSON.stringify(dropMonths(store, months)));

  const forecasts = await fetchForecasts(regions.map((r) => r.point));
  const file = buildTrips({ data, today, store, forecasts, closures, log: console.log });
  const planned = new Set(file.times.flatMap((t) => t.trips.map((x) => x.region)));
  console.log(`${planned.size} of ${regions.length} regions planned, ${file.times.length} times`);
  if (planned.size < regions.length / 2) throw new Error('under half the regions have a plan: keep the last file');
  writeFileSync(opt('--out'), JSON.stringify(file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((err) => { console.error(err.message); process.exit(1); });
