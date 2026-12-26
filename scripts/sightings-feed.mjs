// Daily live sightings feed: the newest wild iNaturalist herp records within
// each spot's sightings radius over the last 90 days (research grade and
// awaiting ID). Writes data/sightings.json. Run by .github/workflows/sightings.yml.
//
// Kept out on purpose: coordinates and place names (iNaturalist place guesses
// are often street addresses, and a garden or snake-catcher record is area
// activity, never a place to go). Obscured records are kept as iNaturalist
// shows them, flagged, and never un-obscured.
//
// Run: node scripts/sightings-feed.mjs [YYYY-MM-DD]

import { taxonMap } from '../src/scoring/local.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { sync } from './records/sync.mjs';

sync();

const ROOT = new URL('../', import.meta.url);
const API = 'https://api.inaturalist.org/v1/observations';
const HERPS = '20978,26036'; // Amphibia, Reptilia
const KEEP = 100; // newest records kept per spot

const DAY = 86400000;
export function daysBack(today, n) {
  return new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
}

/** Our species id for an iNat taxon: the most specific match in its lineage. */
export function matchSpecies(taxon, byTaxon) {
  const line = [...(taxon.ancestor_ids ?? []), taxon.id];
  for (let i = line.length - 1; i >= 0; i--) {
    if (byTaxon.has(line[i])) return byTaxon.get(line[i]);
  }
  return null;
}

// Repo rule: no em-dashes in any file, so names from iNaturalist are cleaned.
const clean = (t) => String(t).replace(/\s*\u2014\s*/g, ', ');

/** One iNaturalist observation to a feed record (no place data). */
export function toRecord(o, byTaxon) {
  const rec = {
    taxonId: o.taxon.id,
    name: clean(o.taxon.name),
    observed: o.observed_on,
    grade: o.quality_grade === 'research' ? 'research' : 'needs_id',
    obscured: Boolean(o.obscured || o.geoprivacy === 'obscured' || o.geoprivacy === 'private' || o.taxon_geoprivacy === 'obscured' || o.taxon_geoprivacy === 'private'),
    url: `https://www.inaturalist.org/observations/${o.id}`
  };
  if (o.taxon.preferred_common_name) rec.commonName = clean(o.taxon.preferred_common_name);
  const sp = matchSpecies(o.taxon, byTaxon);
  if (sp) rec.speciesId = sp;
  // time_observed_at carries the local offset, so its clock time is local.
  const t = /T(\d{2}:\d{2})/.exec(o.time_observed_at || '');
  if (t) rec.time = t[1];
  return rec;
}

/** Build one spot's feed record from the API response. */
export function feedFor(spot, resp, byTaxon, today) {
  const radiusKm = spot.sightings?.radiusKm ?? 2;
  const records = (resp.results ?? [])
    .filter((o) => o.taxon && /^\d{4}-\d{2}-\d{2}$/.test(o.observed_on || ''))
    .map((o) => toRecord(o, byTaxon))
    .slice(0, KEEP);
  const week = daysBack(today, 7);
  const { lat, lng } = spot.location;
  return {
    id: spot.id,
    radiusKm,
    last90Days: resp.total_results ?? records.length,
    last7Days: records.filter((r) => r.observed >= week).length,
    records,
    source: {
      url: `https://www.inaturalist.org/observations?lat=${lat}&lng=${lng}&radius=${radiusKm}&iconic_taxa=Reptilia,Amphibia&d1=${daysBack(today, 90)}&captive=false`,
      title: `iNaturalist: wild herp records within ${radiusKm} km, last 90 days`,
      checked: today
    }
  };
}

async function get(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'habitat-finder-data/0.1' } });
    if (res.ok) return res.json();
    await new Promise((r) => setTimeout(r, 3000 * attempt));
  }
  throw new Error(`iNaturalist failed for ${url}`);
}

async function main() {
  const today = process.argv[2] ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  const read = (f) => JSON.parse(readFileSync(new URL(f, ROOT), 'utf8'));
  const spots = read('data/spots.json').spots;
  const species = read('data/species.json').species;
  const since = daysBack(today, 90);
  const out = [];
  for (const spot of spots) {
    const params = new URLSearchParams({
      lat: spot.location.lat, lng: spot.location.lng, radius: spot.sightings?.radiusKm ?? 2,
      taxon_id: HERPS, quality_grade: 'research,needs_id', captive: 'false', verifiable: 'true',
      d1: since, order_by: 'observed_on', order: 'desc', per_page: String(KEEP)
    });
    const feed = feedFor(spot, await get(`${API}?${params}`), taxonMap(species, spot.location.lat), today);
    out.push(feed);
    console.log(`${spot.id}: ${feed.last90Days} in 90 days, ${feed.last7Days} this week`);
    await new Promise((r) => setTimeout(r, 1100)); // stay well under iNaturalist's rate limit
  }
  const file = new URL('data/sightings.json', ROOT);
  writeFileSync(file, `${JSON.stringify({ schemaVersion: 1, checked: today, spots: out }, null, 2)}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
