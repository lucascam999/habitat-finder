import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blend, idealPoint, shortfall, sortRows, spread, viewRows } from '../../src/walk-matrix.js';
import { nightFit } from '../../src/walk-fit.js';
import { chartSpecies, recordCounts } from '../../src/forecast-fit.js';
import { CLOUD, DAY_MAX, GROUP_AXIS, HUMIDITY, RAIN72, RAIN_NOW, TEMP_DAY, WIND, effect, matrix, sharedAxis, speciesAxis, speciesConditions } from '../../src/scoring/conditions.js';
import { readJson } from './helpers.js';

const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
const cond = (id) => speciesConditions(groupModels.get(species.get(id).group), id);

test('a bubble sits where Intel puts its perfect ring, and no rain curve means no rain claim', () => {
  const m = matrix(cond('red-crowned-toadlet'));
  const p = idealPoint(cond('red-crowned-toadlet'));
  assert.ok(Math.abs(p.temp - m.best.x) <= 1 && Math.abs(p.up - m.best.y) <= 2.5, JSON.stringify([p, m.best]));
  assert.equal(idealPoint(cond('golden-crowned-snake')).up, null);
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
  assert.match(say({ gustMax: 90 }), /ideal range/, 'gusts are a warning of their own, never a match of 0');
});

test('species can lead by records or by how close the night is', () => {
  const rows = [{ id: 'a', fit: 0.9 }, { id: 'b', fit: 0.2 }, { id: 'c', fit: 0.5 }];
  const ids = (s) => sortRows(rows, s, new Map([['c', 40], ['a', 3]])).map((r) => r.id).join('');
  assert.deepEqual(['common', 'ideal'].map(ids), ['cab', 'acb']);
});

test('each bubble over the chart shows its own animals, on the outing they are out for', () => {
  const taxon = { frog: 'frog', gecko: 'lizard', goanna: 'lizard', brown: 'snake' };
  const rows = [{ id: 'frog', group: 'frogs', fit: 0.9 }, { id: 'gecko', group: 'geckos', fit: 0.8 }, { id: 'goanna', group: 'dusk', fit: 0.5, target: true }, { id: 'brown', group: 'dusk', fit: 0.7 }];
  const ids = (view, part) => viewRows(rows, view, { part, kind: (id) => taxon[id], seen: new Set(['brown']) }).map((r) => r.id).join(' ');
  assert.equal(ids('close', 'day'), 'brown goanna');
  assert.equal(ids('close', 'night'), 'frog gecko');
  assert.equal(ids('frogs', 'day'), 'frog', 'frogs are out at night, even at midday');
  assert.equal(ids('lizards', 'day'), 'goanna');
  assert.equal(ids('lizards', 'night'), 'gecko');
  assert.equal(ids('targets', 'night'), 'goanna');
  assert.equal(ids('unseen', 'day'), 'goanna');
  assert.equal(viewRows(rows, 'unseen', {}).length, 0, 'nothing seen yet: no Unseen bubble');
});

test('the side of the chart is what matters to the animals on it, never a condition that does nothing', () => {
  const side = (id) => speciesAxis(cond(id), species.get(id).group).input;
  assert.equal(side('red-crowned-toadlet'), RAIN72.input);
  assert.equal(side('giant-burrowing-frog'), RAIN72.input);
  assert.equal(side('lace-monitor'), CLOUD.input);
  assert.equal(side('diamond-python'), DAY_MAX.input);
  assert.equal(side('golden-crowned-snake'), HUMIDITY.input);
  assert.equal(side('broad-headed-snake'), RAIN_NOW.input);
  assert.equal(side('lesueurs-velvet-gecko'), WIND.input);
  for (const s of species.values()) if (groupModels.has(s.group)) assert.ok(effect(cond(s.id), speciesAxis(cond(s.id), s.group)) >= 0.1, s.id);
  const row = (id) => ({ group: species.get(id).group });
  assert.equal(sharedAxis([row('lace-monitor'), row('diamond-python'), row('diamond-python')]).input, RAIN_NOW.input);
  assert.equal(sharedAxis([row('diamond-python'), row('diamond-python'), row('red-crowned-toadlet')]).input, RAIN72.input);
});

test('best is up: calm air and clear sky at the top, and a day chart reaches past 30 degrees', () => {
  const rows = blend([cond('lace-monitor')], GROUP_AXIS.dusk, TEMP_DAY);
  const mid = (i) => rows[i][11];
  assert.ok(mid(0) > mid(rows.length - 1));
  assert.ok(idealPoint(cond('eastern-blue-tongue'), GROUP_AXIS.dusk, TEMP_DAY).temp > 30);
});

test('a cloudy day and a cool day before the night count against reptiles, in words and in the match', () => {
  const wx = (o) => ({ tempWindow: 26.5, rain72: 0, rain24: 0, rainDuring: 0, rhWindow: 60, windMax: 3, gustMax: 8, cloudWindow: 0, dayMax: 36, ...o });
  const row = (id, o) => nightFit([id], { groupOf: (x) => species.get(x).group, groupModels, wx: { night: wx(o), dusk: wx(o) } }).rows[0];
  assert.match(shortfall(row('lace-monitor', {})), /ideal range/);
  assert.match(shortfall(row('lace-monitor', { cloudWindow: 100 })), /too cloudy/);
  assert.ok(row('lace-monitor', { cloudWindow: 100 }).fit < 0.5);
  assert.match(shortfall(row('diamond-python', { dayMax: 25 })), /short on heat through the day/);
  assert.doesNotMatch(shortfall(row('broad-headed-snake', { dayMax: 25 })), /heat/, 'only the python is known to follow the day');
  assert.match(shortfall(row('broad-headed-snake', { rainDuring: 2 })), /rain falling/);
  const { cloudWindow, dayMax, rainDuring, ...old } = wx();
  assert.ok(nightFit(['diamond-python'], { groupOf: () => 'snakes', groupModels, wx: { night: old } }).rows[0].fit > 0.9, 'an older walk with no such readings is not marked down');
});

test('the forecast chart lists only species of the groups being chased, once each', () => {
  const score = { groups: { snakes: { species: [{ speciesId: 'x', bestDay: 0.1 }, { speciesId: 'none', bestDay: 0 }] }, dusk: { species: [{ speciesId: 'd', bestDay: 0.4 }] } } };
  assert.deepEqual(chartSpecies([score, score], ['snakes', 'frogs']), ['x']);
  assert.equal(recordCounts([{ species: [{ id: 'x', allTime: 2 }] }, { species: [{ id: 'x', allTime: 5 }] }]).get('x'), 7);
});
