import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idealText, nightFit } from '../../src/walk-fit.js';
import { matrix, speciesConditions } from '../../src/scoring/conditions.js';
import { readJson } from './helpers.js';

const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
const groups = Object.fromEntries(readJson('data/species.json').species.map((s) => [s.id, s.group]));
const run = (ids, wx, extra = {}) => nightFit(ids, { groupOf: (id) => groups[id], groupModels, wx, ...extra });
const night = (o = {}) => ({ tempWindow: 24, rain72: 40, rain24: 20, rhWindow: 90, windMax: 5, gustMax: 10, ...o });

test('ideal weather scores near the top, and each condition pulls it down on its own', () => {
  const fit = (o) => run(['striped-marsh-frog'], { night: night(o) }).rows[0].fit;
  assert.ok(fit() > 0.8, `${fit()}`);
  assert.ok(fit({ tempWindow: 11 }) < fit());
  assert.ok(fit({ rain72: 0 }) < fit());
  assert.equal(fit({ gustMax: 90 }), fit(), 'gusts over the safety limit never make a match 0');
  assert.ok(fit({ windMax: 60, gustMax: 90 }) > 0);
});

test('agrees with the Intel chart on temperature and rain', () => {
  const cond = speciesConditions(groupModels.get('frogs'), 'red-crowned-toadlet');
  const [r] = run(['red-crowned-toadlet'], { night: night({ tempWindow: 17, rain72: 7 }) }).rows;
  assert.ok(Math.abs(r.parts[0].v * r.parts[1].v - matrix(cond).at({ tempWindow: 17, rain72: 7, rain24: 7 })) < 0.03);
});

test('finds first, then the most recorded at the site; an animal he was not out for is left out', () => {
  const ids = ['eastern-stone-gecko', 'broad-tailed-gecko', 'bandy-bandy', 'red-crowned-toadlet', 'water-dragon'];
  const { rows } = run(ids, { night: night({ tempWindow: 14 }), dusk: null }, { found: new Map([['red-crowned-toadlet', 'heard']]), targets: new Set(['bandy-bandy']), common: new Map([['broad-tailed-gecko', 9], ['bandy-bandy', 1]]) });
  assert.deepEqual(rows.map((r) => r.id), ['red-crowned-toadlet', 'broad-tailed-gecko', 'bandy-bandy', 'eastern-stone-gecko']);
});

test('ideal ranges read plainly', () => {
  const axis = { min: 10, max: 30, unit: 'C' };
  assert.equal(idealText({ axis, from: 10, to: 30 }), 'any');
  assert.equal(idealText({ axis, any: true }), 'any');
  assert.equal(idealText({ axis, from: 22, to: 30 }), '22\u00b0+');
  assert.equal(idealText({ axis, from: 10, to: 18 }), 'to 18\u00b0');
  assert.equal(idealText({ axis, from: 16, to: 22 }), '16-22\u00b0');
});
