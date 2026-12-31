// Intel conditions chart: drawn from the same curves as the scores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';
import { speciesConditions, matrix, strip, shade, rainAxis, stripAxes, WIND, TEMP, along, chartChoices, choiceBasis, choiceText, defaultPair } from '../../src/scoring/conditions.js';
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
  assert.equal(m.cells[m.ys.indexOf(m.best.y)][m.xs.indexOf(m.best.x)], 1);
  const ft = c.factor('tempWindow').points; const fr = c.factor('rain72').points;
  const raw = (i, j) => curve(ft, m.xs[j]) * curve(fr, m.ys[i]);
  const top = raw(m.ys.indexOf(m.best.y), m.xs.indexOf(m.best.x));
  assert.ok(Math.abs(m.cells[3][5] - raw(3, 5) / top) < 1e-9);
  assert.equal(m.xs[0], TEMP.min);
  assert.ok(m.ys[0] > m.ys.at(-1), 'most rain at the top');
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
  assert.ok(Math.abs(m.at({ tempWindow: m.xs[5], rain72: m.ys[3] }) - m.cells[3][5]) < 1e-9);
  assert.equal(m.at({ tempWindow: TEMP.min - 10, rain72: 0 }), m.at({ tempWindow: TEMP.min, rain72: 0 }));
});

test('a species whose own curve is off the matrix still gets a strip for it (Diamond Python day heat, 27 Dec)', async () => {
  const snakes = G.snakes;
  const inputs = (id) => stripAxes(speciesConditions(snakes, id)).map((a) => a.input);
  assert.ok(inputs('diamond-python').includes('dayMax'));
  assert.ok(!inputs('eastern-small-eyed-snake').includes('dayMax'), 'group curve only');
});

const every = () => model.groups.flatMap((g) => [...new Set((g.guilds ?? []).flatMap((u) => u.species)), 'no-curves-of-its-own'].map((id) => [g.id, id, speciesConditions(g, id)]));

test('any condition can go on the chart, the strongest first, and it opens on two that matter', () => {
  for (const [group, id, c] of every()) {
    const list = chartChoices(c, group);
    assert.equal(new Set(list.map((x) => x.axis.input)).size, list.length, id);
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].effect >= list[i].effect, id);
    // Every curve the scores use can be picked, and is never called unknown.
    for (const f of c.model.factors) assert.notEqual(list.find((x) => x.axis.input === f.input)?.known ?? 'none', 'none', `${id} ${f.input}`);
    const pair = defaultPair(c, group);
    for (const side of ['across', 'up']) assert.equal(list.find((x) => x.axis.input === pair[side])?.known, 'curve', `${id} ${side}`);
    for (const x of list) assert.doesNotMatch(`${choiceText(c, x)} ${choiceBasis(c, x, 'frog') ?? ''} ${x.ends}`, /undefined|NaN|null/, id);
  }
});

test('nothing known is said as that and never coloured; looked for and not found is said apart', () => {
  const bandy = speciesConditions(G.snakes, 'bandy-bandy');
  const cloud = chartChoices(bandy, 'snakes').find((x) => x.axis.input === 'cloudWindow');
  assert.equal(cloud.known, 'none');
  assert.match(choiceText(bandy, cloud), /^Not enough evidence/);
  assert.equal(choiceBasis(bandy, cloud, 'night snake'), null);
  const python = speciesConditions(G.snakes, 'diamond-python');
  const rain = chartChoices(python, 'snakes').find((x) => x.axis.input === 'rainDuring');
  assert.equal(rain.known, 'flat');
  assert.match(choiceText(python, rain), /no difference found/);
});

test('what each condition does is read off its curve, with whose curve it is', () => {
  const say = (group, id, input, kind) => { const c = speciesConditions(G[group], id); const x = chartChoices(c, group).find((y) => y.axis.input === input); return `${choiceText(c, x)} ${choiceBasis(c, x, kind)}`; };
  assert.equal(say('snakes', 'golden-crowned-snake', 'rhWindow', 'night snake'), 'Best from 77% to 87%. Falls to about 50% of that at 40%. From records of this species.');
  assert.equal(say('snakes', 'golden-crowned-snake', 'rainDuring', 'night snake'), 'Best with no rain. Falls to about 25% of that at 5 mm an hour. From records of night snakes in general, not this species.');
  assert.equal(say('geckos', 'lesueurs-velvet-gecko', 'windMax', 'gecko'), 'Best up to 13 km/h. Falls to about 60% of that at 30 km/h. Our estimate for geckos in general, not this species.');
});

test('calm, dry and clear go at the top of the side, and marks land on their own square', () => {
  const c = speciesConditions(G.geckos, 'lesueurs-velvet-gecko');
  const list = chartChoices(c, 'geckos');
  const [across, up] = ['moonlight', 'windMax'].map((k) => list.find((x) => x.axis.input === k).axis);
  const m = matrix(c, { across, up });
  assert.equal(m.ys[0], 0);
  assert.equal(along(up, 0, true), 1);
  assert.equal(along(across, 0), 0, 'left to right is never turned round');
  assert.deepEqual([m.best.x, m.best.y], [0, 0]);
  assert.ok(Math.abs(m.at({ moonlight: m.xs[20], windMax: m.ys[16] }) - m.cells[16][20]) < 1e-9);
});
