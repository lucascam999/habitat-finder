// When the daily sightings refresh drops the last record of a listed species
// inside a spot's 3 km count, the spot-habitat test fails on the next change to
// the repo, whatever that change is (Boree Valley Road on 29 Dec 2026, Cape Le
// Grand and Conspicuous Beach on 30 Dec). Most of the time the species is still
// recorded a little further out, and a person then writes that down by hand.
// This does the same lookup, and writes the same kind of reason, only where the
// evidence is there:
//
// - research-grade iNaturalist records within 10 km of the spot or its route,
//   open location only, accurate to 1 km or better;
// - never for threatened species (no observation links for them, and the check
//   skips them anyway);
// - a refused or failed lookup is never read as "none found": after a few
//   refusals it stops and leaves the rest for the next run.
//
// Anything with no evidence is left failing, for a person to look at.
//
//   node scripts/records/keep-evidence.mjs --find <out.json>    look up, write nothing in records
//   node scripts/records/keep-evidence.mjs --apply <in.json>    add the reasons to records/spot-habitat
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { kmBetween } from '../../src/data.js';
import { profileZones } from '../../src/scoring/habitat-prior.js';
import { problems, unsettled } from '../../src/spot-habitat.js';

const RADIUS_KM = 10;
const ACCURACY_M = 1000;
const MAX_REFUSALS = 3;
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const byId = (list) => new Map(list.map((x) => [x.id, x]));
const today = () => new Date().toISOString().slice(0, 10);

/** [{ spot, species }] that fail no-records with no written reason. */
export function missing() {
  const { spots } = read('data/spots.json');
  const checks = byId(read('data/spot-habitat.json').checks);
  const species = byId(read('data/species.json').species);
  const records = byId(read('data/local-records.json').spots);
  const ctx = { species, records, spots, profileZones: profileZones(read('data/species-profiles.json').profiles), km: kmBetween };
  return spots.flatMap((s) => (checks.has(s.id) ? unsettled(problems(s, checks.get(s.id), ctx), checks.get(s.id).reviewed) : [])
    .filter((p) => p.issue === 'no-records' && !species.get(p.item)?.threatened)
    .map((p) => ({ spot: s, species: species.get(p.item) })));
}

/** Nearest distance in km from [lat, lng] to the spot's point or any point of its route. */
function nearKm(spot, route, lat, lng) {
  const here = { lat, lng };
  const pts = [spot.location, ...(route?.options ?? []).flatMap((o) => (o.path ?? []).map(([a, b]) => ({ lat: a, lng: b })))];
  return Math.min(...pts.map((p) => kmBetween(p, here)));
}

/** Research-grade, open, accurate records near the spot, nearest first; null when iNaturalist did not answer. */
async function lookup(spot, route, sp) {
  const q = new URLSearchParams({ taxon_id: String(sp.inatRollupId ?? sp.inatTaxonId), lat: String(spot.location.lat), lng: String(spot.location.lng),
    radius: String(RADIUS_KM), quality_grade: 'research', geoprivacy: 'open', taxon_geoprivacy: 'open', acc_below: String(ACCURACY_M), per_page: '50' });
  let res;
  try { res = await fetch(`https://api.inaturalist.org/v1/observations?${q}`, { headers: { 'User-Agent': 'habitat-finder-records' } }); } catch { return null; }
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  if (!body?.results) return null;
  return body.results.filter((o) => !o.obscured && o.location && o.positional_accuracy != null && o.positional_accuracy <= ACCURACY_M)
    .map((o) => { const [lat, lng] = o.location.split(',').map(Number); return { id: o.id, km: nearKm(spot, route, lat, lng) }; })
    .filter((o) => o.km <= RADIUS_KM).sort((a, b) => a.km - b.km);
}

const round = (km) => (km < 10 ? Math.max(0.1, Math.round(km * 10) / 10) : Math.round(km));

/** The written reason, in the words people have used by hand. */
export function reason(found, date) {
  const near = found[0], far = found[found.length - 1];
  const span = found.length === 1 ? `${round(near.km)} km` : `${round(near.km)} to ${round(far.km)} km`;
  const what = found.length === 1 ? 'An iNaturalist research-grade record' : `${found.length} iNaturalist research-grade records`;
  return `${what} ${span} from this spot or its route (${date}), such as https://www.inaturalist.org/observations/${near.id}. The daily count reaches only 3 km.`;
}

async function find(out) {
  const routes = byId(read('data/routes.json').routes);
  const date = today();
  const adds = {};
  let refused = 0;
  for (const { spot, species } of missing()) {
    if (refused >= MAX_REFUSALS) { console.log('iNaturalist kept refusing: the rest wait for the next run'); break; }
    const found = await lookup(spot, routes.get(spot.id), species);
    await new Promise((r) => setTimeout(r, 1100));
    if (found === null) { refused++; console.log(`${spot.id}: iNaturalist did not answer for ${species.id}, left for the next run`); continue; }
    if (!found.length) { console.log(`${spot.id}: no nearby record of ${species.id}, left for a person`); continue; }
    (adds[spot.id] ??= []).push({ issue: 'no-records', item: species.id, reason: reason(found, date), date });
  }
  writeFileSync(out, JSON.stringify(adds));
  console.log(`${Object.values(adds).flat().length} reasons found`);
}

function apply(input) {
  const adds = read(input);
  let n = 0;
  for (const [id, list] of Object.entries(adds)) {
    const f = `records/spot-habitat/${id}.json`;
    if (!existsSync(f)) continue;
    const rec = read(f);
    const have = rec.reviewed ?? [];
    const fresh = list.filter((r) => !have.some((h) => h.issue === r.issue && h.item === r.item));
    if (!fresh.length) continue;
    rec.reviewed = [...have, ...fresh];
    writeFileSync(f, `${JSON.stringify(rec)}\n`);
    n += fresh.length;
  }
  console.log(`${n} reasons added`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [mode, file] = process.argv.slice(2);
  if (mode === '--find') await find(file);
  else if (mode === '--apply') apply(file);
  else { console.error('usage: keep-evidence.mjs --find <out.json> | --apply <in.json>'); process.exit(2); }
}
