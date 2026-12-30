// The lists the live app loads: a short list of every spot (data/spot-index.json),
// one file per area with everything about its own spots (data/areas/<id>.json), and
// what else search looks through (data/spot-search.json, read when search opens).
// A phone starts with the short list and the areas around its start point, however
// many spots there are (src/areas.js). Made from the joined files, never edited and
// not in git: `npm run sync`, the local server and the build all run this.
//
// An area is a scoring region (data/regional-profiles.json), because a region's
// scores need all of its spots. What a score takes from every spot in the app is
// worked out here and goes in the short list (everySpot). A new rule that compares
// a spot with all the others needs a number there too: tests/unit/areas.test.js
// fails when a score differs from the one with everything loaded.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AREA_SETS, INDEX } from '../../src/areas.js';
import { closuresFor } from '../../src/closures.js';
import { PARK_SPECIES, foundHere } from '../../src/found-here.js';
import { localRecords } from '../../src/frogid-records.js';
import { recordCounts } from '../../src/forecast-fit.js';
import { optionBounds } from '../../src/route-lines.js';
import { createScorer, recordsFromFile } from '../../src/scores.js';
import { FORMAT, numbered, packSpot } from '../../src/spot-index.js';
import { SEARCH_FILE, packMore } from '../../src/spot-search.js';
import { notFieldTargets, profileNeeds, profileZones, regionalPriors, regionsOf } from '../../src/scoring/habitat-prior.js';
import { bestAnywhere, standIns } from '../../src/scoring/scale.js';
import { fireShare, landShare, waterNeed } from '../../src/spot-habitat.js';
import { speciesInRegion } from '../../src/species-range.js';
import { ROOT, sync } from './sync.mjs';

export const AREAS = 'data/areas/';
const STAMP = 'data/areas/.made.json';
/** What the files are made from, apart from the code. */
const FROM = [...AREA_SETS.map((s) => (s === 'routes' ? 'routes-light' : s)), 'species', 'species-profiles', 'species-ranges', 'park-alerts', 'state-alerts', 'activity-profiles', 'scoring-model', 'explore-regions'];
const ID = /^[a-z0-9][a-z0-9-]*$/;

/** The list in a data file, whatever it is called there. */
const listIn = (file, root) => file[JSON.parse(readFileSync(`${root}schemas/${file.name}.schema.json`, 'utf8')).file.key];

/** @returns {{ index: object, search: object, areas: Map<string, object> }} */
export function makeAreas(root = ROOT) {
  const files = Object.fromEntries(FROM.map((name) => [name.replace('-light', ''), JSON.parse(readFileSync(`${root}data/${name}.json`, 'utf8'))]));
  const data = Object.fromEntries(Object.entries(files).map(([name, file]) => [name, listIn({ ...file, name }, root)]));
  const { spots, species, access, subareas, routes } = data;
  const regions = data['regional-profiles'];
  const profiles = data['species-profiles'];
  const region = regionsOf(spots, regions);
  const routeOf = new Map(routes.map((r) => [r.id, r]));
  const names = { species: numbered(), access: numbered(), subareas: numbered(), areas: numbered() };
  const closures = closuresFor(spots, access, [...data['park-alerts'], ...data['state-alerts']], new Map(routes.map((r) => [r.id, r.options.flatMap((o) => o.mappedNames || [])])));

  const list = spots.map((s) => packSpot(s, {
    names, area: region.get(s.id), closed: closures.get(s.id)?.status === 'closed',
    // Where its walks are, for finding the trail nearest a phone.
    boxes: (routeOf.get(s.id)?.options || []).map(optionBounds).filter(Boolean).map(([a, b]) => [...a, ...b].map((x) => Math.round(x * 1e4) / 1e4))
  }));
  const local = localRecords(data);
  const priors = regionalPriors(spots, new Map([...local].map(([id, r]) => [id, recordsFromFile(r)])), species, {
    exclude: notFieldTargets(profiles), zones: profileZones(profiles), routes, regions, ranges: data['species-ranges'], checks: data['spot-habitat'], needs: profileNeeds(profiles),
    hidden: new Set(species.filter((s) => s.threatened).map((s) => s.id))
  });
  const nameOf = (records) => { const by = new Map(records.map((r) => [r.id, r.name])); return (id) => [id, by.get(id)]; };
  const groupOf = new Map(species.map((s) => [s.id, s.group]));
  const year = new Date().getFullYear();
  const reference = regions.find((r) => r.reference);
  const park = JSON.parse(readFileSync(`${root}${PARK_SPECIES}`, 'utf8'));
  // The number shown for each spot is how many animals its own page lists.
  const speciesById = new Map(species.map((s) => [s.id, s]));
  const scorer = createScorer(data, { storage: null, sharedUrl: null, learn: false });
  const countAt = (spot) => foundHere({ spot, record: local.get(spot.id) ?? null, speciesById, park, suited: scorer.suitedAt(spot) }).count;
  const index = {
    format: FORMAT,
    sightingsChecked: files.sightings.checked ?? null,
    species: names.species.all(), access: names.access.all().map(nameOf(access)), subareas: names.subareas.all().map(nameOf(subareas)), areas: names.areas.all(),
    regions: regions.map(({ id, label, centre, radiusKm, reference: ref }) => ({ id, label, centre, radiusKm, ...(ref ? { reference: true } : {}) })),
    // Every region is measured against this one, wherever a phone is.
    reference: { profile: reference, scale: data['score-scale'].find((r) => r.id === reference.id) ?? null },
    everySpot: {
      everywhere: priors.everywhere, // how often each species turns up in each habitat
      recordCounts: Object.fromEntries(recordCounts(data['local-records'])), // how often it is recorded near any spot, for the weather chart
      bestAnywhere: bestAnywhere(data['score-scale']), // its best reference score in any region
      usualLand: landShare(data['spot-habitat'], routes, profiles, waterNeed(profiles, (id) => groupOf.get(id))).usual(), // its median walk, by shape of land
      // By years since a fire, for this year and, until the next build, the next.
      usualFire: Object.fromEntries([year, year + 1].map((y) => [y, fireShare(data['spot-habitat'], routes, profiles, y).usual()]))
    },
    speciesCounts: { spots: spots.map(countAt), regions: Object.fromEntries(data['explore-regions'].map((r) => [r.id, speciesInRegion(data, r)])) },
    spots: list
  };

  const search = packMore(data, { records: local, park });

  // Which areas each record belongs in: a park or a subarea can be in more than one.
  const areasOf = { access: new Map(), subareas: new Map() };
  const put = (map, id, area) => { if (!map.has(id)) map.set(id, new Set()); map.get(id).add(area); };
  for (const s of spots) { put(areasOf.access, s.accessId, region.get(s.id)); put(areasOf.subareas, s.subareaId, region.get(s.id)); }
  const own = new Set(['regional-profiles', 'score-scale']);
  const areas = new Map(regions.map((r) => [r.id, { format: FORMAT, id: r.id, ...Object.fromEntries(AREA_SETS.map((name) => [name, []])) }]));
  for (const name of AREA_SETS) {
    for (const x of data[name]) {
      const into = areasOf[name]?.get(x.id) ?? (areasOf[name] ? [] : [own.has(name) ? x.id : region.get(x.id)]);
      for (const id of into) areas.get(id)?.[name].push(x);
    }
  }
  // A region with no scale of its own borrows one, which it must have at hand.
  for (const [id, record] of standIns(data['score-scale'], regions)) areas.get(id)['score-scale'].push(record);
  return { index, search, areas };
}

/** Make the files again if anything they come from has changed. Returns whether it did. */
export function syncAreas(root = ROOT) {
  const hash = createHash('sha1');
  for (const name of [...FROM.map((n) => `data/${n}.json`), PARK_SPECIES]) hash.update(readFileSync(root + name));
  // The code that makes them counts too.
  for (const f of ['scripts/records/areas.mjs', 'src/spot-index.js', 'src/areas.js', 'src/scoring/habitat-prior.js', 'src/scoring/scale.js', 'src/spot-habitat.js', 'src/frogid-records.js', 'src/closures.js', 'src/spot-search.js', 'src/found-here.js', 'src/species-range.js', 'src/scores.js', 'src/scoring/model.js', 'src/scoring/regions.js']) hash.update(readFileSync(`${root}${f}`));
  const now = hash.update(String(new Date().getFullYear())).digest('hex');
  let was = null;
  try { was = JSON.parse(readFileSync(root + STAMP, 'utf8')); } catch { /* never made */ }
  if (was?.hash === now && existsSync(root + INDEX) && existsSync(root + SEARCH_FILE)) return false;
  const { index, search, areas } = makeAreas(root);
  mkdirSync(root + AREAS, { recursive: true });
  for (const [id, area] of areas) {
    if (!ID.test(id)) throw new Error(`region "${id}" can't be a file name`);
    writeFileSync(`${root}${AREAS}${id}.json`, JSON.stringify(area));
  }
  for (const f of readdirSync(root + AREAS)) if (/^[^.].*\.json$/.test(f) && !areas.has(f.slice(0, -5))) rmSync(`${root}${AREAS}${f}`);
  writeFileSync(root + SEARCH_FILE, JSON.stringify(search));
  writeFileSync(root + INDEX, JSON.stringify(index));
  writeFileSync(root + STAMP, JSON.stringify({ hash: now }));
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { sync(); syncAreas(); }
