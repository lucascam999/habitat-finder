// Species counts and best months for each Explore region (data/explore-regions.json),
// from iNaturalist research-grade records inside the region's circle.
//
//   node scripts/explore/counts.mjs [regionId ...]
//
// Counts: native frogs and reptiles identified to species, sea snakes and sea turtles left out.
// Season: frogs, snakes and geckos as a share of everything people recorded that month
// (so a busy holiday month does not look like a good one), smoothed over three months,
// against the region's own best month. An estimate: it follows people as well as animals.
// Every run works the months out again for all regions, since quiet ones lean on their state.
import { readFileSync, writeFileSync } from 'node:fs';
import { isStray, taxonMap } from '../../src/scoring/local.js';

const FILE = new URL('../../data/explore-regions.json', import.meta.url);
const API = 'https://api.inaturalist.org/v1/';
const SEA = /^(Hydrophis|Aipysurus|Emydocephalus|Laticauda|Ephalophis|Parahydrophis|Hydrelaps|Chelonia|Caretta|Eretmochelys|Natator|Lepidochelys|Dermochelys) /;
const TAXON = { frogs: 20979, snakes: 85553, turtles: 39532 };
const SPECIES = JSON.parse(readFileSync(new URL('../../data/species.json', import.meta.url))).species;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path, query) {
  for (let tries = 0; tries < 4; tries++) {
    const res = await fetch(`${API}${path}?${new URLSearchParams(query)}`);
    await wait(1100); // iNaturalist asks for about one request a second
    if (res.ok) return res.json();
    await wait(8000);
  }
  throw new Error(`iNaturalist did not answer ${path}`);
}

// How many everyday sightings the shared pattern is worth: a quiet region leans on its
// state's usual months, a well-recorded one speaks for itself.
export const PRIOR = 1500;
// Only regions this close share their months: the far north of a state has its own seasons.
const LEAN_KM = 400;
const kmApart = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lng - b.lng) * 111.2 * Math.cos((a.lat * Math.PI) / 180));
const sum = (list) => list.reduce((a, b) => a + b, 0);
/**
 * Best months: twelve numbers, the best month is 1.
 * @param {{found: number[], all: number[]}} own  monthly records in the region
 * @param {{found: number[], all: number[]}[]} state  every region of the same state, its own included
 */
export function season(own, state = [own]) {
  const usual = Array.from({ length: 12 }, (_, i) => sum(state.map((m) => m.found[i])) / (sum(state.map((m) => m.all[i])) || 1));
  const level = sum(own.found) / (sum(own.all.map((n, i) => n * usual[i])) || 1);
  const share = usual.map((u, i) => (own.found[i] + PRIOR * u * level) / (own.all[i] + PRIOR));
  const smooth = share.map((s, i) => (share[(i + 11) % 12] + 2 * s + share[(i + 1) % 12]) / 4);
  const top = Math.max(...smooth);
  return smooth.map((s) => (top ? Math.round((s / top) * 100) / 100 : 0));
}

async function count(region) {
  const { lat, lng } = region.centre;
  const area = { lat, lng, radius: region.radiusKm, quality_grade: 'research' };
  const found = await get('observations/species_counts', { ...area, taxon_id: '26036,20978', introduced: 'false', per_page: 500 });
  const species = found.results.map((r) => r.taxon).filter((t) => t.rank === 'species' && !SEA.test(t.name));
  const inGroup = (id) => species.filter((t) => t.ancestor_ids.includes(id)).length;
  const month = async (query) => Object.values((await get('observations/histogram', { ...area, ...query, date_field: 'observed', interval: 'month_of_year' })).results.month_of_year);
  const herps = await month({ taxon_id: '85553,20979,371057' });
  const all = await month({});
  const counts = { total: species.length, frogs: inGroup(TAXON.frogs), snakes: inGroup(TAXON.snakes), turtles: inGroup(TAXON.turtles) };
  counts.lizards = counts.total - counts.frogs - counts.snakes - counts.turtles;
  const ours = taxonMap(SPECIES.filter((s) => !isStray(s, lat, lng)), lat, lng);
  const speciesFound = found.results.filter((r) => !SEA.test(r.taxon.name)).map((r) => ours.get(r.taxon.id)).filter(Boolean);
  return { counts, speciesFound, monthly: { found: herps, all } };
}

if (process.argv[1]?.endsWith('explore/counts.mjs')) {
  const only = process.argv.slice(2);
  const file = JSON.parse(readFileSync(FILE));
  for (const region of file.regions) {
    if (only.length && !only.includes(region.id)) continue;
    Object.assign(region, await count(region), { countsChecked: new Date().toISOString().slice(0, 10) });
    console.log(region.id, JSON.stringify(region.counts), sum(region.monthly.found));
  }
  const counted = file.regions.filter((r) => r.monthly);
  for (const r of counted) r.season = season(r.monthly, counted.filter((o) => o.country === r.country && o.state === r.state && kmApart(r.centre, o.centre) <= LEAN_KM).map((o) => o.monthly));
  writeFileSync(FILE, `${JSON.stringify(file, null, 2)}\n`);
}
