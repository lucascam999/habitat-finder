#!/usr/bin/env node
// One shared forecast for every phone (26 Dec). Each location in an
// Open-Meteo request counts as an API call, and a little more for over 14 days
// (https://open-meteo.com/en/pricing), so a phone asking for every spot cost
// about 280 calls at 229 spots and would pass the free 600 a minute at about
// 500. Instead this fetches every spot once on a schedule
// (.github/workflows/forecast.yml) and publishes one file that every phone
// and the great-night alert read. Same forecast for everyone: same answers.
//
//   node scripts/forecast-feed.mjs --out /tmp/forecast.json [--previous <file>] [--force]
//
// Cadence adapts to the number of spots so the whole feed stays inside
// DAILY_BUDGET calls a day (the free limit is 10,000): every 3 hours while it
// fits, less often as spots grow. Skips when the previous file is newer than that.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { batchUrl, gridKey, SOURCE } from '../src/scoring/forecast.js';
import { OPEN_METEO_HOURLY, OPEN_METEO_DAILY } from '../src/scoring/weather.js';

export const CHUNK = 100; // locations per request: about 120 calls each, a short URL
export const DAILY_BUDGET = 7000; // of the free 10,000, leaving room for phones that fall back
export const MIN_EVERY_H = 3; // Australian models update a few times a day
const PAST_DAYS = 10;
const DAYS = PAST_DAYS + 7;

/** Open-Meteo's weight for one location (pricing page: over 14 days or 10 variables counts more). */
export const callsPerPlace = () => Math.max(1, DAYS / 14) * Math.max(1, (OPEN_METEO_HOURLY.length + OPEN_METEO_DAILY.length) / 10);

/** Hours between refreshes for this many places. */
export function everyHours(places) {
  const perRun = places * callsPerPlace();
  return Math.max(MIN_EVERY_H, Math.ceil((24 * perRun) / DAILY_BUDGET));
}

/** Pack Open-Meteo responses: times once, values per place. */
export function packFeed(byKey, asOf, everyH = MIN_EVERY_H) {
  const keys = Object.keys(byKey).sort();
  const first = byKey[keys[0]];
  const places = {};
  for (const k of keys) {
    const om = byKey[k];
    places[k] = { e: om.elevation, o: om.utc_offset_seconds, h: Object.fromEntries(OPEN_METEO_HOURLY.map((v) => [v, om.hourly[v]])), d: Object.fromEntries(OPEN_METEO_DAILY.map((v) => [v, om.daily[v]])) };
  }
  return { schemaVersion: 1, asOf, everyH, source: SOURCE.name, timezone: first.timezone, hourlyTime: first.hourly.time, dailyTime: first.daily.time, places };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  const out = opt('--out');
  const previous = opt('--previous');
  const spots = JSON.parse(readFileSync(new URL('../data/spots.json', import.meta.url))).spots;
  const keys = [...new Set(spots.filter((s) => s.location).map((s) => gridKey(s.location.lat, s.location.lng)))].sort();
  const every = everyHours(keys.length);
  if (!args.includes('--force') && previous && existsSync(previous)) {
    try {
      const prev = JSON.parse(readFileSync(previous));
      const ageH = (Date.now() - Date.parse(prev.asOf)) / 3600000;
      const same = keys.every((k) => prev.places?.[k]);
      if (same && ageH < every - 0.25) { console.log(`fresh enough: ${ageH.toFixed(1)} h old, refresh every ${every} h`); return; }
    } catch { /* fetch anew */ }
  }
  const byKey = {};
  for (let i = 0; i < keys.length; i += CHUNK) {
    const part = keys.slice(i, i + CHUNK);
    const { url, keys: order } = batchUrl(part);
    let body = null;
    for (let attempt = 0; attempt < 4 && !body; attempt++) {
      const res = await fetch(url, { headers: { 'User-Agent': 'habitat-finder-forecast-feed' } }).catch(() => null);
      if (res?.ok) body = await res.json();
      else { console.error(`HTTP ${res?.status ?? 'error'}, retry`); await sleep(65000); }
    }
    if (!body) throw new Error('Open-Meteo did not answer: keep the last feed');
    const list = Array.isArray(body) ? body : [body];
    if (list.length !== order.length) throw new Error('Open-Meteo answer does not match the request');
    order.forEach((k, j) => { byKey[k] = list[j]; });
    // About 120 calls a request, one every 30 s: well under 600 a minute.
    if (i + CHUNK < keys.length) await sleep(30000);
  }
  const feed = packFeed(byKey, new Date().toISOString(), every);
  writeFileSync(out, JSON.stringify(feed));
  console.log(`${keys.length} places, about ${Math.round(keys.length * callsPerPlace())} calls, refresh every ${every} h`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error(err.message); process.exit(1); });
