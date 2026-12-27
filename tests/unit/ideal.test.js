// The weather beside the ideal on a spot page: read off the score's own curves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idealFor, idealRange, idealRow } from '../../src/scoring/ideal.js';
import { bestTen, siteScore } from '../../src/scoring/site.js';
import { firstBox } from '../../src/spot-scores.js';

const temp = [[10, 0.2], [20, 0.8], [25, 1], [30, 1], [40, 0]];

test('the ideal is where the curve is within a tenth of its best', () => {
  assert.deepEqual(idealRange(temp).map((x) => Math.round(x * 10) / 10), [22.5, 31]);
  assert.deepEqual(idealRange([[0, 1], [10, 1]]), [null, null]);
  assert.equal(idealRange([[0, 0.5], [25, 1]])[1], null);
});

test('each condition is judged on the numbers as shown', () => {
  const at = (value) => idealRow({ input: 'tempWindow', value, points: temp });
  assert.deepEqual(at(22.6), { input: 'tempWindow', label: 'Temperature', now: '23\u00b0C', ideal: '23 to 31\u00b0C', ok: true });
  assert.equal(at(18).ok, false);
  assert.equal(at(35).ok, false);
  assert.equal(idealRow({ input: 'windMax', value: 5, points: [[0, 1], [10, 1], [20, 0]] }).ideal, 'up to 11 km/h');
  assert.equal(idealRow({ input: 'tempWindow', value: null, missing: true, points: temp }), null, 'no reading, no line');
  assert.equal(idealRow({ input: 'windMax', value: 5, points: [[0, 1], [40, 0.95]] }), null, 'never matters, no line');
  const rain = (value, points = [[0, 1], [0.5, 0.7], [2, 0.35]]) => idealRow({ input: 'rainDuring', value, points });
  assert.deepEqual([rain(0).now, rain(0).ok, rain(1).now, rain(1).ok], ['none', true, 'light', false]);
  assert.equal(rain(1, [[0, 1], [5, 1], [10, 0.7]]), null, 'rain that suits frogs is not worth a line');
});

test('the animals carrying the most chance pick the curves, and only that outing counts', () => {
  const cond = (value) => ({ activity: 0.5, detection: 1, factors: [{ input: 'tempWindow', value, points: temp }] });
  const score = { groups: {
    snakes: { conditions: cond(15), window: { startMin: 1200, endMin: 1380 }, guilds: { own: { conditions: cond(24) } }, species: [{ speciesId: 'a', bestDay: 0.1 }, { speciesId: 'b', guild: 'own', bestDay: 0.4 }] },
    dusk: { conditions: cond(30), species: [{ speciesId: 'c', bestDay: 0.9 }] }
  } };
  assert.equal(idealFor(score, 'night', () => true).rows[0].now, '24\u00b0C');
  assert.equal(idealFor(score, 'night', (id) => id === 'a').rows[0].now, '15\u00b0C');
  assert.equal(idealFor(score, 'night', () => true).fit, 0.5);
  assert.equal(idealFor(score, 'night', (id) => id === 'c'), null);
});

test('the best day is the same trip with every chance at its best', () => {
  const species = (today) => ({ groups: { dusk: { id: 'dusk', species: [{ speciesId: 'a', today, bestDay: 0.4 }] } } });
  const o = { spot: { difficulty: { level: 'easy' } }, speciesById: new Map(), profiles: new Map(), km: 20, part: 'day' };
  const now = siteScore(species(0.1), o);
  assert.equal(bestTen(now), siteScore(species(0.4), o).ten);
  assert.ok(now.ten < bestTen(now));
});

test('a spot opens on the filter, else on all animals of the better outing', () => {
  const box = (part, kind) => ({ part, kind });
  const rows = [[box('day', 'all'), box('night', 'all')], [null, box('night', 'frogs')], [box('day', 'snakes'), null]];
  assert.equal(firstBox(rows, { part: 'day', kind: 'all' }), rows[0][0]);
  assert.equal(firstBox(rows, { part: 'day', kind: 'frogs' }), rows[1][1], 'no frogs by day: the night ones');
  assert.equal(firstBox(rows, { part: 'night', kind: 'lizards' }), rows[0][1]);
  assert.equal(firstBox([[null, null]], { part: 'day' }), null);
});
