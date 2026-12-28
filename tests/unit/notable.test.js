// The notable species on a spot page (src/scoring/notable.js): always three,
// new ones first, on made-up chances.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNotable, pickNotable } from '../../src/scoring/notable.js';
import { chanceText } from '../../src/scoring/view.js';
import { checkAll } from '../../src/data.js';
import { loadFiles, loadSchemas } from './helpers.js';

const { data } = checkAll(loadFiles('data'), loadSchemas());
const speciesById = new Map(data.species.map((s) => [s.id, s]));
const profiles = new Map(data['activity-profiles'].map((p) => [p.id, p]));
const night = Object.entries({
  'perons-tree-frog': 0.24, 'leaf-green-tree-frog': 0.25, 'broad-tailed-gecko': 0.15, 'common-eastern-froglet': 0.1, 'diamond-python': 0.05, 'golden-crowned-snake': 0.05,
  'verreauxs-tree-frog': 0.03, 'bandy-bandy': 0.021, 'giant-burrowing-frog': 0.02, 'brown-tree-snake': 0.019, 'lesueurs-velvet-gecko': 0.017
}).map(([id, chance]) => ({ id, chance }));
const pick = (items, o = {}) => pickNotable(items, { speciesById, profiles, ...o }).map((s) => s.id);
const taxon = (id) => speciesById.get(id).taxon;

test('the made-up night uses real species', () => { for (const s of night) assert.ok(speciesById.has(s.id), s.id); });

test('notable means exciting, not everyday', () => {
  const is = (id) => isNotable(speciesById.get(id), profiles.get(id));
  for (const id of ['diamond-python', 'giant-burrowing-frog', 'lace-monitor', 'broad-tailed-gecko', 'eastern-blue-tongue']) assert.ok(is(id), id);
  for (const id of ['common-eastern-froglet', 'perons-tree-frog', 'leaf-green-tree-frog', 'water-dragon', 'asian-house-gecko', 'dark-flecked-garden-skink', 'cane-toad', 'blackish-blind-snake']) assert.ok(!is(id), id);
});

test('three notable, one of each kind where they are worth it, never the merely common', () => {
  const got = pick(night);
  assert.equal(got.length, 3);
  assert.deepEqual(new Set(got.map(taxon)), new Set(['snake', 'frog', 'lizard']));
  assert.ok(!got.some((id) => ['perons-tree-frog', 'leaf-green-tree-frog', 'common-eastern-froglet'].includes(id)), got.join());
});

test('nothing on the life list while there are three new ones, whatever its chance', () => {
  const life = new Set(pick(night));
  const next = pick(night, { life });
  assert.equal(next.length, 3);
  assert.ok(next.every((id) => !life.has(id)));
});

test('still three when nearly everything has been found, and with everything found', () => {
  const life = new Set(night.map((s) => s.id));
  assert.equal(pick(night, { life }).length, 3);
  life.delete('perons-tree-frog');
  assert.equal(pick(night, { life }).length, 3);
  assert.ok(pick(night, { life }).includes('perons-tree-frog'));
});

test('a target moves up, a species with no chance never shows, and a short list gives what it has', () => {
  const snakes = night.filter((s) => taxon(s.id) === 'snake');
  const last = [...snakes].map((s) => s.id).find((id) => !pick(snakes).includes(id));
  assert.ok(pick(snakes, { targets: new Set([last]) }).includes(last) || snakes.length < 4);
  assert.deepEqual(pick([{ id: 'bandy-bandy', chance: 0 }, { id: 'diamond-python', chance: 0.02 }]), ['diamond-python']);
  assert.deepEqual(pick([]), []);
});

test('a cane toad is only ever a last resort', () => {
  assert.ok(!pick([{ id: 'cane-toad', chance: 0.9 }, ...night], { life: new Set(night.map((s) => s.id)) }).includes('cane-toad'));
});

test('a chance under 1% says so', () => {
  assert.equal(chanceText({ chance: 0.004, pct: 1 }), 'under 1%');
  assert.equal(chanceText({ chance: 0.021, pct: 2 }), '2%');
  assert.equal(chanceText({ pct: 5 }), '5%');
});
