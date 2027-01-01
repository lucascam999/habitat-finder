import test from 'node:test';
import assert from 'node:assert/strict';
import { animalsText, filtersText } from '../../src/filter-names.js';

const F = { mode: 'all', group: 'all', effort: 'any', time: 'night', top: 20, radiusKm: 30 };

test('the map line names every filter that is on', () => {
  assert.equal(filtersText(F), 'Top 20 tonight within 30 km');
  assert.equal(filtersText({ ...F, late: true }), 'Top 20 tonight within 30 km: late night');
  assert.equal(filtersText({ ...F, late: true, time: 'day' }), 'Top 20 today within 30 km');
  assert.equal(filtersText({ ...F, unseen: true }), 'Top 20 tonight within 30 km: unseen species');
  assert.equal(filtersText({ ...F, targetsOnly: true }), 'Top 20 tonight within 30 km: target species');
  assert.equal(filtersText({ ...F, newOnly: true, unseen: true, targetsOnly: true, group: 'snakes', mode: 'walk', effort: 'easy' }),
    'Top 20 tonight within 30 km: new spots, unseen target snakes, walks only, easy');
  assert.equal(filtersText({ ...F, savedOnly: true, group: 'frogs' }), 'Saved spots tonight: frogs');
});

test('a picked species leads, with the other filters after it', () => {
  const sp = { commonName: 'Test Night Frog' };
  assert.equal(filtersText(F, sp), 'Test Night Frog: top 20 tonight within 30 km');
  assert.equal(filtersText({ ...F, newOnly: true, unseen: true, time: 'day' }, sp), 'Test Night Frog: top 20 today within 30 km, new spots, unseen species');
});

test('no animal filter, no words for it', () => assert.equal(animalsText(F), ''));

test('Targets only says how many targets count in this search', () => {
  assert.equal(animalsText({ targetsOnly: true, group: 'all', targetsInUse: 4, targetsAll: 6 }), 'target species (4 of 6)');
  assert.equal(animalsText({ targetsOnly: true, group: 'snakes', targetsInUse: 2, targetsAll: 2 }), 'target snakes (2)');
  assert.equal(animalsText({ group: 'all', targetsInUse: 2 }), '');
});
