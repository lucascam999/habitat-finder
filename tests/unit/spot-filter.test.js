import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSpots, habitatScore, DEFAULT_FILTER, START } from '../../src/spot-filter.js';
import { readJson } from './helpers.js';

// Made-up spots for the filter rules.
const spot = (id, { methods = ['trail'], level = 'easy', lat = -33.72, lng = 151.12, targets = [] } = {}) => ({
  id, name: id, methods, difficulty: { level }, location: { lat, lng, precision: 'area' },
  zones: [{ name: 'z', habitat: 'wet-forest-gully', targets }]
});
const t = (speciesId, group, likelihood) => ({ speciesId, group, likelihood });

const SPOTS = [
  spot('frog-walk', { targets: [t('a', 'frogs', 'likely'), t('b', 'frogs', 'likely')] }),
  spot('gecko-walk-hard', { level: 'hard', targets: [t('c', 'geckos', 'possible')] }),
  spot('cruise', { methods: ['road-cruise'], targets: [t('d', 'snakes', 'likely')] }),
  spot('dusk-only', { targets: [t('e', 'dusk', 'likely')] }),
  spot('far-away', { lat: -34.3, lng: 151.0, targets: [t('a', 'frogs', 'likely')] })
];
const ids = (list) => list.map((x) => x.spot.id);

test('walk at night ranks walks by habitat and drops cruises, dusk-only and far spots', () => {
  assert.deepEqual(ids(pickSpots(SPOTS, DEFAULT_FILTER)), ['frog-walk', 'gecko-walk-hard']);
});

test('cruise, dusk and effort toggles', () => {
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'cruise' })), ['cruise']);
  assert.deepEqual(ids(pickSpots(SPOTS, { time: 'dusk' })), ['dusk-only']);
  assert.deepEqual(ids(pickSpots(SPOTS, { effort: 'hard' })), ['gecko-walk-hard']);
  assert.deepEqual(ids(pickSpots(SPOTS, { effort: 'easy' })), ['frog-walk']);
});

test('radius and top N limit the pins', () => {
  assert.ok(ids(pickSpots(SPOTS, { radiusKm: 100 })).includes('far-away'));
  assert.equal(pickSpots(SPOTS, { top: 1 }).length, 1);
  assert.equal(pickSpots(SPOTS, {})[0].rank, 1);
});

test('a species counts once at its best likelihood', () => {
  const s = spot('x', { targets: [t('a', 'frogs', 'possible'), t('a', 'frogs', 'likely'), t('b', 'dusk', 'likely')] });
  assert.equal(habitatScore(s, 'night'), 3);
  assert.equal(habitatScore(s, 'dusk'), 3);
});

test('real spots: never more pins than asked, all within the radius', () => {
  const spots = readJson('data/spots.json').spots;
  for (const top of [10, 20]) {
    const list = pickSpots(spots, { top, radiusKm: 100, origin: START });
    assert.ok(list.length <= top);
    for (const p of list) assert.ok(p.km <= 100);
  }
});

test('Snakes / Frogs toggle keeps only that taxon, at night and at dusk', async () => {
  const { useSpecies } = await import('../../src/spot-filter.js');
  useSpecies([
    { id: 'a', taxon: 'frog' }, { id: 'b', taxon: 'frog' }, { id: 'c', taxon: 'lizard' },
    { id: 'd', taxon: 'snake' }, { id: 'e', taxon: 'snake' }
  ]);
  try {
    assert.deepEqual(ids(pickSpots(SPOTS, { group: 'frogs' })), ['frog-walk']);
    assert.deepEqual(ids(pickSpots(SPOTS, { group: 'snakes' })), []);
    assert.deepEqual(ids(pickSpots(SPOTS, { group: 'snakes', mode: 'cruise' })), ['cruise']);
    // e is a made-up diurnal snake: a dusk target only.
    assert.deepEqual(ids(pickSpots(SPOTS, { group: 'snakes', time: 'dusk' })), ['dusk-only']);
    assert.deepEqual(ids(pickSpots(SPOTS, { group: 'frogs', time: 'dusk' })), []);
  } finally {
    useSpecies([]);
  }
});

test('New spots only hides walked spots', async () => {
  const { useWalked } = await import('../../src/spot-filter.js');
  useWalked(['frog-walk']);
  try {
    assert.deepEqual(ids(pickSpots(SPOTS, { newOnly: true })), ['gecko-walk-hard']);
    assert.deepEqual(ids(pickSpots(SPOTS, { newOnly: false })), ['frog-walk', 'gecko-walk-hard']);
  } finally {
    useWalked([]);
  }
});

test('a gated road locked at dusk is never a night cruise, only a dusk one', () => {
  const gated = { ...spot('gated', { methods: ['road-cruise'], targets: [t('d', 'snakes', 'likely'), t('e', 'dusk', 'likely')] }), openHoursOnly: { reason: 'x' } };
  assert.deepEqual(ids(pickSpots([gated], { mode: 'cruise' })), []);
  assert.deepEqual(ids(pickSpots([gated], { mode: 'cruise', time: 'dusk' })), ['gated']);
});
