// Cliffs, houses, traffic, an unknown owner and the like go on the page as a warning or
// note, and never keep a walk out (Lucas, 29 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { cautionsFor, needsCleanBoots, ANSWERS } from '../../src/cautions.js';
import { unsettled } from '../../src/feasibility.js';

const kinds = readJson('schemas/spots.schema.json').$defs.record.properties.cautions.items.properties.kind.enum;
const source = { url: 'https://example.org', title: 'Made up', checked: '2026-01-01' };

test('every kind the schema allows has words, dangers first and red', () => {
  const { dangers, notes } = cautionsFor({ cautions: [...kinds].reverse().map((kind) => ({ kind, where: 'Here.', source })) });
  assert.deepEqual(dangers.map((c) => c.kind), ['cliffs', 'steep', 'traffic']);
  assert.equal(dangers.length + notes.length, kinds.length);
  for (const c of dangers) assert.match(c.title, /^Danger: /);
  assert.deepEqual(cautionsFor({}), { dangers: [], notes: [] });
});

test('clean boots shows on every walk with a frog on its list, never on a drive', () => {
  const spot = (kind, ...groups) => ({ route: { kind }, zones: [{ targets: [] }, { targets: groups.map((group) => ({ group })) }] });
  assert.equal(needsCleanBoots(spot('track', 'snakes', 'frogs')), true);
  assert.equal(needsCleanBoots(spot('track', 'snakes', 'dusk')), false);
  assert.equal(needsCleanBoots(spot('public-road', 'frogs')), false);
});

test('saying it on the page settles that limit and no other', () => {
  const found = ['houses', 'late-bush', 'land', 'busy-road', 'start-gap', 'no-entry'].map((issue) => ({ issue }));
  const left = (kind) => unsettled(found, [], [{ kind }]).map((p) => p.issue);
  assert.deepEqual(left('houses'), ['land', 'busy-road', 'start-gap', 'no-entry']);
  assert.deepEqual(left('land'), ['houses', 'late-bush', 'busy-road', 'start-gap', 'no-entry']);
  assert.deepEqual(left('cliffs'), found.map((p) => p.issue));
  for (const k of Object.keys(ANSWERS)) assert.ok(kinds.includes(k), k);
  assert.ok(!Object.values(ANSWERS).flat().includes('no-entry'), 'Lucas decides those by name');
});

test('live cautions are short full sentences with a source, and match the land record', () => {
  const bad = [];
  for (const s of readJson('data/spots.json').spots) {
    const list = s.cautions ?? [];
    for (const c of list) {
      if (c.where.length > 160 || !/[.!]$/.test(c.where)) bad.push(`${s.id}: ${c.kind} needs one full sentence of 160 characters or fewer`);
      if (!c.source && !['houses', 'parking'].includes(c.kind)) bad.push(`${s.id}: ${c.kind} needs a source`);
    }
    if (new Set(list.map((c) => c.kind)).size !== list.length) bad.push(`${s.id}: one caution of each kind`);
    const need = { 'not-shown': 'land', 'crosses-private': 'private-land' }[s.tenure.publicLand];
    if (need && !list.some((c) => c.kind === need)) bad.push(`${s.id}: tenure says ${s.tenure.publicLand}, so it needs a ${need} caution`);
  }
  assert.deepEqual(bad, []);
});
