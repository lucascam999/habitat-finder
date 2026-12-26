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
  // The best days go by their own rating, not by their best spot.
  const rated = days.map((d, i) => ({ ...d, rating: { ten: i ? 4 : 8, part: 'night' } }));
  assert.deepEqual(bestOutings(rated, 2).map((d) => d.date), ['d1', 'd2']);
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

test('a vetoed night scores 0 but keeps what it would be if the forecast eases', async () => {
  const { withoutVeto } = await import('../../src/planner.js');
  const sp = { speciesId: 'test-frog', presence: 0.9, p2: 0.5, season: 1, weather: 0.8, today: 0 };
  const vetoed = { spot: { id: 'a' }, date: 'd1', score: { hours: 2, vetoes: [{ id: 'gust-veto', label: 'Gusts over 40 km/h' }], groups: { frogs: { today: 0, species: [sp] } } } };
  const days = planDays([vetoed], ['d1'], 'frogs', siteFor);
  assert.equal(days[0].best, null);
  assert.equal(days[0].vetoes[0].id, 'gust-veto');
  assert.ok(days[0].ifCalm[0].value > 0.3, 'the calm-night value is kept');
  assert.ok(withoutVeto(vetoed.score).groups.frogs.today > 0.3);
  assert.deepEqual(bestOutings(days), [], 'a vetoed night is never a best outing');
});
