// Every spot must have had its water and habitat measured on the route as it is
// now (scripts/spot-habitat/check.py), and must not break a limit in
// src/spot-habitat.js without a written reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readJson } from './helpers.js';
import { kmBetween } from '../../src/data.js';
import { profileZones } from '../../src/scoring/habitat-prior.js';
import { parseLocal } from '../../src/scoring/local.js';
import { problems, unsettled, noCleanHeadwater, waterView } from '../../src/spot-habitat.js';

const byId = (list) => new Map(list.map((x) => [x.id, x]));
const { spots } = readJson('data/spots.json');
const routes = byId(readJson('data/routes.json').routes);
const checks = byId(readJson('data/spot-habitat.json').checks);
const { species } = readJson('data/species.json');
const records = byId(readJson('data/local-records.json').spots);
const tests = readJson('data/water-tests.json').tests;
const ctx = { species: byId(species), records, spots, profileZones: profileZones(readJson('data/species-profiles.json').profiles), km: kmBetween };

// Same as signature() in check.py.
const signature = (o) => createHash('sha1').update(o.path.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(';')).digest('hex').slice(0, 12);

test('every spot had its water and habitat measured on the route as it is now', () => {
  for (const s of spots) {
    const run = `run: python3 -I scripts/spot-habitat/check.py <cacheDir> ${s.id}`;
    assert.ok(checks.has(s.id), `${s.id} was never checked, ${run}`);
    assert.deepEqual(checks.get(s.id).options.map((o) => [o.id, o.sig]), routes.get(s.id).options.map((o) => [o.id, signature(o)]), `${s.id}: the route changed since its check, ${run}`);
  }
});

test('no spot breaks a habitat limit without a written reason', () => {
  // The daily record refresh cannot fix a species losing its last record, so it
  // must not be blocked by one: the next change to the data catches it here.
  const daily = process.env.HF_DAILY_REFRESH === '1';
  const bad = spots.flatMap((s) => (checks.has(s.id) ? unsettled(problems(s, checks.get(s.id), ctx), checks.get(s.id).reviewed).filter((p) => !daily || !['no-records', 'wrong-habitat'].includes(p.issue)).map((p) => `${s.id} [${p.issue}] ${p.text}`) : []));
  assert.deepEqual(bad, []);
});

test('a species listed at several spots has records at one of them at least', () => {
  // Catches a broken lookup: Diamond Python read as zero everywhere until 24 Dec 2026.
  const listed = new Map();
  for (const s of spots) for (const id of new Set(s.zones.flatMap((z) => z.targets.map((t) => t.speciesId)))) listed.set(id, (listed.get(id) ?? 0) + 1);
  const recorded = new Set([...records.values()].flatMap((r) => r.species.map((x) => x.id)));
  // A species with no stored record anywhere is fine only when every spot that
  // lists it carries a dated, written review of the records found by hand
  // (for example ALA records in the wider square). Anything else is a broken lookup.
  const handChecked = (id) => spots.every((s) => !s.zones.some((z) => z.targets.some((t) => t.speciesId === id))
    || (checks.get(s.id)?.reviewed ?? []).some((r) => r.issue === 'no-records' && r.item === id && r.reason && r.date));
  assert.deepEqual([...listed].filter(([id, n]) => n >= 3 && !recorded.has(id) && !handChecked(id)).map(([id]) => id), []);
});

test('a species we list as a subspecies is counted from its iNaturalist species total', () => {
  for (const s of species) if (s.scientificName.split(' ').length > 2) assert.ok(s.inatRollupId, `${s.id} needs inatRollupId`);
  const resp = { results: [{ count: 39, taxon: { id: 900, ancestor_ids: [1, 900] } }, { count: 2, taxon: { id: 901, ancestor_ids: [1, 900, 901] } }] };
  const { local } = parseLocal({ allTime: resp, recent: null, total: null }, [{ id: 'made-up-python', inatTaxonId: 901, inatRollupId: 900 }]);
  assert.deepEqual(local, { 'made-up-python': { allTime: 41, last90: 0 } });
});

test('published water tests point at real spots', () => {
  for (const t of tests) for (const id of t.spots) assert.ok(spots.some((s) => s.id === id), `${t.id}: ${id}`);
});

const option = (over = {}) => ({ id: 'a', sig: '0'.repeat(12), freshM: 500, tidalM: 0, builtPct: 20, creeks: [], headwaters: { near: 1, nearClean: 0, wide: 2, wideClean: 0 }, habitatNear: { 'wet-forest-gully': 50 }, sandstonePct: 0, burntPct: 0, ...over });

test('made-up faults are caught, and a written reason settles one', () => {
  const place = { lat: -33, lng: 151 };
  const spot = { id: 's', location: place, zones: [
    { name: 'Gully', habitat: 'wet-forest-gully', targets: [{ speciesId: 'red-crowned-toadlet', group: 'frogs', likelihood: 'possible' }, { speciesId: 'swamp-snake', group: 'snakes', likelihood: 'likely' }] },
    { name: 'Rock', habitat: 'heath-rock', targets: [] }] };
  const c = { species: new Map([['red-crowned-toadlet', { threatened: true }]]), records: new Map(), spots: [spot], profileZones: new Map([['swamp-snake', ['woodland-ridge']]]), km: kmBetween };
  const found = problems(spot, { options: [option()] }, c);
  assert.deepEqual(new Set(found.map((p) => p.issue)), new Set(['clean-water-frog', 'zone-not-there', 'wrong-habitat', 'no-records']));
  assert.ok(unsettled(found, [{ issue: 'zone-not-there', item: 'Rock' }]).every((p) => p.issue !== 'zone-not-there'));
  assert.ok(problems(spot, { options: [option({ freshM: 0, tidalM: 400 })] }, c).some((p) => p.issue === 'tidal-frogs'));
});

test('water card: one clean side creek is enough for the clean-water frogs, and no mapped creek changes nothing', () => {
  assert.equal(noCleanHeadwater({ options: [option()] }), true);
  assert.equal(noCleanHeadwater({ options: [option(), option({ headwaters: { near: 0, nearClean: 0, wide: 3, wideClean: 1 } })] }), false);
  assert.equal(noCleanHeadwater({ options: [option({ headwaters: { near: 0, nearClean: 0, wide: 0, wideClean: 0 } })] }), false);
  assert.equal(waterView({ id: 's', options: [option()] }, 'a').kind, 'runoff');
  assert.equal(waterView({ id: 's', options: [option({ builtPct: 2 })] }, 'a').kind, 'clean');
  assert.equal(waterView({ id: 's', options: [option({ freshM: 0, tidalM: 300, builtPct: null })] }, 'a').kind, 'tidal');
  assert.equal(waterView({ id: 's', options: [option({ freshM: 0, builtPct: null })] }, 'a').kind, 'none');
});

test('fresh share: frogs are searched only along fresh creek, never tidal (26 Dec)', async () => {
  const { freshShare, freshWaterFrog } = await import('../../src/spot-habitat.js');
  // Made-up spots and creeks.
  const opt = (id, freshM, tidalM) => ({ id, freshM, tidalM, habitatNear: {} });
  const checks = [{ id: 'mangrove', options: [opt('short', 600, 1400), opt('long', 3000, 1000)] }, { id: 'gully', options: [opt('a', 900, 0)] }, { id: 'dry', options: [opt('a', 20, 30)] },
    { id: 'lagoon', options: [opt('a', 0, 600)] }, { id: 'swamp', options: [{ ...opt('a', 0, 600), habitatNear: { 'wetland-creek': 20 } }] }];
  const routes = [{ id: 'mangrove', options: [{ id: 'short', pick: 'main' }, { id: 'long', pick: 'long' }] }];
  const share = freshShare(checks, routes);
  assert.equal(share('mangrove'), 0.3, 'the main walk, not the longest');
  assert.equal(share('gully'), null, 'no tidal water: nothing to discount');
  assert.equal(share('dry'), null, 'too little water to judge');
  assert.equal(share('lagoon'), 0.25, 'all tidal, no wetland mapped: soaks unknown, never no frogs');
  assert.equal(share('swamp'), 0.5, 'freshwater wetland mapped beside the walk');
  assert.ok(freshWaterFrog('perons-tree-frog', 'frogs'));
  assert.ok(!freshWaterFrog('common-eastern-froglet', 'frogs'), 'breeds in brackish water');
  assert.ok(!freshWaterFrog('diamond-python', 'snakes'));
});

test('a zone researched as woodland stands where the map now says grassy woodland', () => {
  // Made-up spot and check: only the mapped habitat matters here.
  const spot = { id: 'test-grassy', location: { lat: -33.9, lng: 150.8 }, zones: [{ name: 'Woodland', habitat: 'woodland-ridge', targets: [] }] };
  const option = { id: 'track', freshM: 0, tidalM: 0, headwaters: { near: 0, nearClean: 0, wide: 0, wideClean: 0 }, sandstonePct: 0, creeks: [] };
  const issues = (habitatNear) => problems(spot, { id: spot.id, options: [{ ...option, habitatNear }] }, { ...ctx, records: new Map() }).map((p) => p.issue);
  assert.ok(!issues({ 'grassy-woodland': 40 }).includes('zone-not-there'));
  assert.ok(issues({ 'wet-forest-gully': 40 }).includes('zone-not-there'));
});
