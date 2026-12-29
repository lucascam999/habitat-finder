import test from 'node:test';
import assert from 'node:assert/strict';
import { animalsText, filtersText } from '../../src/filter-names.js';

const F = { mode: 'all', group: 'all', effort: 'any', time: 'night', top: 20 };

test('the map line names every filter that is on', () => {
  assert.equal(filtersText(F), 'Top 20: walks and cruises, night, any difficulty');
  assert.equal(filtersText({ ...F, unseen: true }), 'Top 20: unseen species, walks and cruises, night, any difficulty');
  assert.equal(filtersText({ ...F, targetsOnly: true }), 'Top 20: target species, walks and cruises, night, any difficulty');
  assert.equal(filtersText({ ...F, newOnly: true, unseen: true, targetsOnly: true, group: 'snakes', mode: 'walk', effort: 'easy' }),
    'Top 20: new spots, unseen target snakes, walk, night, easy');
  assert.equal(filtersText({ ...F, savedOnly: true, group: 'frogs' }), 'Saved: frogs, walks and cruises, night, any difficulty');
});

test('a picked species leads, with the other filters after it', () => {
  const sp = { commonName: 'Test Night Frog' };
  assert.equal(filtersText(F, sp), 'Test Night Frog tonight: top 20, walks and cruises, any difficulty');
  assert.equal(filtersText({ ...F, newOnly: true, unseen: true, time: 'day' }, sp), 'Test Night Frog today: top 20, new spots, unseen species, walks and cruises, any difficulty');
});

test('no animal filter, no words for it', () => assert.equal(animalsText(F), ''));
