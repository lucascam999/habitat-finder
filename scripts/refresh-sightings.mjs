// Daily refresh of each spot's nearby herp sightings (research grade, iNaturalist).
// Reads the lat, lng and radius from each spot's sightings source link, so the
// counts always match the link Lucas can open. Writes data/spots.json in place.
//
// Run: node scripts/refresh-sightings.mjs [YYYY-MM-DD]

import { readFileSync, writeFileSync } from 'node:fs';
import { sync } from './records/sync.mjs';
import { readTurn } from './sightings-turn.mjs';

sync();

const FILE = new URL('../data/spots.json', import.meta.url);
const today = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const since = new Date(Date.parse(today) - 90 * 86400000).toISOString().slice(0, 10);

async function total(params) {
  const url = `https://api.inaturalist.org/v1/observations?${new URLSearchParams({ ...params, per_page: '0' })}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'herp-data/0.1' } });
    if (res.ok) return (await res.json()).total_results;
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw new Error(`iNaturalist failed for ${url}`);
}

const file = JSON.parse(readFileSync(FILE, 'utf8'));
let changed = 0;
const turn = readTurn(file.spots);
for (const spot of file.spots) {
  if (!turn.has(spot.id)) continue;
  const src = new URL(spot.sightings.source.url);
  const p = Object.fromEntries(src.searchParams);
  if (!p.lat || !p.lng || !p.radius) {
    console.warn(`${spot.id}: sightings link has no lat, lng and radius, skipped`);
    continue;
  }
  const base = { lat: p.lat, lng: p.lng, radius: p.radius, iconic_taxa: 'Reptilia,Amphibia', quality_grade: 'research' };
  const allTime = await total(base);
  const last90Days = await total({ ...base, d1: since });
  if (allTime !== spot.sightings.allTime || last90Days !== spot.sightings.last90Days) changed++;
  Object.assign(spot.sightings, { allTime, last90Days, checked: today });
  spot.sightings.source.checked = today;
  console.log(`${spot.id}: ${allTime} all time, ${last90Days} since ${since}`);
  await new Promise((r) => setTimeout(r, 1100)); // stay well under iNaturalist's rate limit
}
writeFileSync(FILE, `${JSON.stringify(file, null, 2)}\n`);
sync(); // save the records that changed
console.log(`${changed} spot(s) changed`);
