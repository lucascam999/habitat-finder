#!/usr/bin/env node
// What the Recently card on Today needs from before (src/recently.js): the score
// every spot was given ahead of each night and day, and the weather it then had.
// Scored by the app's own code on the shared forecast every phone reads.
//
// - A score is only kept while its night (7pm on) or day (6am on) is still to
//   come, and is never touched afterwards. Nobody's walks are in it.
// - Weather comes from the forecast's past hours. Those reach back 3 nights, so
//   anything older that is missing is asked of Open-Meteo, one place per 10 km square. A square that
//   doesn't answer is asked again the next day.
//
//   node scripts/recently.mjs --dir <folder>   reads and rewrites <folder>/<area>.json
//
// Run each afternoon by .github/workflows/recently.yml onto the `recently` branch.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { closuresFor } from '../src/closures.js';
import { NIGHTS, pastWeather } from '../src/recently.js';
import { createScorer } from '../src/scores.js';
import { SHARED_URL, batchUrl, gridKey, sharedMaxH, unpackFeed } from '../src/scoring/forecast.js';
import { regionsOf } from '../src/scoring/habitat-prior.js';
import { localDate } from '../src/scoring/live.js';
import { onLocalClock } from '../src/scoring/local-clock.js';
import { hundred } from '../src/scoring/scale.js';
import { stormCell } from '../src/scoring/storms.js';
import { NEW_URL, readNew, withNew } from '../src/sightings.js';
import { matchesTime } from '../src/spot-filter.js';
import { stateOf } from '../src/states.js';
import { addDays } from '../src/sydney-time.js';

/**
 * The scoring the kept scores are on. Change it whenever the score out of 100
 * changes what it means: scores from before are then dropped, never shown
 * beside new ones as if they were the same.
 */
export const SCALE = 'one national scale, 29 Dec 2026';
export const PARTS = ['night', 'day'];
/** When an outing starts, on Sydney's clock (the first in Australia to get there). */
const STARTS = { night: '19:00', day: '06:00' };

/** Outings still to come today and tomorrow, as [part, date]. */
export function toCome(today, time) {
  return [today, addDays(today, 1)].flatMap((date) => PARTS.filter((part) => date > today || time < STARTS[part]).map((part) => [part, date]));
}

/** Kept files as `${id}|${date}|${part}` -> { s, w }; scores on another scale are left behind. */
export function unpack(files) {
  const out = new Map();
  let since = null;
  for (const f of files) {
    const same = f.scale === SCALE;
    if (same && f.since && (!since || f.since < since)) since = f.since;
    for (const [id, spot] of Object.entries(f.spots)) for (const part of PARTS) f.days.forEach((date, i) => out.set(`${id}|${date}|${part}`, { s: same ? spot[part].s[i] : null, w: spot[part].w[i] }));
  }
  return { kept: out, since };
}

/** One area's file. */
export function pack(ids, days, kept, rest) {
  const list = (id, part, k) => days.map((d) => kept.get(`${id}|${d}|${part}`)?.[k] ?? null);
  return { schemaVersion: 1, ...rest, days, spots: Object.fromEntries(ids.map((id) => [id, Object.fromEntries(PARTS.map((p) => [p, { s: list(id, p, 's'), w: list(id, p, 'w') }]))])) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Open-Meteo's past 10 days, one place per square; a part that fails is left out. */
async function askPast(keys) {
  const out = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    const { url, keys: order } = batchUrl(keys.slice(i, i + 100));
    const ask = () => fetch(url, { headers: { 'User-Agent': 'herp-forecast-feed' } }).catch(() => null);
    let res = await ask();
    if (!res?.ok) { await sleep(65000); res = await ask(); } // over the limit for this minute
    const body = res?.ok ? await res.json() : null;
    const list = Array.isArray(body) ? body : [body];
    if (body && list.length === order.length) order.forEach((k, j) => out.set(stormCell(k), list[j]));
    else console.error(`Past weather: HTTP ${res?.status ?? 'error'} for ${order.length} places`);
    if (i + 100 < keys.length) await sleep(15000); // about 120 calls each: under 600 a minute
  }
  return out;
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

  const data = loadData();
  // The newest sightings joined in, as the live app does.
  const fresh = await fetch(NEW_URL).then((r) => (r.ok ? r.json() : null), () => null);
  const joined = fresh && readNew(fresh);
  if (joined) data.sightings = data.sightings.map((f) => withNew(f, joined, read('data/sightings').checked, today));
  const forecast = unpackFeed(await fetch(SHARED_URL).then((r) => (r.ok ? r.json() : null)));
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
  for (const [part, date] of outings) {
    const out = spots.filter((s) => closures.get(s.id)?.status !== 'closed' && matchesTime(s, part) && !(part === 'night' && s.openHoursOnly));
    for (const row of await scorer.scoreWeek(out, [date])) {
      const site = scorer.siteFor(row, null, part, [part]);
      put(row.spot.id, date, part, 's', hundred(site.ten) * (site.vetoed ? -1 : 1));
      count += 1;
    }
  }
  if (count < spots.length / 2) throw new Error(`Only ${count} scores worked out: nothing saved`);

  const past = Array.from({ length: NIGHTS }, (_, i) => addDays(today, -1 - i));
  const missing = [];
  const fill = (spot, om) => {
    let whole = true;
    for (const date of past) for (const part of PARTS) {
      if (kept.get(`${spot.id}|${date}|${part}`)?.w) continue;
      const w = pastWeather(onLocalClock(om, stateOf(spot).timeZone), date, part);
      if (w) put(spot.id, date, part, 'w', w); else whole = false;
    }
    return whole;
  };
  for (const s of spots) if (!fill(s, forecast.byKey[keyOf(s)])) missing.push(s);
  if (missing.length) {
    const cells = new Map(missing.map((s) => [stormCell(keyOf(s)), keyOf(s)]));
    console.log(`${missing.length} spots lack a past night: asking for ${cells.size} squares`);
    const got = await askPast([...cells.values()]);
    for (const s of missing) { const om = got.get(stormCell(keyOf(s))); if (om) fill(s, om); }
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
