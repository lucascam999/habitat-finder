// Planner ranking. Spots and scores here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindChance, kindOf, newKind } from '../../src/animals.js';
import { planDays, bestOutings, metricValue, weatherLine, dayWords, ageWords } from '../../src/planner.js';

const taxonOf = (id) => (/frog/.test(id) ? 'frog' : /skink/.test(id) ? 'lizard' : 'snake');
const kindFor = (r, metric) => kindChance(r.score, kindOf(metric), ['day', 'night'], taxonOf);
const row = (spot, date, snakes, frogs, species = [{ speciesId: 'test-snake', today: snakes, bestDay: snakes }]) => ({
  spot: { id: spot }, date,
  score: { groups: { snakes: { today: snakes, species }, frogs: { today: frogs, species: [{ speciesId: 'test-frog', today: frogs, bestDay: frogs }] } } }
});
const siteFor = (r) => ({ value: r.score.groups.snakes.today, ten: Math.floor(r.score.groups.snakes.today * 100) / 10 });

test('planner ranks spots per night and picks the best nights', () => {
  const rows = [row('a', 'd1', 0.1, 0.9), row('b', 'd1', 0.3, 0.2), row('a', 'd2', 0.5, 0.9), row('b', 'd2', 0, 0)];
  const days = planDays(rows, ['d1', 'd2'], 'snakes', siteFor, kindFor);
  assert.equal(days[0].best.row.spot.id, 'b');
  assert.equal(days[1].ranked.length, 1, 'no-chance spots drop out');
  // The best days go by their own rating, not by their best spot.
  const rated = days.map((d, i) => ({ ...d, rating: { ten: i ? 4 : 8, part: 'night' } }));
  assert.deepEqual(bestOutings(rated, 2).map((d) => d.date), ['d1', 'd2']);
  assert.equal(planDays(rows, ['d1'], 'frogs', siteFor, kindFor)[0].best.row.spot.id, 'a');
});

test('planner can chase one species', () => {
  const r = row('a', 'd1', 0.2, 0.5, [{ speciesId: 'test-snake', today: 0.12 }]);
  assert.equal(metricValue(r, 'test-snake', siteFor).label, '12%');
  assert.equal(metricValue(r, 'all', siteFor).label, '20');
});

test('day strip: past rain never makes a dry night wet, and storms and gusts are never called dry', () => {
  const w = { tempWindow: 20.4, rainDuring: 0, rain72: 12, gustMax: 15 };
  assert.deepEqual(dayWords(w), { temp: '20°', word: 'dry', past: '12 mm lately' });
  assert.equal(dayWords(w, { storm: 1 }).word, 'storm risk');
  assert.equal(dayWords(w, { storm: 2 }).word, 'storm risk');
  assert.equal(dayWords({ ...w, gustMax: 45 }).word, 'gusty');
  assert.deepEqual(dayWords({ ...w, rainDuring: 1, rain72: 1 }), { temp: '20°', word: 'rain', past: '' });
  assert.equal(dayWords(null).word, 'no forecast');
});

test('weather line is short and plain', () => {
  assert.equal(weatherLine({ tempWindow: 21.4, dayMax: 36.2, rhWindow: 85, rainDuring: 1.2, rain72: 14, gustMax: 20 }), '21° after dark (36° at its hottest), rain up to 1.2 mm an hour, 14 mm in the 3 days before, gusts 20 km/h, humid');
  assert.equal(weatherLine({ tempWindow: 28, rainDuring: 0, rain72: 0, gustMax: 12 }, { day: true }), '28° while out, dry while out, gusts 12 km/h');
  assert.equal(weatherLine(null), 'No forecast');
});

test('a vetoed night scores 0 but keeps what it would be if the forecast eases', async () => {
  const { withoutVeto } = await import('../../src/planner.js');
  const sp = { speciesId: 'test-frog', presence: 0.9, p2: 0.5, season: 1, weather: 0.8, today: 0 };
  const vetoed = { spot: { id: 'a' }, date: 'd1', score: { hours: 2, vetoes: [{ id: 'gust-veto', label: 'Gusts over 40 km/h' }], groups: { frogs: { today: 0, species: [sp] } } } };
  const days = planDays([vetoed], ['d1'], 'frogs', siteFor, kindFor);
  assert.equal(days[0].best, null);
  assert.equal(days[0].vetoes[0].id, 'gust-veto');
  assert.ok(days[0].ifCalm[0].value > 0.3, 'the calm-night value is kept');
  assert.ok(withoutVeto(vetoed.score).groups.frogs.today > 0.3);
  assert.deepEqual(bestOutings(days), [], 'a vetoed night is never a best outing');
});

test('a kind of animal is ranked on its better outing, and night alone never counts day animals', () => {
  const both = row('a', 'd1', 0.2, 0);
  both.score.groups.dusk = { today: 0.7, species: [{ speciesId: 'day-snake', today: 0.4, bestDay: 0.5 }, { speciesId: 'skink', today: 0.5, bestDay: 0.6 }] };
  const snakes = metricValue(both, 'snakes', siteFor, kindFor);
  assert.deepEqual([snakes.label, snakes.part], ['40%', 'day']);
  const night = kindChance(both.score, kindOf('snakes'), ['night'], taxonOf);
  assert.deepEqual([night.part, Math.round(night.chance * 100), night.who.group], ['night', 20, 'snakes']);
  assert.equal(kindChance(both.score, kindOf('lizards'), ['day', 'night'], taxonOf).who.table, 'day-lizard');
  assert.equal(kindChance(both.score, kindOf('lizards'), ['night'], taxonOf), null, 'no geckos here, so nothing by night');
});

test('choices kept under the old names come back as the new ones', () => {
  assert.deepEqual(['geckos', 'dusk', 'snakes', 'all', 'some-species'].map(newKind), ['lizards', 'lizards', 'snakes', 'all', 'some-species']);
});

test('a forecast says how old it is', () => {
  const min = 60000;
  assert.deepEqual([0, 20 * min, 55 * min, 170 * min, 72 * 60 * min].map(ageWords), ['just now', '20 minutes ago', '1 hour ago', '3 hours ago', '3 days ago']);
});
