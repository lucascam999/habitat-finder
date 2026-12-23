import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blend, idealPoint, shortfall, sortRows, spread } from '../../src/walk-matrix.js';
import { nightFit } from '../../src/walk-fit.js';
import { chartSpecies, recordCounts } from '../../src/forecast-fit.js';
import { matrix, speciesConditions } from '../../src/scoring/conditions.js';
import { readJson } from './helpers.js';

const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
const cond = (id) => speciesConditions(groupModels.get(species.get(id).group), id);

test('a bubble sits where Intel puts its perfect ring, and no rain curve means no rain claim', () => {
  const m = matrix(cond('red-crowned-toadlet'));
  const p = idealPoint(cond('red-crowned-toadlet'));
  assert.ok(Math.abs(p.temp - m.best.temp) <= 1 && Math.abs(p.rain - m.best.rain) <= 2.5, JSON.stringify([p, m.best]));
  assert.equal(idealPoint(cond('golden-crowned-snake')).rain, null);
});

test('one species colours the chart like Intel; several are averaged', () => {
  const id = 'red-crowned-toadlet';
  const one = blend([cond(id)]);
  const { cells } = matrix(cond(id));
  one.forEach((row, i) => row.forEach((v, j) => assert.ok(Math.abs(v - cells[i][j]) < 0.02)));
  const two = blend([cond(id), cond('golden-crowned-snake')]);
  assert.ok(two.flat().every((v) => v >= 0 && v <= 1));
});

test('bubbles wanting the same weather never cover each other', () => {
  const pts = spread(Array.from({ length: 18 }, () => ({ x: 150, y: 5 })), { width: 210, height: 170 });
  pts.forEach((a, i) => pts.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 13)));
});

test('says how far off the night was in plain words', () => {
  const wx = (o) => ({ night: { tempWindow: 24, rain72: 40, rain24: 20, rhWindow: 82, windMax: 3, gustMax: 8, ...o } });
  const say = (o) => shortfall(nightFit(['golden-crowned-snake'], { groupOf: (id) => species.get(id).group, groupModels, wx: wx(o) }).rows[0]);
  assert.match(say({}), /ideal range/);
  assert.match(say({ tempWindow: 15 }), /\d\u00b0 too cool/);
  assert.doesNotMatch(say({ rain72: 0 }), /rain/);
  assert.match(say({ gustMax: 90 }), /safety limit/);
});

test('species can lead by targets, by records or by how close the night is', () => {
  const rows = [{ id: 'a', fit: 0.9 }, { id: 'b', fit: 0.2, target: true }, { id: 'c', fit: 0.5 }];
  const ids = (s) => sortRows(rows, s, new Map([['c', 40], ['a', 3]])).map((r) => r.id).join('');
  assert.deepEqual(['targets', 'common', 'ideal'].map(ids), ['bac', 'cab', 'acb']);
});

test('the forecast chart lists only species of the groups being chased, once each', () => {
  const score = { groups: { snakes: { species: [{ speciesId: 'x', bestDay: 0.1 }, { speciesId: 'none', bestDay: 0 }] }, dusk: { species: [{ speciesId: 'd', bestDay: 0.4 }] } } };
  assert.deepEqual(chartSpecies([score, score], ['snakes', 'frogs']), ['x']);
  assert.equal(recordCounts([{ species: [{ id: 'x', allTime: 2 }] }, { species: [{ id: 'x', allTime: 5 }] }]).get('x'), 7);
});
