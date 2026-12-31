// The weather of each logged walk, for the past-walks layer on the Intel
// conditions chart (Lucas, 24 Dec 2026). A timed walk uses its own hours; one
// without times uses the group's usual search hours, and says so.
//
// Weather comes from the same service and the same sums as the night review.
// Each walk is looked up once by its spot's position (never the track or a
// find) and the answer is kept on the phone.
import { readStore, writeStore } from './log-core.js';
import { localIso, pastWeatherUrl, sunsetMinutes, walkWindows, windowInputs } from './walk-core.js';
import { forecastUrl, nightInputs } from './scoring/weather.js';

export const WALK_WX_KEY = 'hf.walkWeather.v1';
const KEEP = ['tempWindow', 'rain72', 'rain24', 'rhWindow', 'windMax', 'gustMax', 'rainDuring', 'cloudWindow', 'dayMax', 'rain240', 'meanMin10', 'moonlight', 'dayPart'];
/** Kept before every condition could go on the chart: looked up once more. */
const short = (got) => [got.night, got.dusk].some((w) => w && !('moonlight' in w));
const slim = (w) => (w ? Object.fromEntries(KEEP.map((k) => [k, w[k] ?? null])) : null);
const isTimed = (log) => Boolean(log.startedAt && log.endedAt);

/** Changes when the walk's date, place or times are edited, so it is looked up again. */
export const weatherKey = (log, loc) => [log.date, loc.lat.toFixed(3), loc.lng.toFixed(3), log.startedAt || '', log.endedAt || ''].join('|');

/**
 * Night and dusk inputs for one walk from an Open-Meteo reply. Null for a part
 * of the evening a timed walk was not out for.
 * @param {{night: object, dusk: object}} usual  search windows for walks with no times
 */
export function walkInputs(om, log, loc, usual) {
  if (isTimed(log)) {
    const win = walkWindows(log.date, log.startedAt, log.endedAt, sunsetMinutes(om, log.date));
    return { night: slim(windowInputs(om, log.date, win.night, loc)), dusk: slim(windowInputs(om, log.date, win.dusk, loc)) };
  }
  return { night: slim(nightInputs(om, log.date, usual.night, loc)), dusk: slim(nightInputs(om, log.date, usual.dusk, loc)) };
}

/** Until half a day after the walk the last hours are still a forecast, so they are asked for again. */
const settled = (log, now) => now > Date.parse(log.endedAt || localIso(log.date, '23:00')) + 12 * 3600000;

/**
 * Weather for every walk with a known place.
 * @param {object[]} logs
 * @param {{locOf: (log: object) => {lat: number, lng: number}|null, usual: object, today: string, store?: Storage, fetcher?: Function, now?: number}} o
 * @returns {Promise<Map<string, {night: object|null, dusk: object|null}>>} by log id; a walk whose lookup failed is left out.
 */
export async function loadWalkWeather(logs, { locOf, usual, today, store = globalThis.localStorage, fetcher = (u) => fetch(u), now = Date.now() }) {
  const had = readStore(store, WALK_WX_KEY, {});
  const keep = {};
  const out = new Map();
  await Promise.all(logs.map(async (log) => {
    const loc = locOf(log);
    if (!loc) return;
    const key = weatherKey(log, loc);
    let got = had[key];
    if (!got?.settled || short(got)) {
      try {
        const res = await fetcher(pastWeatherUrl(forecastUrl(loc.lat, loc.lng), log.date, today));
        const om = res.ok ? await res.json() : null;
        if (om?.hourly?.time && om.daily?.time) got = { ...walkInputs(om, log, loc, usual), settled: settled(log, now) };
      } catch (err) {
        console.info('[habitat-finder] weather of a past walk not available', err.message);
      }
    }
    if (!got) return;
    keep[key] = got;
    out.set(log.id, { night: got.night, dusk: got.dusk });
  }));
  // Walks since deleted or edited drop out here; a failed lookup loses nothing.
  writeStore(store, WALK_WX_KEY, keep);
  return out;
}

// Judgement call, said on the chart: how close to the best square counts as
// right, and how far off counts as wrong.
export const RIGHT = 0.75;
export const WRONG = 0.4;
export const fitOf = (v) => (v >= RIGHT ? 'right' : v < WRONG ? 'wrong' : 'between');

/**
 * One row per walk for a species, newest first.
 * lives: the species is listed at that spot, or he found it there. Only those
 * walks count, because perfect weather in the wrong place says nothing.
 * @param {string[]} inputs  the two conditions on the chart
 * @param {(wx: object) => number} valueAt  chart value 0 to 1
 */
export function walkRows(logs, weather, { speciesId, dusk = false, inputs, valueAt, listedAt }) {
  const rows = [];
  for (const log of logs) {
    const wx = weather.get(log.id)?.[dusk ? 'dusk' : 'night'];
    if (!wx || !inputs.every((k) => Number.isFinite(wx[k]))) continue;
    const find = (log.found || []).find((f) => f.speciesId === speciesId);
    if (find?.guess) continue; // only a sound guess: neither found nor missed
    const v = valueAt(wx);
    rows.push({ id: log.id, date: log.date, log, wx, v, fit: fitOf(v), how: find?.how ?? null, lives: Boolean(find) || listedAt(log), timed: isTimed(log) });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** Counts over the walks where the species lives. */
export function tally(rows) {
  const here = rows.filter((r) => r.lives);
  const n = (fit) => here.filter((r) => r.fit === fit).length;
  return { walks: here.length, right: n('right'), between: n('between'), wrong: n('wrong'), found: here.filter((r) => r.how).length, foundRight: here.filter((r) => r.how && r.fit === 'right').length, elsewhere: rows.length - here.length };
}
