#!/usr/bin/env node
// What the Recently card on Today needs from before (src/recently.js): the score
// every spot was given ahead of each night and day, and the weather it then had.
// Scored by the app's own code on the shared forecast every phone reads.
//
// - A score is only kept while its night (7pm on) or day (6am on) is still to
//   come, and is never touched afterwards. Nobody's walks are in it.
// - A past night with no kept score (from before we began, or at a spot added
//   since) gets one worked out afterwards (Lucas, 30 Dec 2026): today's scoring on
//   the weather recorded for that night, without any find from that night or later. It
//   is kept apart (`b`), and the card says so. A score from before is never replaced.
// - Weather comes from the forecast's past hours. Those reach back 3 nights, so
//   for anything older the same data files are read further back. If they can't be
//   read, those nights show no score and are tried again the next day.
//
//   node scripts/recently.mjs --dir <folder>   reads and rewrites <folder>/<area>.json
//
// Run each afternoon by .github/workflows/recently.yml onto the `recently` branch.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { kindOf } from '../src/animals.js';
import { closuresFor } from '../src/closures.js';
import { NIGHTS, SCORED_KINDS, pastWeather } from '../src/recently.js';
import { createScorer } from '../src/scores.js';
import { SHARED_URL, gridKey, sharedMaxH, unpackFeed } from '../src/scoring/forecast.js';
import { regionsOf } from '../src/scoring/habitat-prior.js';
import { localDate } from '../src/scoring/live.js';
import { onLocalClock } from '../src/scoring/local-clock.js';
import { hundred } from '../src/scoring/scale.js';
import { NEW_URL, readNew, withNew } from '../src/sightings.js';
import { matchesTime } from '../src/spot-filter.js';
import { stateOf } from '../src/states.js';
import { addDays } from '../src/sydney-time.js';
import { layStorms, openData, stormsIn } from './forecast-feed.mjs';

/**
 * The scoring the kept scores are on. Change it whenever the score out of 100
 * changes what it means: scores from before are then dropped, never shown
 * beside new ones as if they were the same.
 */
export const SCALE = 'one national scale, big bush first, 1 Jan 2027';
export const PARTS = ['night', 'day'];
/** Days of weather read to work out a past night: the 7 nights, and the 10 days of rain and cold before the first. */
const PAST_DAYS = NIGHTS + 10;
/** When an outing starts, on Sydney's clock (the first in Australia to get there). */
const STARTS = { night: '19:00', day: '06:00' };

/** Outings still to come today and tomorrow, as [part, date]. */
export function toCome(today, time) {
  return [today, addDays(today, 1)].flatMap((date) => PARTS.filter((part) => date > today || time < STARTS[part]).map((part) => [part, date]));
}

/** Kept files as `${id}|${date}|${part}` -> { s, b, w, ks, kb }: the score from before, one worked out afterwards, the weather, and both scores again for each of SCORED_KINDS. Scores on another scale are left behind. */
const LISTS = ['s', 'b', 'w', 'ks', 'kb'];
export function unpack(files) {
  const out = new Map();
  let since = null;
  for (const f of files) {
    const same = f.scale === SCALE;
    if (same && f.since && (!since || f.since < since)) since = f.since;
    for (const [id, spot] of Object.entries(f.spots)) for (const part of PARTS) f.days.forEach((date, i) => out.set(`${id}|${date}|${part}`, Object.fromEntries(LISTS.map((k) => [k, same || k === 'w' ? spot[part][k]?.[i] ?? null : null]))));
  }
  return { kept: out, since };
}

/** One area's file. */
export function pack(ids, days, kept, rest) {
  const list = (id, part, k) => days.map((d) => kept.get(`${id}|${d}|${part}`)?.[k] ?? null);
  return { schemaVersion: 1, ...rest, days, spots: Object.fromEntries(ids.map((id) => [id, Object.fromEntries(PARTS.map((p) => [p, Object.fromEntries(LISTS.map((k) => [k, list(id, p, k)]))]))])) };
}

/** A site score as kept: [all, each of SCORED_KINDS], below 0 over a safety limit, null for a kind not out then. */
export function numbers(site) {
  const sign = site.vetoed ? -1 : 1;
  const one = (ten) => (Number.isFinite(ten) ? hundred(ten) * sign : null);
  return { all: one(site.ten), kinds: SCORED_KINDS.map((k) => one(site.kinds[kindOf(k).taxon]?.ten)) };
}

/**
 * The past outings to work out afterwards: no score from before, and either
 * from before scores were kept at all or at a spot that is new here. A spot we
 * did keep scores for has none on a day it was closed, and that stays so. One
 * kept before 30 Dec 2026 came without the kinds, so only those are worked out.
 */
export function toWorkOut(spots, past, kept, since, known) {
  return past.flatMap((date) => PARTS.flatMap((part) => spots
    .filter((s) => {
      const k = kept.get(`${s.id}|${date}|${part}`);
      if (!goesOut(s, part) || k?.ks || k?.kb) return false;
      return Number.isFinite(k?.s) || !since || date < since || !known.has(s.id);
    })
    .map((spot) => ({ spot, date, part }))));
}
const goesOut = (s, part) => matchesTime(s, part) && !(part === 'night' && s.openHoursOnly);

/**
 * The data as if nothing had been found from `date` on, so a night's own finds
 * never lift its score. The daily counts (local records) only come as totals, so what
 * the sightings list says was in them since then is taken off again.
 * @param {object[]} daily  data/sightings.json, the finds those counts were made with.
 */
export function withoutFindsFrom(data, date, daily) {
  const late = new Map(daily.map((f) => [f.id, f.records.filter((r) => r.observed >= date && r.grade === 'research' && r.speciesId)]));
  const records = data['local-records'].map((rec) => {
    const off = (late.get(rec.id) ?? []).filter((r) => r.observed <= rec.asOf);
    if (!off.length) return rec;
    const species = rec.species.flatMap((x) => {
      const mine = off.filter((r) => r.speciesId === x.id);
      const visits = new Set(mine.filter((r) => r.nearWalk).map((r) => `${r.observer}|${r.observed}`)).size;
      const less = { ...x, allTime: x.allTime - mine.length, last90: Math.max(0, x.last90 - mine.length), ...(x.visits ? { visits: Math.max(0, x.visits - visits) } : {}) };
      return less.allTime > 0 ? [less] : [];
    });
    return { ...rec, herpTotal: Math.max(0, rec.herpTotal - off.length), species };
  });
  return {
    ...data,
    sightings: data.sightings.map((f) => ({ ...f, records: f.records.filter((r) => r.observed < date) })),
    'local-records': records,
    'walk-logs': (data['walk-logs'] ?? []).filter((w) => w.date < date)
  };
}

async function main() {
  const at = process.argv.indexOf('--dir');
  if (at < 0) throw new Error('Usage: recently.mjs --dir <folder>');
  const dir = process.argv[at + 1];
  const { loadData, read, withWeather } = await import('./scorecard/shared.mjs');
  mkdirSync(dir, { recursive: true });
  const now = new Date();
  const today = localDate('Australia/Sydney', now);
  const time = now.toLocaleTimeString('en-GB', { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit' });
  const old = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const { kept, since } = unpack(old.map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))));
  // Spots that already had scores kept, before today's go in.
  const known = new Set([...kept.keys()].map((k) => k.split('|')[0]));

  const data = loadData();
  // The newest sightings joined in, as the live app does.
  const fresh = await fetch(NEW_URL).then((r) => (r.ok ? r.json() : null), () => null);
  const joined = fresh && readNew(fresh);
  const daily = data.sightings;
  if (joined) data.sightings = data.sightings.map((f) => withNew(f, joined, read('data/sightings').checked, today));
  const feed = await fetch(SHARED_URL).then((r) => (r.ok ? r.json() : null));
  const forecast = unpackFeed(feed);
  if (!forecast || now - Date.parse(forecast.asOf) > sharedMaxH(forecast) * 3600000) throw new Error('No recent shared forecast: nothing saved');
  const keyOf = (s) => gridKey(s.location.lat, s.location.lng);
  const spots = data.spots.filter((s) => forecast.byKey[keyOf(s)]);
  const put = (id, date, part, k, v) => { const key = `${id}|${date}|${part}`; kept.set(key, { ...kept.get(key), [k]: v }); };

  // Closed today: the app gives such a spot no score, so none is kept.
  const names = new Map(data.routes.map((r) => [r.id, (r.options || []).flatMap((o) => o.mappedNames || [])]));
  const closures = closuresFor(data.spots, data.access, [...data['park-alerts'], ...data['state-alerts']], names);
  const scorer = createScorer(data, { date: today, ...withWeather(forecast.byKey, data.spots) });
  const outings = toCome(today, time);
  let count = 0;
  let ofKinds = 0;
  for (const [part, date] of outings) {
    const out = spots.filter((s) => closures.get(s.id)?.status !== 'closed' && goesOut(s, part));
    for (const row of await scorer.scoreWeek(out, [date])) {
      const site = scorer.siteFor(row, null, part, [part]);
      const { all, kinds } = numbers(site);
      put(row.spot.id, date, part, 's', all);
      put(row.spot.id, date, part, 'ks', kinds);
      count += 1;
      if (kinds.some(Number.isFinite)) ofKinds += 1;
    }
  }
  if (Math.min(count, ofKinds) < spots.length / 2) throw new Error(`Only ${count} scores worked out, ${ofKinds} with the kinds: nothing saved`);

  const past = Array.from({ length: NIGHTS }, (_, i) => addDays(today, -1 - i));
  const fill = (spot, om) => {
    let whole = true;
    for (const date of past) for (const part of PARTS) {
      if (kept.get(`${spot.id}|${date}|${part}`)?.w) continue;
      const w = pastWeather(onLocalClock(om, stateOf(spot).timeZone), date, part);
      if (w) put(spot.id, date, part, 'w', w); else whole = false;
    }
    return whole;
  };
  const older = toWorkOut(spots.filter((s) => closures.get(s.id)?.status !== 'closed'), past, kept, since, known);
  const missing = new Set([...spots.filter((s) => !fill(s, forecast.byKey[keyOf(s)])), ...older.map((o) => o.spot)]);
  if (missing.size) {
    console.log(`${missing.size} spots lack a past night's weather or score: reading ${PAST_DAYS} days back`);
    const got = openData([...new Set([...missing].map(keyOf))].sort(), feed, PAST_DAYS);
    if (!got) console.error('::warning::The past weather could not be read: nothing worked out afterwards today');
    else {
      // The storm check reaches back a few days only. Without it a storm that night is not known, so not held against it.
      const blank = Object.fromEntries(Object.entries(got.byKey).map(([k, om]) => [k, { ...om, hourly: { ...om.hourly, weather_code: om.hourly.time.map(() => null) } }]));
      const byKey = layStorms(blank, stormsIn(feed));
      let worked = 0;
      for (const date of past) {
        const now = older.filter((o) => o.date === date && byKey[keyOf(o.spot)]);
        if (!now.length) continue;
        const then = createScorer(withoutFindsFrom(data, date, daily), { date, now: () => Date.parse(`${date}T00:00:00Z`), ...withWeather(byKey, data.spots) });
        const rows = new Map((await then.scoreWeek([...new Set(now.map((o) => o.spot))], [date])).map((row) => [row.spot.id, row]));
        for (const { spot, part } of now) {
          // No score without that night's whole weather, and the weather shown is the one it was worked out from.
          const w = pastWeather(onLocalClock(byKey[keyOf(spot)], stateOf(spot).timeZone), date, part);
          const row = rows.get(spot.id);
          if (!w || !row) continue;
          const site = then.siteFor(row, null, part, [part]);
          const { all, kinds } = numbers(site);
          if (!Number.isFinite(kept.get(`${spot.id}|${date}|${part}`)?.s)) put(spot.id, date, part, 'b', all);
          put(spot.id, date, part, 'kb', kinds);
          put(spot.id, date, part, 'w', w);
          worked += 1;
        }
      }
      for (const s of missing) if (byKey[keyOf(s)]) fill(s, byKey[keyOf(s)]);
      console.log(`${worked} past scores worked out afterwards`);
    }
  }

  const days = Array.from({ length: NIGHTS + 2 }, (_, i) => addDays(today, 1 - i)).reverse();
  const areaOf = regionsOf(spots, data['regional-profiles']);
  const byArea = new Map();
  for (const s of spots) (byArea.get(areaOf.get(s.id)) ?? byArea.set(areaOf.get(s.id), []).get(areaOf.get(s.id))).push(s.id);
  for (const f of old) rmSync(`${dir}/${f}`);
  const rest = { savedAt: now.toISOString(), scale: SCALE, since: since ?? outings.map(([, d]) => d).sort()[0] };
  for (const [area, ids] of byArea) writeFileSync(`${dir}/${area}.json`, `${JSON.stringify(pack(ids.sort(), days, kept, rest))}\n`);
  console.log(`${count} scores for ${outings.map((o) => o.join(' ')).join(', ')}; ${byArea.size} areas, scores kept since ${rest.since}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
