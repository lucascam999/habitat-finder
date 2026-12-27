// Intel conditions chart: drawn from the same curves as the scores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';
import { speciesConditions, matrix, strip, shade, rainAxis, stripAxes, WIND, TEMP } from '../../src/scoring/conditions.js';
import { curve } from '../../src/scoring/model.js';

const model = JSON.parse(readFileSync(join(ROOT, 'data/scoring-model.json'), 'utf8'));
const G = Object.fromEntries(model.groups.map((g) => [g.id, g]));

test('a species with its own curves uses them; others use the group curve', () => {
  const gbf = speciesConditions(G.frogs, 'giant-burrowing-frog');
  assert.ok(gbf.own('tempWindow'));
  assert.equal(rainAxis(gbf).input, 'rain24');
  const toad = speciesConditions(G.frogs, 'red-crowned-toadlet');
  assert.ok(toad.own('rain72'));
  assert.ok(!toad.own('tempWindow'));
  assert.equal(toad.factor('tempWindow'), G.frogs.factors.find((f) => f.input === 'tempWindow'));
});

test('matrix cells are the product of the temperature and rain curves, best cell is 1', () => {
  const c = speciesConditions(G.frogs, 'red-crowned-toadlet');
  const m = matrix(c);
  assert.equal(Math.max(...m.cells.flat()), 1);
  assert.equal(m.cells[m.best.row][m.best.col], 1);
  const ft = c.factor('tempWindow').points; const fr = c.factor('rain72').points;
  const raw = (i, j) => curve(ft, m.temps[j]) * curve(fr, m.rains[i]);
  const top = raw(m.best.row, m.best.col);
  assert.ok(Math.abs(m.cells[3][5] - raw(3, 5) / top) < 1e-9);
  assert.equal(m.temps[0], TEMP.min);
  assert.ok(m.rains[0] > m.rains.at(-1), 'most rain at the top');
});

test('wind strip is red past the gust veto; a group with no rain curve shows no rain effect', () => {
  const c = speciesConditions(G.snakes, 'diamond-python');
  const w = strip(c, WIND);
  assert.ok(w.filter(([x]) => x > 40).every(([, v]) => v === 0));
  assert.ok(w.filter(([x]) => x <= 40).every(([, v]) => v > 0));
  const m = matrix(c);
  for (const row of m.cells) assert.deepEqual(row, m.cells[0]);
});

test('chart colours only use theme variables', () => {
  for (const v of [0, 0.3, 0.5, 0.8, 1]) assert.match(shade(v), /^color-mix\(in oklab, var\(--go-bar-\d\) \d+%, var\(--go-bar-\d\)\)$/);
});

test('the value at any point matches the squares, and holds at the edges', () => {
  const m = matrix(speciesConditions(G.frogs, 'red-crowned-toadlet'));
  assert.ok(Math.abs(m.at(m.temps[5], m.rains[3]) - m.cells[3][5]) < 1e-9);
  assert.equal(m.at(TEMP.min - 10, 0), m.at(TEMP.min, 0));
});

test('a species whose own curve is off the matrix still gets a strip for it (Diamond Python day heat, 27 Dec)', async () => {
  const snakes = G.snakes;
  const inputs = (id) => stripAxes(speciesConditions(snakes, id)).map((a) => a.input);
  assert.ok(inputs('diamond-python').includes('dayMax'));
  assert.ok(!inputs('eastern-small-eyed-snake').includes('dayMax'), 'group curve only');
});
