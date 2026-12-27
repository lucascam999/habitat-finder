import test from 'node:test';
import assert from 'node:assert/strict';
import { recentFinds, recentAt, ageWeight, RECENT_LOG_ODDS } from '../../src/scoring/recent.js';

const feed = [{ id: 'made-up-walk', records: [
  { speciesId: 'frog-a', observed: '2026-01-10', grade: 'research', obscured: false, nearWalk: true },
  { speciesId: 'frog-a', observed: '2026-01-11', grade: 'research', obscured: false, nearWalk: true },
  { speciesId: 'frog-b', observed: '2026-01-10', grade: 'research', obscured: false },
  { speciesId: 'frog-c', observed: '2026-01-10', grade: 'research', obscured: true, nearWalk: true },
  { speciesId: 'frog-t', observed: '2026-01-10', grade: 'research', obscured: false, nearWalk: true },
  { speciesId: 'frog-n', observed: '2026-01-10', grade: 'needs_id', obscured: false, nearWalk: true },
  { speciesId: 'snake-a', observed: '2026-01-10', grade: 'research', obscured: false, nearWalk: true }
] }];
const group = (id) => (id.startsWith('frog') ? 'frogs' : 'snakes');

test('recent finds: only finds beside the walk lift, never threatened or obscured, and only groups the test supported', () => {
  const at = recentAt(recentFinds(feed, new Set(['frog-t'])), 'made-up-walk', '2026-01-12', group);
  const a = at('frog-a');
  assert.equal(a.daysAgo, 1, 'the newest find sets it');
  assert.ok(Math.abs(a.factor - Math.exp(RECENT_LOG_ODDS.frogs / 2)) < 1e-9, 'two finds count as one');
  assert.equal(at('frog-b'), null, 'not beside the walk');
  assert.equal(at('frog-c'), null, 'obscured');
  assert.equal(at('frog-t'), null, 'threatened');
  assert.equal(at('snake-a'), null, 'no lift found for night snakes');
  assert.ok(at('frog-n').factor < a.factor && at('frog-n').factor > 1, 'awaiting ID counts for less');
  assert.equal(recentAt(recentFinds(feed), 'other-walk', '2026-01-12', group)('frog-a'), null);
});

test('recent finds fade: full for 30 days, gone by 60, and nothing from after the evening', () => {
  assert.equal(ageWeight(-1), 0);
  assert.equal(ageWeight(0), 1);
  assert.equal(ageWeight(30), 1);
  assert.equal(ageWeight(45), 0.5);
  assert.equal(ageWeight(60), 0);
  assert.equal(recentAt(recentFinds(feed), 'made-up-walk', '2026-03-30', group)('frog-a'), null);
  assert.equal(recentAt(recentFinds(feed), 'made-up-walk', '2026-01-05', group)('frog-a'), null);
});
