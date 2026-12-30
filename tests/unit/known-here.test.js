// Threatened animals: iNaturalist hides where they are, so published surveys of
// the park decide (Lucas, 31 Dec 2026, after the Green and Golden Bell Frog was
// nearly missing at Sydney Olympic Park). Made-up places, then the real lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IN_PARK, knownHere } from '../../scripts/records/park-species.mjs';
import { presence, spotSpecies } from '../../src/scoring/model.js';
import { pickNotable } from '../../src/scoring/notable.js';
import { readJson } from './helpers.js';

const species = [{ id: 'rare-frog', threatened: true, group: 'frogs', taxon: 'frog' }, { id: 'plain-frog', group: 'frogs', taxon: 'frog' }];
const rec = (o) => ({ speciesId: 'rare-frog', place: 'Made Up Park', accessId: 'made-up', year: 2019, yearIs: 'record', read: 'full', summary: 'Found in the survey.', ...o });
const known = (records, spots = [{ id: 'pond-walk', accessId: 'made-up' }]) => JSON.parse(knownHere(JSON.stringify({ records }), spots, species)).known;

test('a survey gives its share of sites, a park list a small chance, and only for threatened animals', () => {
  assert.deepEqual(known([rec({ sitesPct: 61 })]), [{ id: 'pond-walk', species: [{ id: 'rare-frog', chance: 0.61 }] }]);
  assert.deepEqual(known([rec({})])[0].species, [{ id: 'rare-frog', chance: IN_PARK }]);
  assert.deepEqual(known([rec({ speciesId: 'plain-frog' })]), []);
});

test('old records, doubted ones, snippets and whole councils count for nothing', () => {
  assert.deepEqual(known([rec({ year: 1985 })]), []);
  assert.deepEqual(known([rec({}), rec({ year: 2022, summary: 'Recorded historically, but surveys did not find them.' })]), []);
  assert.equal(known([rec({ year: 2022 }), rec({ year: 2005, summary: 'No longer thought to be here.' })]).length, 1, 'found again since');
  assert.deepEqual(known([rec({ read: 'snippet' })]), []);
  assert.deepEqual(known([rec({ accessId: 'x-council-bushland' })], [{ id: 'a', accessId: 'x-council-bushland' }]), []);
});

test('it lifts presence, never lowers it', () => {
  assert.deepEqual([presence('occasional', {}, 0, 0, true, null, false, 0.61).psi, presence('likely', {}, 0, 0, true, null, false, 0.61).psi], [0.61, 0.9]);
});

test('only where the walk has its habitat, and never on salt water alone', () => {
  const run = (zone, lacks = false) => spotSpecies({
    spot: { id: 'pond-walk', zones: [{ name: 'Z', targets: [], ...zone }] }, profiles: new Map([['rare-frog', { share: 0 }]]), threatened: new Set(['rare-frog']), speciesGroup: new Map([['rare-frog', 'frogs']]),
    habitat: { known: new Map([['rare-frog', 0.61]]), uses: (h) => h === 'wetland-creek', lacks: () => lacks, rate: () => null, pool: () => [], habitatsOf: (s) => s.zones.map((z) => z.habitat) }
  }).map((x) => [x.t.speciesId, x.pres.psi, x.t.likelihood]);
  assert.deepEqual(run({ habitat: 'wetland-creek' }), [['rare-frog', 0.61, 'possible']]);
  assert.deepEqual(run({ habitat: 'heath-rock' }), []);
  assert.deepEqual(run({ habitat: 'wetland-creek', tidal: true }), []);
  assert.deepEqual(run({ habitat: 'wetland-creek' }, true), []);
});

test('every survey share in the real records reaches a spot, and stays the same for a whole park', () => {
  const published = readJson('data/published-records.json').records.filter((r) => r.sitesPct);
  const list = readJson('data/known-here.json').known;
  assert.ok(published.length);
  for (const r of published) assert.ok(list.some((s) => s.species.some((x) => x.id === r.speciesId && x.chance === r.sitesPct / 100)), r.id);
});

test('a threatened animal with a real chance leads the notable three, but not at under 1% or once found', () => {
  const byId = new Map([...species, { id: 'snake', taxon: 'snake', family: 'Elapidae' }, { id: 'gecko', taxon: 'lizard', family: 'Diplodactylidae' }, { id: 'snake-2', taxon: 'snake', family: 'Elapidae' }].map((s) => [s.id, s]));
  const items = [{ id: 'snake', chance: 0.3 }, { id: 'snake-2', chance: 0.25 }, { id: 'gecko', chance: 0.2 }, { id: 'rare-frog', chance: 0.012 }];
  const pick = (list, life) => pickNotable(list, { speciesById: byId, profiles: new Map(), life }).map((s) => s.id);
  assert.equal(pick(items)[0], 'rare-frog');
  assert.ok(!pick(items.map((s) => (s.id === 'rare-frog' ? { ...s, chance: 0.004 } : s))).includes('rare-frog'));
  assert.ok(!pick(items, new Set(['rare-frog'])).includes('rare-frog'));
});
