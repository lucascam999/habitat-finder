// Planner ranking. Spots and scores here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDays, bestOutings, metricValue, weatherLine } from '../../src/planner.js';

const row = (spot, date, snakes, frogs, species = []) => ({
  spot: { id: spot }, date,
  score: { groups: { snakes: { today: snakes, species }, frogs: { today: frogs, species: [] } } }
});
const siteFor = (r) => ({ value: r.score.groups.snakes.today, ten: Math.floor(r.score.groups.snakes.today * 100) / 10 });

test('planner ranks spots per night and picks the best nights', () => {
  const rows = [row('a', 'd1', 0.1, 0.9), row('b', 'd1', 0.3, 0.2), row('a', 'd2', 0.5, 0.9), row('b', 'd2', 0, 0)];
  const days = planDays(rows, ['d1', 'd2'], 'snakes', siteFor);
  assert.equal(days[0].best.row.spot.id, 'b');
  assert.equal(days[1].ranked.length, 1, 'no-chance spots drop out');
  assert.deepEqual(bestOutings(days, 2).map((d) => d.date), ['d2', 'd1']);
  assert.equal(planDays(rows, ['d1'], 'frogs', siteFor)[0].best.row.spot.id, 'a');
});

test('planner can chase one species', () => {
  const r = row('a', 'd1', 0.2, 0.5, [{ speciesId: 'test-snake', today: 0.12 }]);
  assert.equal(metricValue(r, 'test-snake', siteFor).label, '12%');
  assert.equal(metricValue(r, 'all', siteFor).label, '2.0');
});

test('weather line is short and plain', () => {
  assert.equal(weatherLine({ tempWindow: 25.6, rhWindow: 85, rainDuring: 1.2, rain72: 14, gustMax: 20 }), '26 C, humid, rain 1.2 mm/h, 14 mm in 3 days');
  assert.equal(weatherLine(null), 'No forecast');
});
