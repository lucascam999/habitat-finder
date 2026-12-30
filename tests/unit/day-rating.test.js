// One rating per day. Spots, animals and numbers here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { betterRating, dayRating, nearRows, ratingWhy, unsafeShare } from '../../src/scoring/day-rating.js';

const gust = { id: 'gust-veto', label: 'Gusts over 40 km/h' };
const row = (pct, { km = 5, vetoed = false, snakes = pct } = {}) => ({
  km,
  score: {
    night: { overall: pct, overallVetoed: vetoed, groups: { snakes: { pct: snakes, vetoed } }, species: { 'test-snake': { pct: snakes, vetoed } }, day: { pct: 40, vetoed: false } },
    groups: { snakes: { id: 'snakes', species: [{ speciesId: 'test-snake' }], conditions: { vetoes: vetoed ? [gust] : [] } }, dusk: { id: 'dusk', species: [], conditions: { vetoes: [] } } }
  }
});
const many = (n, ...a) => Array.from({ length: n }, () => row(...a));

test('gusty spots count as their weather really is, and are named (Lucas, 29 Dec 2026: never 0)', () => {
  const r = dayRating([...many(8, 90), ...many(2, 90, { vetoed: true })]);
  assert.equal(r.ten, 9);
  assert.equal(r.go.level, 4);
  assert.equal(unsafeShare(r), '20% of spots near you are too gusty');
});

test('under half the spots safe: the number stays, the word is never Definitely go and carries a warning', () => {
  assert.equal(dayRating([...many(5, 80), ...many(5, 80, { vetoed: true })]).ten, 8);
  const most = dayRating([...many(2, 80), ...many(8, 80, { vetoed: true })]);
  assert.equal(most.ten, 8);
  assert.equal(most.go.level, 3);
  assert.equal(most.go.warn, true);
  const none = dayRating(many(10, 95, { vetoed: true }));
  assert.equal(none.ten, 9.5);
  assert.equal(none.go.level, 3);
  assert.match(none.go.why, /not advised/);
  assert.equal(unsafeShare(none), 'all spots near you are too gusty');
});

test('the same number is always the same colour', () => {
  assert.equal(dayRating(many(10, 89.96)).go.level, dayRating(many(10, 90.04)).go.level);
});

test('only near spots count, or the nearest few where spots are sparse', () => {
  assert.equal(dayRating([...many(10, 50), ...many(50, 95, { km: 90 })]).ten, 5);
  assert.equal(nearRows([...many(3, 50, { km: 80 }), ...many(20, 50, { km: 200 })]).length, 10);
  // With a search distance, only what is inside it counts, however few.
  assert.equal(dayRating([...many(2, 50, { km: 10 }), ...many(50, 95, { km: 90 })], { within: 30 }).ten, 5);
  assert.equal(dayRating(many(20, 95, { km: 90 }), { within: 30 }), null);
});

test('rates a group, a species or the day, and says nothing without a forecast', () => {
  const rows = many(10, 90, { snakes: 20 });
  assert.equal(dayRating(rows, { group: 'snakes' }).ten, 2);
  assert.equal(dayRating(rows, { speciesId: 'test-snake' }).ten, 2);
  assert.equal(dayRating(rows, { part: 'day' }).ten, 4);
  assert.equal(dayRating(rows, { group: 'frogs' }), null);
  assert.equal(betterRating([dayRating(rows, { part: 'day' }), dayRating(rows)]).part, 'night');
  assert.equal(betterRating([null]), null);
});

test('says what the word rests on, and not advised instead once most spots are unsafe', () => {
  assert.equal(ratingWhy(dayRating(many(10, 90))), 'better than 9 in 10 nights');
  assert.equal(ratingWhy(dayRating([...many(8, 90), ...many(2, 90, { vetoed: true })])), 'better than 9 in 10 nights, but 20% of spots near you are too gusty');
  assert.equal(ratingWhy(dayRating([...many(2, 90), ...many(8, 90, { vetoed: true })])), 'not advised: 80% of spots near you are too gusty');
  const who = 'the animals near you';
  assert.equal(ratingWhy(dayRating(many(10, 5)), { who }), 'worse than 9 in 10 nights for the animals near you');
  assert.equal(ratingWhy(dayRating([...many(8, 90), ...many(2, 90, { vetoed: true })]), { who }), 'better than 9 in 10 nights for the animals near you, but 20% of spots are too gusty');
  assert.equal(ratingWhy(dayRating(many(3, 90, { vetoed: true })), { who, hours: '7 to 10pm' }), 'not advised 7 to 10pm: all spots near you are too gusty');
  assert.equal(ratingWhy(dayRating(many(1, 90, { vetoed: true }))), 'not advised: the only spot near you is too gusty');
});
