import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blend, idealPoint, shortfall, spread } from '../../src/walk-matrix.js';
import { nightFit } from '../../src/walk-fit.js';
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

test('bubbles wanting the same weather never cover each other or his night', () => {
  const taken = [{ x: 150, y: 20 }];
  const pts = spread(Array.from({ length: 18 }, () => ({ x: 150, y: 5 })), { width: 210, height: 170, taken });
  const all = [...taken, ...pts];
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 13)));
});

test('says how far off the night was in plain words', () => {
  const wx = (o) => ({ night: { tempWindow: 24, rain72: 40, rain24: 20, rhWindow: 82, windMax: 3, gustMax: 8, ...o } });
  const say = (o) => shortfall(nightFit(['golden-crowned-snake'], { groupOf: (id) => species.get(id).group, groupModels, wx: wx(o) }).rows[0]);
  assert.match(say({}), /ideal range/);
  assert.match(say({ tempWindow: 15 }), /\d\u00b0 too cool/);
  assert.doesNotMatch(say({ rain72: 0 }), /rain/);
  assert.match(say({ gustMax: 90 }), /safety limit/);
});
