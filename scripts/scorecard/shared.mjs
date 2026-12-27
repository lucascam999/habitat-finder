// Loading for the scorecard scripts: the app's data, checked as in the app,
// and how many people were out, from iNaturalist.
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildSchema, checkAll, DATASETS, kmBetween } from '../../src/data.js';
import { gridKey } from '../../src/scoring/forecast.js';
import { sync } from '../records/sync.mjs';
import { PARTS, averageChance } from './core.mjs';

const API = 'https://api.inaturalist.org/v1/observations';
const HERPS = '20978,26036';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}.json`, import.meta.url)));

/** Every dataset, checked against its schema (as src/load.js). */
export function loadData() {
  sync();
  const common = read('schemas/common');
  return checkAll(
    Object.fromEntries(DATASETS.map((n) => [n, read(`data/${n}`)])),
    Object.fromEntries(DATASETS.map((n) => [n, buildSchema(read(`schemas/${n}.schema`), common)]))
  ).data;
}

/** A command line option's value, or `dflt`. */
export const arg = (name, dflt = null) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : dflt);

/** The prediction files saved in a folder, oldest first. */
export function savedFiles(dir) {
  mkdirSync(dir, { recursive: true });
  return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort().map((f) => JSON.parse(gunzipSync(readFileSync(`${dir}/${f}`))));
}

export const readIf = (path, dflt) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : dflt);

async function ask(params) {
  for (let i = 1; i <= 4; i++) {
    const res = await fetch(`${API}${params}`, { headers: { 'User-Agent': 'herp-data/0.1' } }).catch(() => null);
    await sleep(1100); // iNaturalist asks for about one request a second
    if (res?.ok) return res.json();
    await sleep(5000 * i);
  }
  throw new Error('iNaturalist did not answer');
}

const HOURS = { night: '19,20,21,22,23,0,1,2,3,4', day: '6,7,8,9,10,11,12,13,14,15,16,17,18' };
const cellOf = ({ lat, lng }) => `${Math.round(lat)},${Math.round(lng)}`;

/**
 * Other wildlife (not reptiles or frogs) posted within 60 km on each date: how
 * many people were out with a camera. One request per area and part of the day.
 * Finds after midnight sit on the next date; few enough not to matter here.
 */
export async function areaEffort(outs, spotOf, from, to) {
  const got = new Map();
  for (const o of outs) {
    const spot = spotOf(o.spot);
    if (!spot) continue;
    const key = `${o.part}|${cellOf(spot.location)}`;
    if (got.has(key)) continue;
    const [lat, lng] = cellOf(spot.location).split(',');
    const body = await ask(`/histogram?${new URLSearchParams({ lat, lng, radius: 60, hour: HOURS[o.part], d1: from, d2: to, date_field: 'observed', interval: 'day', verifiable: 'true', without_taxon_id: HERPS })}`);
    got.set(key, body.results.day);
  }
  // One is added, so a day nobody posted still counts as a night that was there.
  return (id, part, date) => { const s = spotOf(id); const day = s && got.get(`${part}|${cellOf(s.location)}`); return day ? (day[date] ?? 0) + 1 : null; };
}

/** Other wildlife posted within 1 km of each spot over the dates, per part of the day. */
export async function walkEffort(spots, from, to) {
  const out = new Map();
  for (const s of spots) {
    for (const part of Object.keys(PARTS)) {
      const body = await ask(`?${new URLSearchParams({ lat: s.location.lat, lng: s.location.lng, radius: 1, hour: HOURS[part], d1: from, d2: to, verifiable: 'true', without_taxon_id: HERPS, per_page: 0 })}`);
      out.set(`${part}|${s.id}`, body.total_results);
    }
  }
  return out;
}

/** Rows for core.places(), per group: each walk's average chance, effort and outings with a find. */
export async function walkRows(files, days, spots, groupOf) {
  const chances = averageChance(files, groupOf);
  const dates = files.flatMap((f) => Object.keys(PARTS).filter((p) => f[p]).map((p) => f[p].date)).sort();
  if (!dates.length) return {};
  const have = new Set(chances.map((c) => c.spot));
  const effort = await walkEffort(spots.filter((s) => have.has(s.id)), dates[0], dates.at(-1));
  const found = new Map();
  for (const [key, day] of Object.entries(days)) {
    if (key.split('|')[1] < dates[0]) continue;
    for (const o of day.outings) for (const g of new Set(o.finds.map((f) => f.group))) found.set(`${g}|${o.spot}`, (found.get(`${g}|${o.spot}`) ?? 0) + 1);
  }
  const rows = {};
  for (const c of chances) (rows[c.group] ??= []).push({ spot: c.spot, chance: c.chance, effort: effort.get(`${c.part}|${c.spot}`) ?? 0, found: found.get(`${c.group}|${c.spot}`) ?? 0 });
  return rows;
}

/**
 * Scorer options that hand over weather already read, so the scorer asks for
 * nothing. It needs weather for every spot to start, so one without its own
 * borrows the nearest place's: leave those out of anything about the weather.
 */
export function withWeather(byKey, spots) {
  const points = Object.keys(byKey).map((k) => { const [lat, lng] = k.split(',').map(Number); return { k, lat, lng }; });
  const nearest = (p) => points.reduce((a, b) => (kmBetween(p, b) < kmBetween(p, a) ? b : a)).k;
  const all = Object.fromEntries(spots.map(({ location: p }) => { const k = gridKey(p.lat, p.lng); return [k, byKey[k] ?? byKey[nearest(p)]]; }));
  const kept = JSON.stringify({ asOf: new Date().toISOString(), source: 'Open-Meteo', byKey: all });
  return { storage: { getItem: () => kept, setItem: () => {} }, sharedUrl: null, fetcher: async () => ({ ok: false }) };
}
