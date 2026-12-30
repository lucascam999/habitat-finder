#!/usr/bin/env node
// One shared forecast for every phone (26 Dec). Each location in an
// Open-Meteo request counts as an API call, and a little more for over 14 days
// (https://open-meteo.com/en/pricing), so a phone asking for every spot cost
// about 280 calls at 229 spots and would pass the free 600 a minute at about
// 500. Instead this fetches every spot once on a schedule
// (.github/workflows/forecast.yml) and publishes one file that every phone
// and the great-night alert read. Same forecast for everyone: same answers.
//
// Since 28 Dec the weather comes from Open-Meteo's own data files
// (scripts/forecast/open_data.py), with no daily limit, so it is read again as
// soon as a new model run is out, however many spots there are. Since 29 Dec it
// is the average of three forecasts, which came closer to Australian weather
// stations than one: docs/research/forecast-check.md. `newsAt` is when a new run
// was last read, which is the age the app shows.
// Only the storm check still asks the web service: one call per 10 km square.
// If the files can't be read, every spot is asked of the web service as before.
//
//   node scripts/forecast-feed.mjs --out /tmp/forecast.json [--previous <file>] [--force]
//
// What is asked of the web service stays inside DAILY_BUDGET calls a day (the free
// limit is 10,000): every 3 hours while it fits, less often as spots grow. Spots
// the previous file lacks are added to it straight away.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchUrl, gridKey, splitStorms, unpackFeed, SOURCE } from '../src/scoring/forecast.js';
import { sunsetUtc } from '../src/scoring/astro.js';
import { addStorms, stormCell, stormCells, stormUrl, stormVotes } from '../src/scoring/storms.js';
import { OPEN_METEO_HOURLY, OPEN_METEO_DAILY } from '../src/scoring/weather.js';

export const CHUNK = 100; // locations per request: about 120 calls each, a short URL
export const DAILY_BUDGET = 7000; // of the free 10,000, leaving room for phones that fall back
export const MIN_EVERY_H = 3; // Australian models update a few times a day
const PAST_DAYS = 10;
const DAYS = PAST_DAYS + 7;

/** Open-Meteo's weight for one location (pricing page: over 14 days or 10 variables counts more). */
export const callsPerPlace = () => Math.max(1, DAYS / 14) * Math.max(1, (OPEN_METEO_HOURLY.length + OPEN_METEO_DAILY.length) / 10);

/** Hours between refreshes for this many places, and storm cells (one call each, never more than places). */
export function everyHours(places, cells = places) {
  const perRun = places * callsPerPlace() + cells;
  return Math.max(MIN_EVERY_H, Math.ceil((24 * perRun) / DAILY_BUDGET));
}

/** Pack Open-Meteo responses: times once, values per place. */
export function packFeed(byKey, asOf, everyH = MIN_EVERY_H) {
  const keys = Object.keys(byKey).sort();
  const first = byKey[keys[0]];
  const places = {};
  for (const k of keys) {
    const om = byKey[k];
    places[k] = { e: om.elevation, o: om.utc_offset_seconds, h: Object.fromEntries([...OPEN_METEO_HOURLY, ...(om.hourly.storm_votes ? ['storm_votes'] : [])].map((v) => [v, om.hourly[v]])), d: Object.fromEntries(OPEN_METEO_DAILY.map((v) => [v, om.daily[v]])) };
  }
  return { schemaVersion: 1, asOf, everyH, source: SOURCE.name, timezone: first.timezone, hourlyTime: first.hourly.time, dailyTime: first.daily.time, places };
}

/** Days of past hours in the feed. Scores look back 72 hours from the start of a day or night; the 10-day mean uses the daily values. */
export const PAST_HOURS_DAYS = 4;

/** The same forecast without the past hours nothing reads: about a third less for a phone to download. */
export function trimPast(om) {
  const today = om.daily.time.length - (DAYS - PAST_DAYS);
  const from = om.hourly.time.indexOf(`${om.daily.time[today - PAST_HOURS_DAYS]}T00:00`);
  return from > 0 ? { ...om, hourly: Object.fromEntries(Object.entries(om.hourly).map(([k, v]) => [k, v.slice(from)])) } : om;
}

/** The last feed with newly added places joined in, on the last feed's own time; null when the hours differ (a new day began). */
export function joinFeed(prev, extra) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!same(prev.hourlyTime, extra.hourlyTime) || !same(prev.dailyTime, extra.dailyTime)) return null;
  const places = { ...prev.places, ...extra.places };
  return { ...prev, places: Object.fromEntries(Object.keys(places).sort().map((k) => [k, places[k]])) };
}

/** Hours a feed made from the data files stands for: model runs come out about 6 hours apart, and GitHub starts jobs late. */
export const RUN_EVERY_H = 7;
/** With no newer model run, the feed is published again after this long, so phones know it is still the newest. */
export const STILL_NEWEST_H = 5;

/** Hours between storm checks for this many squares, inside the daily budget. */
export const stormEveryHours = (cells) => Math.max(MIN_EVERY_H, Math.ceil((24 * cells) / DAILY_BUDGET));

/** Sunset on a local date as the web service writes it: whole minutes, about 13 seconds before ours. */
export function sunsetLabel(date, key, offsetSeconds) {
  const [lat, lng] = key.split(',').map(Number);
  return new Date(sunsetUtc(date, lat, lng) - 13000 + offsetSeconds * 1000).toISOString().slice(0, 16);
}

/**
 * What each square's last storm check said, from a published feed: hour to votes, and hour to
 * ECMWF's weather code. Spots in one square share an answer, so any of them will do.
 */
export function stormsIn(feed) {
  const out = new Map();
  for (const [k, p] of Object.entries(feed?.places ?? {})) {
    const cell = stormCell(k);
    if (out.has(cell) || !p.h.storm_votes) continue;
    const by = (xs) => new Map(feed.hourlyTime.map((t, i) => [t, xs?.[i]]).filter(([, x]) => Number.isFinite(x)));
    out.set(cell, { votes: by(p.h.storm_votes), codes: by(p.h.weather_code) });
  }
  return out;
}

/** The same from the web service's answers. */
export const stormsFrom = (answers) => new Map(Object.entries(answers).map(([cell, body]) => {
  const codes = body.hourly?.weather_code_ecmwf_ifs ?? [];
  return [cell, { votes: stormVotes(body), codes: new Map((body.hourly?.time ?? []).map((t, i) => [t, codes[i]]).filter(([, x]) => Number.isFinite(x))) }];
}));

/** Lay the storm check over forecasts that came without weather codes. */
export function layStorms(byKey, storms) {
  return Object.fromEntries(Object.entries(byKey).map(([k, om]) => {
    const s = storms.get(stormCell(k));
    if (!s) return [k, om];
    const at = (m) => om.hourly.time.map((t) => m.get(t) ?? null);
    return [k, { ...om, hourly: { ...om.hourly, weather_code: at(s.codes), storm_votes: at(s.votes) } }];
  }));
}

/** Which squares to ask about now: all of them when the last check is due again, else only new ones. */
export function cellsToAsk(cells, known, checkedAt, now = Date.now()) {
  const age = (now - Date.parse(checkedAt ?? 0)) / 3600000;
  return !(age < stormEveryHours(cells.length) - 0.25) ? cells : cells.filter((c) => !known.has(c));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Every spot's weather from the data files. Null when they can't be read.
 * @param {number} [past]  Days before today, when more than the feed's own are wanted (scripts/recently.mjs).
 * @returns {{ run: string, byKey: Record<string, object> } | null}
 */
export function openData(keys, prev, past = PAST_DAYS) {
  const dir = mkdtempSync(join(tmpdir(), 'forecast-'));
  const [ask, got] = [join(dir, 'places.json'), join(dir, 'answers.json')];
  // A spot's height never changes, so it is only looked up once.
  writeFileSync(ask, JSON.stringify(Object.fromEntries(keys.map((k) => [k, prev?.places?.[k]?.e ?? null]))));
  const ran = spawnSync('python3', ['-I', fileURLToPath(new URL('./forecast/open_data.py', import.meta.url)), ask, got, '--past', String(past)], { stdio: 'inherit' });
  if (ran.status !== 0 || !existsSync(got)) return null;
  const { run, places } = JSON.parse(readFileSync(got));
  for (const [k, om] of Object.entries(places)) om.daily.sunset = om.daily.time.map((d) => sunsetLabel(d, k, om.utc_offset_seconds));
  return { run, byKey: places };
}

/** The forecasts averaged, main one first (scripts/forecast/open_data.py, which writes the same label). */
const MODELS = ['ecmwf_ifs', 'dwd_icon_global_native', 'ukmo_global_deterministic_10km'];
const TOO_OLD_H = 30;

/** The newest model runs as one label, from each one's start in seconds (null when it can't be read); null without the main one. */
export function runLabel(starts, now = Date.now()) {
  if (!starts[0]) return null;
  return starts.map((s, i) => (s && (i === 0 || now - s * 1000 <= TOO_OLD_H * 3600000) ? `${new Date(s * 1000).toISOString().slice(0, 16)}Z` : 'none')).join(' ');
}

/** The newest model runs in the data files, or null. */
async function newestRun() {
  return runLabel(await Promise.all(MODELS.map(async (m) => {
    const res = await fetch(`https://openmeteo.s3.amazonaws.com/data/${m}/static/meta.json`).catch(() => null);
    return res?.ok ? (await res.json().catch(() => null))?.last_run_initialisation_time ?? null : null;
  })));
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  const force = args.includes('--force');
  const out = opt('--out');
  const spots = JSON.parse(readFileSync(new URL('../data/spots.json', import.meta.url))).spots;
  const keys = [...new Set(spots.filter((s) => s.location).map((s) => gridKey(s.location.lat, s.location.lng)))].sort();
  const cells = stormCells(keys);
  let prev = null;
  try { prev = JSON.parse(readFileSync(opt('--previous'))); } catch { /* none yet */ }
  const ageH = (Date.now() - Date.parse(prev?.asOf ?? 0)) / 3600000;
  const added = keys.filter((k) => !prev?.places?.[k]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  const sameDay = prev?.dailyTime?.[PAST_DAYS] === today;

  const known = stormsIn(prev);
  const ask = cellsToAsk(cells, known, force ? null : prev?.stormAsOf);
  const newest = await newestRun();
  const newRun = force || !prev?.run || !sameDay || (newest && newest !== prev.run);
  if (!newRun && !added.length && !ask.length && ageH < STILL_NEWEST_H) { console.log(`nothing newer: ${ageH.toFixed(1)} h old, from the ${prev.run} run`); return; }

  if (newest) {
    // Between model runs only new spots are read, and join the ones already there.
    const got = newRun || added.length ? openData(newRun ? keys : added, prev) : { run: prev.run, byKey: {} };
    if (got && (newRun || got.run === prev.run)) {
      const answers = await askStorms(ask);
      const storms = new Map([...known, ...stormsFrom(answers)]);
      const all = ask.length === cells.length && Object.keys(answers).length === cells.length;
      const old = newRun ? {} : Object.fromEntries(keys.filter((k) => prev.places[k]).map((k) => [k, unpackFeed(prev).byKey[k]]));
      const fresh = Object.fromEntries(Object.entries(got.byKey).map(([k, om]) => [k, trimPast(om)]));
      const feed = packFeed(layStorms({ ...old, ...fresh }, storms), new Date().toISOString(), RUN_EVERY_H);
      writeFileSync(out, JSON.stringify({ ...feed, run: got.run, newsAt: newRun ? feed.asOf : (prev.newsAt ?? prev.asOf), stormAsOf: all ? feed.asOf : (prev?.stormAsOf ?? null) }));
      console.log(`${keys.length} places from the ${got.run} run, ${ask.length} storm squares asked, every ${stormEveryHours(cells.length)} h`);
      return;
    }
  }
  console.error('The data files could not be read: asking the web service');
  await fromService({ keys, cells, prev, added, ageH, force, out });
}

/** The way it was before the data files: every spot asked of the web service, as often as its daily limit allows. */
async function fromService({ keys, cells, prev, added, ageH, force, out }) {
  const every = everyHours(keys.length, cells.length);
  if (!force && prev && ageH < every - 0.25) {
    if (!added.length) { console.log(`fresh enough: ${ageH.toFixed(1)} h old, refresh every ${every} h`); return; }
    const joined = joinFeed(prev, await fetchFeed(added, stormCells(added), prev.asOf, prev.everyH));
    if (joined) { writeFileSync(out, JSON.stringify(joined)); console.log(`added ${added.length} new places to the last feed`); return; }
  }
  writeFileSync(out, JSON.stringify(await fetchFeed(keys, cells, null, every)));
  console.log(`${keys.length} places, about ${Math.round(keys.length * callsPerPlace() + cells.length)} calls, refresh every ${every} h`);
}

/** One request to the web service, tried a few times. */
async function askService(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'herp-forecast-feed' } }).catch(() => null);
    if (res?.ok) return res.json();
    console.error(`HTTP ${res?.status ?? 'error'}, retry`);
    await sleep(65000);
  }
  throw new Error('Open-Meteo did not answer: keep the last feed');
}

/** The storm check (src/scoring/storms.js), square to answer. Not fatal: what the last check said still stands. */
async function askStorms(cells) {
  const answers = {};
  try {
    for (let i = 0; i < cells.length; i += CHUNK) {
      const part = cells.slice(i, i + CHUNK);
      Object.assign(answers, splitStorms(await askService(stormUrl(part)), part));
      // One call a square: well under 600 a minute and 5,000 an hour.
      if (cells.length > CHUNK) await sleep(cells.length > 4000 ? 90000 : 15000);
    }
  } catch (err) { console.error(`Storm check incomplete: ${err.message}`); }
  if (cells.length) console.log(`storm check: ${Object.keys(answers).length} of ${cells.length} squares`);
  return answers;
}

/** Ask Open-Meteo for these places and pack the answers. No time given: now. */
async function fetchFeed(keys, cells, asOf, every) {
  const byKey = {};
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { url, keys: order } = batchUrl(keys.slice(i, i + CHUNK));
    const body = await askService(url);
    const list = Array.isArray(body) ? body : [body];
    if (list.length !== order.length) throw new Error('Open-Meteo answer does not match the request');
    order.forEach((k, j) => { byKey[k] = list[j]; });
    // About 120 calls a request, one every 30 s: well under 600 a minute.
    if (keys.length > CHUNK) await sleep(30000);
  }
  const answers = await askStorms(cells);
  const slim = Object.fromEntries(Object.entries(byKey).map(([k, om]) => [k, trimPast(om)]));
  return packFeed(addStorms(slim, answers), asOf ?? new Date().toISOString(), every);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error(err.message); process.exit(1); });
