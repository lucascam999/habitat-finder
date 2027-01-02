// The weather of each logged walk, for the past-walks layer on the Intel
// conditions chart (Lucas, 24 Dec 2026). A timed walk uses its own hours; one
// without times uses the group's usual search hours, and says so.
//
// Weather comes from the same service and the same sums as the night review.
// Each walk is looked up once by its spot's position (never the track or a
// find) and the answer is kept on the phone.
import { readStore, writeStore } from './log-core.js';
import { addDays, localIso, pastWeatherUrl, sunsetMinutes, walkWindows, windowInputs } from './walk-core.js';
import { forecastUrl, nightInputs } from './scoring/weather.js';

export const WALK_WX_KEY = 'hf.walkWeather.v1';
const KEEP = ['tempWindow', 'rain72', 'rain24', 'rhWindow', 'windMax', 'gustMax', 'rainDuring', 'cloudWindow', 'dayMax', 'rain240', 'meanMin10', 'moonlight', 'dayPart'];
/** Kept before every condition could go on the chart: looked up once more. */
const short = (got) => [got.night, got.dusk].some((w) => w && !('moonlight' in w));
const slim = (w) => (w ? Object.fromEntries(KEEP.map((k) => [k, w[k] ?? null])) : null);
const THREE = ['ecmwf_ifs', 'icon_seamless', 'ukmo_seamless']; // as the storm check asks for them (scoring/storms.js)
const NIGHT = ['dwd_aicon_global_native', 'ecmwf_aifs025_single']; // two AI forecasts, for the temperature at night only

/** The three forecasts, and the two for the night, for a walk up to 80 days back, from pastWeatherUrl()'s address; null for an older one. */
export function threeUrl(url, date) {
  const u = new URL(url);
  if (u.hostname.startsWith('archive')) return null;
  u.searchParams.delete('past_days');
  u.searchParams.delete('forecast_days');
  u.searchParams.set('start_date', addDays(date, -10));
  u.searchParams.set('end_date', addDays(date, 1));
  u.searchParams.set('models', [...THREE, ...NIGHT].join(','));
  return u.href;
}

/**
 * Three forecasts in one answer made into one, the way the shared forecast is
 * (blend() in scripts/forecast/open_data.py; the reasons are in
 * docs/research/forecast-check.md): the average, half a degree warmer by day,
 * wind without ICON, gusts times 1.15, cloud from ECMWF, and the two AI forecasts
 * in the temperature average at night, when they are there. Null with fewer than two.
 */
export function joinThree(om, lng) {
  const has = THREE.filter((m) => om?.hourly?.[`temperature_2m_${m}`]?.some((v) => typeof v === 'number'));
  if (has.length < 2 || !has.includes(THREE[0])) return null;
  const mean = (xs) => { const v = xs.filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const of = (set, key, models = has) => om[set].time.map((_, i) => mean(models.map((m) => om[set][`${key}_${m}`]?.[i])));
  const round = (xs, dp = 1) => xs.map((x) => (x === null ? null : Math.round(x * 10 ** dp) / 10 ** dp));
  const sun = (t) => (((Number(t.slice(11, 13)) - (om.utc_offset_seconds ?? 0) / 3600 + lng / 15) % 24) + 24) % 24;
  const byDay = of('hourly', 'temperature_2m');
  const byNight = of('hourly', 'temperature_2m', [...has, ...NIGHT]);
  const warm = om.hourly.time.map((t, i) => { const h = sun(t); return byDay[i] === null ? null : h >= 17.5 || h < 5.5 ? byNight[i] : byDay[i] + (h >= 7 && h <= 16 ? 0.5 : 0); });
  const main = [THREE[0]];
  return {
    ...om,
    hourly: {
      time: om.hourly.time, temperature_2m: round(warm), relative_humidity_2m: round(of('hourly', 'relative_humidity_2m'), 0), precipitation: round(of('hourly', 'precipitation')),
      wind_speed_10m: round(of('hourly', 'wind_speed_10m', has.filter((m) => m !== 'icon_seamless'))), wind_gusts_10m: round(of('hourly', 'wind_gusts_10m').map((x) => (x === null ? null : x * 1.15))),
      cloud_cover: of('hourly', 'cloud_cover', main), weather_code: om.hourly[`weather_code_${THREE[0]}`]
    },
    daily: { time: om.daily.time, temperature_2m_min: of('daily', 'temperature_2m_min', main), precipitation_sum: of('daily', 'precipitation_sum'), sunset: om.daily[`sunset_${THREE[0]}`] ?? om.daily.sunset }
  };
}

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
