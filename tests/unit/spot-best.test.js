import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { monthSpan, weatherTiles } from '../../src/best-screen.js';
import { bestsFor, loadSpotBest } from '../../src/spot-best.js';

const months = (o) => Array.from({ length: 12 }, (_, i) => o[i + 1] ?? 0);
const block = (extra = {}) => ({ nights: 20, months: months({ 1: 10, 12: 10 }), temp: [18, 22], rain72: [5, 30], rh: [70, 90], wind: [4, 11.2], ...extra });

test('the best months read as a span, across the new year too', () => {
  assert.equal(monthSpan(months({ 11: 10, 12: 20, 1: 30, 2: 20, 3: 20 })), 'Nov to Mar');
  assert.equal(monthSpan(months({ 11: 10, 12: 20, 1: 1, 2: 20 })), 'Nov to Feb', 'a quiet month between two good ones counts');
  assert.equal(monthSpan(months({ 4: 50, 9: 50, 10: 1 })), 'Apr, Sep', 'a stray night is left out');
  assert.equal(monthSpan(months(Object.fromEntries(months({}).map((_, i) => [i + 1, 5])))), 'Any month');
  assert.equal(monthSpan(months({})), '');
});

test('weather is written in plain words, and what is missing is left out', () => {
  assert.deepEqual(weatherTiles(block()), [['Temperature', '18 to 22\u00b0C'], ['Rain, last 3 days', '5 to 30 mm'], ['Humidity', '70 to 90%'], ['Wind', 'under 12 km/h']]);
  assert.deepEqual(weatherTiles(block({ rain72: [0, 0.3], rh: null, wind: null })), [['Temperature', '18 to 22\u00b0C'], ['Rain, last 3 days', 'none']]);
});

test('the screen shows the numbers of the boxes on the spot page, by outing', () => {
  const rows = [[null, { part: 'night', kind: 'all', bestValue: 6.4 }], [null, { part: 'night', kind: 'frogs', bestValue: 0.7 }], [null, { part: 'night', kind: 'snakes', bestValue: 0.1 }]];
  const record = { id: 'x', species: { 'a-frog': 0.4, skink: 0.6 }, night: block(), day: null, groups: { frogs: block({ temp: [15, 17] }), geckos: null, snakes: null } };
  const list = [{ id: 'a-frog', name: 'A', group: 'frogs', chance: 0.5 }, { id: 'never', name: 'N', group: 'frogs', chance: 0.001 }, { id: 'skink', name: 'S', group: 'dusk', chance: 0.6 }];
  const { day, night } = bestsFor({ record, rows, speciesOf: () => list, taxonOf: () => 'frog' });
  assert.equal(day, null);
  assert.equal(night.ten, 6.4);
  assert.deepEqual(Object.keys(night.kinds), ['frogs'], 'a kind with no best nights is left out');
  assert.equal(night.kinds.frogs.chance, 0.7);
  assert.deepEqual(night.kinds.frogs.temp, [15, 17]);
  assert.deepEqual(night.species.map((s) => [s.id, s.chance]), [['a-frog', 0.5]], 'never below tonight, and no day animals after dark');
});

test('a failed download is asked for again on the next tap', async () => {
  let asked = 0;
  const fetcher = async () => { asked++; if (asked === 1) throw new TypeError('Failed to fetch'); return new Response(JSON.stringify({ spots: [{ id: 'x' }] })); };
  await assert.rejects(loadSpotBest('nowhere', 'x', fetcher));
  assert.deepEqual(await loadSpotBest('nowhere', 'x', fetcher), { id: 'x' });
  assert.equal(await loadSpotBest('nowhere', 'y', fetcher), null);
  assert.equal(asked, 2, 'kept once it has arrived');
});

test('downloaded states carry the best days and nights, or the screen fails with no signal', () => {
  assert.match(readFileSync(new URL('../../scripts/packs/build.mjs', import.meta.url), 'utf8'), /part\('spot-best'/);
});
