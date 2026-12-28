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
  assert.deepEqual(ids(pickSpots(SPOTS, { ...DEFAULT_FILTER, mode: 'walk', time: 'night' })), ['frog-walk', 'gecko-walk-hard']);
});

test('walks and cruises are ranked together unless one is picked', () => {
  assert.equal(DEFAULT_FILTER.mode, 'all');
  assert.deepEqual(ids(pickSpots(SPOTS, { time: 'night' })), ['frog-walk', 'cruise', 'gecko-walk-hard']);
  assert.deepEqual(ids(pickSpots(SPOTS, { time: 'night', top: 2 })), ['frog-walk', 'cruise'], 'one top list, not one each');
});

test('cruise, day and effort toggles', () => {
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'cruise' })), ['cruise']);
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', time: 'day' })), ['dusk-only']);
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', effort: 'hard' })), ['gecko-walk-hard']);
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', effort: 'easy' })), ['frog-walk'], 'night unless told otherwise');
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', effort: 'easy', time: 'all' })), ['frog-walk', 'dusk-only']);
  assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', time: 'all' })), ['frog-walk', 'dusk-only', 'gecko-walk-hard'], 'All is day and night together');
});

test('radius and top N limit the pins', () => {
  assert.ok(ids(pickSpots(SPOTS, { mode: 'walk', radiusKm: 100 })).includes('far-away'));
  assert.equal(pickSpots(SPOTS, { mode: 'walk', top: 1 }).length, 1);
  assert.equal(pickSpots(SPOTS, {})[0].rank, 1);
});

test('a species counts once at its best likelihood', () => {
  const s = spot('x', { targets: [t('a', 'frogs', 'possible'), t('a', 'frogs', 'likely'), t('b', 'dusk', 'likely')] });
  assert.equal(habitatScore(s, 'night'), 3);
  assert.equal(habitatScore(s, 'day'), 3);
});

test('real spots: never more pins than asked, all within the radius', () => {
  const spots = readJson('data/spots.json').spots;
  for (const top of [10, 20]) {
    const list = pickSpots(spots, { top, radiusKm: 100, origin: START });
    assert.ok(list.length <= top);
    for (const p of list) assert.ok(p.km <= 100);
  }
});

test('Snakes / Frogs toggle keeps only that taxon, at night and by day', async () => {
  const { useSpecies } = await import('../../src/spot-filter.js');
  useSpecies([
    { id: 'a', taxon: 'frog' }, { id: 'b', taxon: 'frog' }, { id: 'c', taxon: 'lizard' },
    { id: 'd', taxon: 'snake' }, { id: 'e', taxon: 'snake' }
  ]);
  try {
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', group: 'frogs' })), ['frog-walk']);
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', group: 'snakes', time: 'night' })), []);
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', group: 'snakes', time: 'all' })), ['dusk-only']);
    assert.deepEqual(ids(pickSpots(SPOTS, { group: 'snakes', mode: 'cruise', time: 'all' })), ['cruise']);
    // e is a made-up diurnal snake: a day target only.
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', group: 'snakes', time: 'day' })), ['dusk-only']);
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', group: 'frogs', time: 'day' })), []);
  } finally {
    useSpecies([]);
  }
});

test('New spots only hides walked spots', async () => {
  const { useWalked } = await import('../../src/spot-filter.js');
  useWalked(['frog-walk']);
  try {
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', newOnly: true, time: 'night' })), ['gecko-walk-hard']);
    assert.deepEqual(ids(pickSpots(SPOTS, { mode: 'walk', newOnly: false, time: 'night' })), ['frog-walk', 'gecko-walk-hard']);
  } finally {
    useWalked([]);
  }
});

test('a gated road locked around dark is never a night cruise, only a day one', () => {
  const gated = { ...spot('gated', { methods: ['road-cruise'], targets: [t('d', 'snakes', 'likely'), t('e', 'dusk', 'likely')] }), openHoursOnly: { reason: 'x' } };
  assert.deepEqual(ids(pickSpots([gated], { mode: 'cruise', time: 'night' })), []);
  assert.deepEqual(ids(pickSpots([gated], { mode: 'cruise', time: 'day' })), ['gated']);
});

test('Saved shows every saved spot, past the radius and the top 10, with the other filters still on', async () => {
  const { useSaved } = await import('../../src/spot-filter.js');
  const near = Array.from({ length: 12 }, (_, i) => spot(`near-${i}`, { targets: [t('a', 'frogs', 'likely')] }));
  const far = { ...spot('far', { targets: [t('a', 'frogs', 'likely')] }), location: { lat: START.lat - 5, lng: START.lng } };
  const all = [...near, far, spot('not-saved', { targets: [t('a', 'frogs', 'likely')] })];
  useSaved([...near.map((s) => s.id), 'far']);
  try {
    const shown = ids(pickSpots(all, { savedOnly: true }));
    assert.equal(shown.length, 13);
    assert.ok(shown.includes('far') && !shown.includes('not-saved'));
    // A spot worth nothing tonight is still one he saved.
    assert.equal(pickSpots(all, { savedOnly: true }, () => 0).length, 13);
    assert.deepEqual(ids(pickSpots(all, { savedOnly: true, mode: 'cruise' })), []);
    assert.equal(pickSpots(all, {}).length, 10);
  } finally {
    useSaved([]);
  }
});
