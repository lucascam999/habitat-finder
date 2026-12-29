#!/usr/bin/env node
// The light check for new sightings, every couple of hours
// (.github/workflows/new-sightings.yml). The daily job reads every spot, about
// 6 requests each. This asks iNaturalist once for the whole area, for wild
// reptile and frog records added or changed since that daily read, and sorts
// them to spots here: usually one request in all.
//
// It writes only what the daily file (data/sightings.json) does not have yet,
// to the `sightings` branch, so it never touches main or needs a new deploy.
// The app joins the two (src/sightings.js withNew). If the daily job fails, the
// window simply reaches further back, so new finds still show.
//
// Same privacy rules as the daily feed, through the same toRecord(): no
// coordinates, no place names, obscured records stay obscured.
//
//   node scripts/new-sightings.mjs --out /tmp/new-sightings.json
import { readFileSync, writeFileSync } from 'node:fs';
import { kmBetween } from '../src/data.js';
import { taxonMap } from '../src/scoring/local.js';
import { sync } from './records/sync.mjs';
import { daysBack, forScores, toRecord } from './sightings-feed.mjs';
import { unread } from './sightings-turn.mjs';

const API = 'https://api.inaturalist.org/v1/observations';
const HERPS = '20978,26036'; // Amphibia, Reptilia
const PAGE = 200;
const MAX_PAGES = 40;
const radiusOf = (spot) => spot.sightings?.radiusKm ?? 2;

/** The start of the daily read's day in Sydney (daylight saving, the earlier of the two offsets). */
export const sinceOf = (base) => `${base}T00:00:00+11:00`;

/** Box round every spot and its radius. */
export function areaOf(spots) {
  const lats = spots.map((s) => s.location.lat);
  const lngs = spots.map((s) => s.location.lng);
  const pad = Math.max(...spots.map(radiusOf)) / 85; // degrees, wide enough for longitude too down to 40 S
  return { swlat: Math.min(...lats) - pad, swlng: Math.min(...lngs) - pad, nelat: Math.max(...lats) + pad, nelng: Math.max(...lngs) + pad };
}

export function areaUrl(spots, base, today, idAbove = 0) {
  return `${API}?${new URLSearchParams({
    ...areaOf(spots), taxon_id: HERPS, quality_grade: 'research,needs_id', captive: 'false', verifiable: 'true',
    d1: daysBack(today, 90), updated_since: sinceOf(base), order_by: 'id', order: 'asc', id_above: idAbove, per_page: PAGE
  })}`;
}

/**
 * What each spot has that the daily file does not: records posted since, and
 * listed ones whose identification changed.
 * @returns {Record<string, object[]>} spot id to records
 */
export function newBySpot(observations, spots, daily, byTaxon, { routes = new Map(), threatened = new Set() } = {}) {
  const since = Date.parse(sinceOf(daily.checked));
  const listed = new Map(daily.spots.map((f) => [f.id, new Map(f.records.map((r) => [r.url, JSON.stringify(r)]))]));
  const out = {};
  for (const o of observations) {
    if (!o.taxon || !o.location || !/^\d{4}-\d{2}-\d{2}$/.test(o.observed_on || '')) continue;
    const [lat, lng] = o.location.split(',').map(Number);
    const plain = toRecord(o, byTaxon);
    for (const spot of spots) {
      const have = listed.get(spot.id);
      if (!have || kmBetween({ lat, lng }, spot.location) > radiusOf(spot)) continue;
      const rec = forScores(o, plain, spot, { route: routes.get(spot.id), threatened });
      const old = have.get(rec.url);
      // An old post the daily file leaves out (it keeps the newest 100) is already in that spot's total.
      if (old ? old === JSON.stringify(rec) : Date.parse(o.created_at) < since) continue;
      (out[spot.id] ??= []).push(rec);
    }
  }
  return out;
}

async function get(url) {
  let why = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'herp-data/0.1' } });
      if (res.ok) return await res.json();
      why = `HTTP ${res.status}`;
    } catch (err) { why = err.message; }
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  throw new Error(`iNaturalist did not answer (${why})`);
}

/** Every record added or changed since the daily read, sorted to spots. */
export async function fetchNew(spots, daily, species, { routes, threatened, today }) {
  const all = [];
  for (let page = 1, last = 0; ; page++) {
    if (page > MAX_PAGES) throw new Error(`more than ${MAX_PAGES * PAGE} records: is the daily refresh stuck?`);
    const { results } = await get(areaUrl(spots, daily.checked, today, last));
    all.push(...results);
    if (results.length < PAGE) break;
    last = results.at(-1).id;
    await new Promise((r) => setTimeout(r, 1100));
  }
  return { count: all.length, bySpot: newBySpot(all, spots, daily, taxonMap(species), { routes, threatened }) };
}

async function main() {
  const at = process.argv.indexOf('--out');
  if (at < 0) throw new Error('Usage: new-sightings.mjs --out <file>');
  sync();
  const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  const spots = read('data/spots.json').spots;
  const daily = read('data/sightings.json');
  const species = read('data/species.json').species;
  const threatened = new Set(species.filter((s) => s.threatened).map((s) => s.id));
  const routes = new Map(read('data/routes.json').routes.map((r) => [r.id, r]));
  const checkedAt = new Date().toISOString();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  const { count, bySpot } = await fetchNew(spots, daily, species, { routes, threatened, today });
  writeFileSync(process.argv[at + 1], `${JSON.stringify({ schemaVersion: 1, checkedAt, base: daily.checked, spots: bySpot })}\n`);
  const missing = unread(spots, daily.spots).length;
  // Finds near these can't be told from old ones: the daily job reads them first, and sightings-health.mjs says so when there are many.
  if (missing) console.log(`::warning::${missing} of ${spots.length} spots have no daily sightings yet, so this check leaves them out`);
  const urls = new Set(Object.values(bySpot).flat().map((r) => r.url));
  console.log(`${count} records added or changed since ${daily.checked}; ${urls.size} of them new near ${Object.keys(bySpot).length} spots`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
