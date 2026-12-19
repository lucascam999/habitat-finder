import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetTime, describe, pickerRows, loadTargets, saveTargets, DEFAULT_TARGETS } from '../../src/targets.js';
import { DEFAULT_FILTER } from '../../src/spot-filter.js';

// Made-up species and spots.
const sp = (id, group, activity, extra = {}) => ({ id, commonName: id.replace(/-/g, ' '), scientificName: `Testus ${id}`, group, activity, threatened: false, ...extra });
const SPECIES = [
  sp('night-frog', 'frogs', 'nocturnal'),
  sp('day-snake', 'dusk', 'diurnal', { taxon: 'snake' }),
  sp('rare-gecko', 'geckos', 'nocturnal', { threatened: true }),
  sp('unseen-frog', 'frogs', 'nocturnal')
];
const spot = (id, targets, extra = {}) => ({
  id, name: id, methods: ['trail'], difficulty: { level: 'easy' }, location: { lat: -33.72, lng: 151.12, precision: 'area' },
  zones: [{ name: 'z', habitat: 'wet-forest-gully', targets }], ...extra
});
const t = (speciesId, group) => ({ speciesId, group, likelihood: 'possible' });
const SPOTS = [
  spot('a', [t('night-frog', 'frogs'), t('day-snake', 'dusk')]),
  spot('b', [t('night-frog', 'frogs')]),
  spot('far', [t('rare-gecko', 'geckos')], { location: { lat: -34.3, lng: 151.0, precision: 'area' } })
];

test('diurnal species switch the map to dusk, night species to night', () => {
  assert.equal(targetTime(SPECIES[1]), 'dusk');
  assert.equal(targetTime(SPECIES[0]), 'night');
  assert.equal(targetTime({ group: 'dusk', activity: 'crepuscular' }), 'dusk');
  assert.equal(describe(SPECIES[1]), 'Snake, dusk only');
  assert.match(describe(SPECIES[2]), /threatened, area level only/);
});

test('picker puts starred targets first and counts spots in range', () => {
  const rows = pickerRows(SPECIES, SPOTS, DEFAULT_FILTER, ['day-snake']);
  assert.deepEqual(rows.targets.map((r) => [r.species.id, r.spots]), [['day-snake', 1]]);
  assert.deepEqual(rows.all.map((r) => [r.species.id, r.spots]), [['night-frog', 2], ['rare-gecko', 0]]);
  assert.deepEqual(rows.none.map((r) => r.species.id), ['unseen-frog']);
});

test('picker search matches common or scientific names', () => {
  const rows = pickerRows(SPECIES, SPOTS, DEFAULT_FILTER, [], 'testus rare');
  assert.deepEqual([...rows.targets, ...rows.all, ...rows.none].map((r) => r.species.id), ['rare-gecko']);
});

test('targets persist and fall back to the defaults', () => {
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.deepEqual(loadTargets(store), [...DEFAULT_TARGETS]);
  saveTargets(['night-frog'], store);
  assert.deepEqual(loadTargets(store), ['night-frog']);
  mem.set('hf-targets', '{bad');
  assert.deepEqual(loadTargets(store), [...DEFAULT_TARGETS]);
});
