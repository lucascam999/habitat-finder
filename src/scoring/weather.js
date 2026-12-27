// Turn an Open-Meteo forecast into the inputs the scoring model reads.
// Pure functions, no DOM and no network, so the tests run them in Node.
//
// Expects a response requested with timezone=Australia/Sydney (or the place's
// own zone), past_days >= 10, and these hourly fields: temperature_2m,
// relative_humidity_2m, precipitation, wind_speed_10m, wind_gusts_10m,
// cloud_cover, weather_code. Daily: temperature_2m_min, sunset.

import { dayLengthMin, moonlight } from './astro.js';
import { stormLevel } from './storms.js';

export const OPEN_METEO_HOURLY = [
  'temperature_2m', 'relative_humidity_2m', 'precipitation', 'wind_speed_10m',
  'wind_gusts_10m', 'cloud_cover', 'weather_code'
];
export const OPEN_METEO_DAILY = ['temperature_2m_min', 'sunset', 'precipitation_sum'];

/** Build the Open-Meteo forecast URL for a place. */
export function forecastUrl(lat, lng, timezone = 'Australia/Sydney') {
  const p = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lng.toFixed(3),
    hourly: OPEN_METEO_HOURLY.join(','),
    daily: OPEN_METEO_DAILY.join(','),
    timezone,
    past_days: '10',
    forecast_days: '7',
    wind_speed_unit: 'kmh'
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

/**
 * Where a time sits in a forecast's list of times, or -1. Searching the list
 * itself was two thirds of the time Plan took to draw (26 Dec 2026: hundreds of
 * spots, 7 days), so each list is indexed once. A list is never edited after.
 */
const indexes = new WeakMap();
export function timeIndex(times, iso) {
  let at = indexes.get(times);
  if (!at) indexes.set(times, (at = new Map(times.map((t, i) => [t, i]))));
  return at.get(iso) ?? -1;
}

/** The forecast's label for an hour of a date; 24 and on fall on the next day. */
const labels = new Map();
function hourLabel(date, hour) {
  const key = `${date}|${hour}`;
  if (!labels.has(key)) labels.set(key, `${new Date(Date.parse(`${date}T00:00:00Z`) + hour * 3600000).toISOString().slice(0, 13)}:00`);
  return labels.get(key);
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const max = (xs) => (xs.length ? Math.max(...xs) : null);
const round1 = (x) => (x === null ? null : Math.round(x * 10) / 10);

function hhmmToMin(s) {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Resolve a window like {start: "20:00", end: "23:00"} or
 * {start: "sunrise+30", end: "sunset+0"} into minutes after local midnight.
 */
export function resolveWindow(window, sunsetMin, sunriseMin = null) {
  const one = (s) => {
    const m = /^(sunset|sunrise)([+-]\d+)$/.exec(s);
    if (m) return (m[1] === 'sunset' ? sunsetMin : sunriseMin) + Number(m[2]);
    return hhmmToMin(s);
  };
  return { start: one(window.start), end: one(window.end) };
}

const lights = new WeakMap(); // forecast -> its days worked out so far
/** Sunrise and sunset on a date, in minutes after local midnight. */
export function daylight(om, date, place) {
  if (!lights.has(om)) lights.set(om, new Map());
  const done = lights.get(om);
  const key = `${date}|${place.lat}|${place.lng}`;
  if (!done.has(key)) done.set(key, daylightOf(om, date, place));
  return done.get(key);
}
function daylightOf(om, date, place) {
  const iso = om.daily.sunset[timeIndex(om.daily.time, date)];
  const sunset = iso ? hhmmToMin(iso.slice(11, 16)) : 20 * 60;
  return { sunset, sunrise: sunset - Math.round(dayLengthMin(date, place.lat, place.lng)) };
}

/**
 * Gusts, rain and thunder hour by hour through a window. Gusts and rain carry
 * the label of the hour after (see nightInputs), so they are read one later.
 * @returns {{hour: number, gust: number|null, rain: number|null, storm: number}[]}  storm: 2 likely, 1 possible (storms.js)
 */
export function windowHours(om, date, window) {
  const sunset = om.daily.sunset[timeIndex(om.daily.time, date)];
  const win = 'startMin' in window ? { start: window.startMin, end: window.endMin } : resolveWindow(window, sunset ? hhmmToMin(sunset.slice(11, 16)) : 20 * 60);
  const out = [];
  for (let hour = Math.floor(win.start / 60); hour * 60 < win.end; hour++) {
    const i = timeIndex(om.hourly.time, `${date}T${String(hour).padStart(2, '0')}:00`);
    if (i < 0) continue;
    out.push({ hour, gust: om.hourly.wind_gusts_10m[i + 1] ?? null, rain: om.hourly.precipitation[i + 1] ?? null, storm: stormLevel(om, i) });
  }
  return out;
}

const clock = (h) => `${((h + 11) % 12) + 1}${h % 24 < 12 ? 'am' : 'pm'}`;

/**
 * Plain lines on what is forecast across several spots, for the rough weather
 * box: the gust range, storms and rain, each with its hours.
 * @param {object[][]} spots  windowHours() per spot
 * @param {number|null} gustLimit  the app's gust limit, km/h
 */
export function roughLines(spots, gustLimit = null) {
  const all = spots.flat();
  const span = (xs) => `${clock(Math.min(...xs.map((x) => x.hour)))} to ${clock(Math.max(...xs.map((x) => x.hour)) + 1)}`;
  const lines = [];
  const peaks = spots.map((s) => Math.max(...s.map((h) => h.gust ?? -1))).filter((g) => g >= 0).map(Math.round);
  if (peaks.length) {
    const lo = Math.min(...peaks);
    const hi = Math.max(...peaks);
    // The worst spot's gust in each hour, so an evening that eases shows it.
    const byHour = new Map();
    for (const h of all) if (h.gust !== null) byHour.set(h.hour, Math.max(byHour.get(h.hour) ?? 0, Math.round(h.gust)));
    const hourly = [...byHour].sort((a, b) => a[0] - b[0]).map(([h, g]) => `${g} from ${clock(h)}`).join(', ');
    lines.push(`Wind: gusts of ${lo === hi ? hi : `${lo} to ${hi}`} km/h${gustLimit !== null && hi > gustLimit ? ` (safety limit ${gustLimit})` : ''}. Strongest by hour: ${hourly}.`);
  }
  const storm = all.filter((h) => h.storm === 2);
  const maybe = all.filter((h) => h.storm === 1);
  if (storm.length) lines.push(`Storms: likely ${span(storm)}.`);
  else if (maybe.length) lines.push(`Storms: possible ${span(maybe)} (1 of 3 forecasts).`);
  const wet = all.filter((h) => h.rain >= 0.5);
  if (wet.length) lines.push(`Rain: up to ${Math.round(Math.max(...wet.map((h) => h.rain)) * 10) / 10} mm an hour, ${span(wet)}.`);
  else if (all.some((h) => h.rain !== null)) lines.push('Rain: little or none.');
  return lines;
}

// A day is tried hour by hour for its best window, so what those windows share
// is worked out once per forecast: `make` runs the first time a key is asked for.
const shared = new WeakMap();
function once(om, key, make) {
  if (!shared.has(om)) shared.set(om, new Map());
  const done = shared.get(om);
  if (!done.has(key)) done.set(key, make());
  return done.get(key);
}

/**
 * Inputs for one night and one search window.
 * @param {object} om      Open-Meteo JSON (hourly times are local, "YYYY-MM-DDTHH:MM").
 * @param {string} date    Local date "YYYY-MM-DD" of the evening scored.
 * @param {{start: string, end: string}} window
 * @param {{lat: number, lng: number}} place
 */
export function nightInputs(om, date, window, place) {
  const t = om.hourly.time;
  const idx = (iso) => timeIndex(t, iso);
  const dayIdx = timeIndex(om.daily.time, date);
  if (dayIdx < 0) throw new Error(`no daily data for ${date}`);
  const light = daylight(om, date, place);
  const win = resolveWindow(window, light.sunset, light.sunrise);

  // Hours inside the window: each hourly value stands for its whole hour.
  const hours = [];
  for (let m = Math.floor(win.start / 60) * 60; m < win.end; m += 60) {
    const i = idx(hourLabel(date, m / 60));
    if (i >= 0) hours.push(i);
  }
  if (!hours.length) throw new Error(`no hourly data in the window on ${date}`);
  const pick = (key) => hours.map((i) => om.hourly[key][i]).filter((v) => v !== null && v !== undefined);
  // Open-Meteo gives precipitation and gusts for the hour BEFORE each label
  // (label 21:00 = 8 to 9pm), so for the 8 to 11pm window read labels 21 to 23.
  const pickAfter = (key) => hours.map((i) => om.hourly[key][i + 1]).filter((v) => v !== null && v !== undefined);

  // Rain sums over 24 h and 72 h ending at the window start: labels up to
  // and including the start label (it holds the hour just before it).
  const startIso = om.hourly.time[hours[0]];
  const s = idx(startIso);
  const rainBack = (h) => {
    let mm = 0;
    for (let i = Math.max(0, s - h + 1); i <= s; i++) mm += om.hourly.precipitation[i] ?? 0;
    return mm;
  };

  // Rain in the last 10 days, for toadlets and froglets (scoring-model.json):
  // the 9 days before from daily totals, so it does not need past hours the
  // shared feed leaves out, plus this day's hours up to the window start.
  const rain10 = () => {
    const sums = om.daily.precipitation_sum;
    if (!Array.isArray(sums) || dayIdx < 9) return rainBack(240);
    const midnight = idx(`${date}T00:00`);
    let mm = 0;
    for (let d = dayIdx - 9; d < dayIdx; d++) mm += sums[d] ?? 0;
    if (midnight >= 0) for (let i = midnight + 1; i <= s; i++) mm += om.hourly.precipitation[i] ?? 0;
    return mm;
  };

  // 10-day mean of daily minimum temperature, ending on the scored date.
  const meanMin10 = once(om, `min ${date}`, () => {
    const mins = om.daily.temperature_2m_min.slice(Math.max(0, dayIdx - 9), dayIdx + 1).filter((v) => v !== null);
    return mins.length >= 5 ? round1(mean(mins)) : null;
  });

  // Daytime cloud 9am to 5pm for the dusk group.
  const cloudDay = once(om, `cloud ${date}`, () => {
    const day = [];
    for (let h = 9; h <= 17; h++) {
      const i = idx(`${date}T${String(h).padStart(2, '0')}:00`);
      if (i >= 0 && om.hourly.cloud_cover[i] !== null) day.push(om.hourly.cloud_cover[i]);
    }
    return round1(mean(day));
  });

  // The hottest it gets in daylight, 8am to 7pm: a night after a hot day has more snakes out.
  const dayMax = once(om, `day max ${date}`, () => {
    const day = [];
    for (let h = 8; h <= 19; h++) {
      const v = om.hourly.temperature_2m[idx(`${date}T${String(h).padStart(2, '0')}:00`)];
      if (Number.isFinite(v)) day.push(v);
    }
    return day.length ? round1(max(day)) : null;
  });

  // Moonlight averaged over the window, with an offset for the place's zone.
  const offsetSec = om.utc_offset_seconds ?? 0;
  const moon = hours.map((i) => once(om, `moon ${i} ${place.lat} ${place.lng}`, () => {
    const local = Date.parse(`${om.hourly.time[i]}:00Z`);
    const utc = new Date(local - offsetSec * 1000 + 30 * 60000);
    return moonlight(utc, place.lat, place.lng, om.hourly.cloud_cover[i]);
  }));

  return {
    date,
    window: { startMin: win.start, endMin: win.end, hours: hours.length },
    tempWindow: round1(mean(pick('temperature_2m'))),
    tempMax: round1(max(pick('temperature_2m'))),
    rhWindow: round1(mean(pick('relative_humidity_2m'))),
    windMax: round1(max(pick('wind_speed_10m'))),
    gustMax: round1(max(pickAfter('wind_gusts_10m'))),
    rainDuring: round1(max(pickAfter('precipitation'))),
    thunder: hours.some((i) => stormLevel(om, i) === 2) ? 1 : 0,
    rain24: round1(rainBack(24)),
    rain72: round1(rainBack(72)),
    rain240: round1(rain10()),
    meanMin10,
    dayMax,
    cloudDay,
    cloudWindow: round1(mean(pick('cloud_cover'))),
    // Where the middle of the window sits between sunrise (0) and sunset (1).
    dayPart: Math.round((((win.start + win.end) / 2 - light.sunrise) / Math.max(1, light.sunset - light.sunrise)) * 100) / 100,
    moonlight: Math.round(mean(moon) * 100) / 100
  };
}
