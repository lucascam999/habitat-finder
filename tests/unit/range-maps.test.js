// The small range map on every species page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { onlyState, rangeWords } from '../../src/range-map.js';
import { buildSchema, checkDataset } from '../../src/data.js';

const file = readJson('data/range-maps.json');
const { species } = readJson('data/species.json');
const row = (id) => file.ranges.find((r) => r.id === id);

test('every record passes its schema', () => {
  const schema = buildSchema(readJson('schemas/range-maps.schema.json'), readJson('schemas/common.json'));
  assert.deepEqual(checkDataset('range-maps', file, schema).issues, []);
});

// range-maps.yml draws the map of a new species after it is merged, so a few may be waiting.
test('nearly every species has a range map', () => {
  const have = new Set(file.ranges.map((r) => r.id));
  const none = species.filter((s) => !s.escapee && !have.has(s.id)).map((s) => s.id);
  assert.ok(none.length <= 60, `run scripts/range-maps.py --missing: ${none.join(', ')}`);
});

test('every map names real places and draws an outline in whole units, far coarser than a site', () => {
  for (const r of file.ranges) {
    assert.ok(r.states.length && r.states.every((s) => s === 'ACT' || file.states[s]), r.id);
    assert.match(r.d, /^(M-?\d+ -?\d+l[-\d ]+z)+$/, r.id);
  }
});

test('one state is drawn alone, more than one shows the country', () => {
  assert.equal(onlyState({ states: ['QLD'] }), 'QLD');
  assert.equal(onlyState({ states: ['NSW', 'ACT'] }), 'NSW');
  assert.equal(onlyState({ states: ['NSW', 'VIC'] }), null);
  assert.equal(onlyState({ states: ['QLD'], sea: true }), null);
  assert.equal(rangeWords({ states: ['TAS'] }), 'In Australia, found only in Tasmania.');
  assert.equal(rangeWords({ states: ['NSW', 'ACT'] }), 'In Australia, found only in New South Wales and the ACT.');
  assert.equal(rangeWords({ states: ['NSW', 'VIC'] }), 'Shaded: roughly where it lives.');
});

test('well-known ranges come out right', () => {
  assert.equal(onlyState(row('red-crowned-toadlet')), 'NSW');
  assert.equal(onlyState(row('tasmanian-froglet')), 'TAS');
  assert.ok(!row('golden-crowned-snake').states.includes('WA'));
  for (const s of ['NSW', 'QLD', 'NT', 'WA']) assert.ok(row('green-tree-frog').states.includes(s), s);
});
