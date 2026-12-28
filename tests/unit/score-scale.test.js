// Scores out of 100 against the best real nights in each region.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { DATASETS } from '../../src/data.js';
import { readRecords, regionsToFit } from '../../scripts/fit-score-scale.mjs';
import { goForTen, hundred, makeScale, tenOf } from '../../src/scoring/scale.js';

test('a score reaches 100 at the reference and never passes it', () => {
  assert.equal(tenOf(0.5, 0.5), 10);
  assert.equal(tenOf(0.9, 0.5), 10);
  assert.equal(tenOf(0.25, 0.5), 5);
  assert.equal(tenOf(0, 0.5), 0);
  assert.equal(tenOf(0.3, 0), 0);
  assert.equal(hundred(9.3), 93);
});

test('the refit reads the same list from every data file as the app', () => {
  for (const name of DATASETS) assert.ok(Array.isArray(readRecords(name)), name);
  assert.ok(readRecords('atlas-records').every((r) => r.species), 'spots, not sources');
  assert.ok(readRecords('night-bands').every((r) => typeof r === 'object'), 'bands, not percentiles');
});

test('the go word always follows the score', () => {
  const words = [[95, 'Definitely go'], [80, 'Definitely go'], [79, 'Good'], [60, 'Good'], [45, 'Fair'], [25, 'Poor'], [10, "Don't bother"]];
  for (const [n, word] of words) assert.equal(goForTen(n / 10).word, word, `${n}`);
  assert.equal(goForTen(9.5, { vetoed: true }).word, "Don't bother");
});

test('regions without their own scale, and species never fitted there, fall back', () => {
  const scale = makeScale([
    { id: 'made-up-a', night: 0.4, day: 0.6, groups: { frogs: 0.8, snakes: 0.2 }, species: { 'made-up-frog': 0.3 } },
    { id: 'made-up-b', night: 0.5, day: 0.5, groups: { frogs: 0.7 }, species: { 'made-up-snake': 0.05 } }
  ], 'made-up-a');
  assert.equal(scale.site('nowhere'), 0.4);
  assert.equal(scale.site('made-up-b', 'day'), 0.5);
  assert.equal(scale.chance('made-up-a', { speciesId: 'made-up-snake', group: 'snakes' }), 0.05);
  assert.equal(scale.chance('made-up-b', { speciesId: 'made-up-other', group: 'frogs' }), 0.7);
});

test('a region with too few spots takes the scale of the nearest fitted one, not of one far away', () => {
  const regions = [
    { id: 'made-up-cool', centre: { lat: -33, lng: 151 } }, { id: 'made-up-wet', centre: { lat: -17, lng: 145 } },
    { id: 'made-up-few', centre: { lat: -16, lng: 145 } }, { id: 'made-up-desert', centre: { lat: -25, lng: 125 } }
  ];
  const scale = makeScale([{ id: 'made-up-cool', night: 0.4, day: 0.6 }, { id: 'made-up-wet', night: 0.7, day: 0.8 }], 'made-up-cool', regions);
  assert.equal(scale.site('made-up-few'), 0.7);
  assert.equal(scale.site('made-up-desert'), 0.4, 'nothing fitted near it: the reference region');
});

test('every fitted region has a night and day scale from real nights', () => {
  const file = readJson('data/score-scale.json');
  assert.ok(file.regions.some((r) => r.id === file.reference), 'the reference region is fitted');
  for (const r of file.regions) {
    assert.ok(r.night > 0 && r.day > 0, r.id);
    assert.ok(r.nights >= 300, `${r.id}: ${r.nights} nights`);
  }
});

test("a spot's best is its own best nights, and its page file says when they fall", async () => {
  const { readdirSync } = await import('node:fs');
  const file = readJson('data/score-scale.json');
  for (const r of file.regions.filter((x) => x.best)) {
    for (const [id, b] of Object.entries(r.best)) {
      assert.ok(b.night >= 0 && b.night <= 1 && b.day >= 0 && b.day <= 1, id);
      for (const v of Object.values(b.groups)) assert.ok(v >= 0 && v <= 1, id);
    }
  }
  const { buildSchema } = await import('../../src/data.js');
  const { validate } = await import('../../src/validate.js');
  const schema = buildSchema(readJson('schemas/spot-best.schema.json'), readJson('schemas/common.json'));
  for (const f of readdirSync('data/spot-best')) {
    const d = readJson(`data/spot-best/${f}`);
    assert.deepEqual(validate(d, schema), [], f);
    assert.equal(`${d.region}.json`, f);
    for (const s of d.spots) for (const t of [s.night, s.day, ...Object.values(s.groups ?? {})]) {
      if (!t) continue;
      assert.equal(t.months.length, 12, s.id);
      assert.equal(t.months.reduce((a, b) => a + b, 0), t.nights, s.id);
      for (const k of ['temp', 'rain72', 'rh', 'wind']) assert.ok(!t[k] || t[k][0] <= t[k][1], `${s.id} ${k}`);
    }
  }
});

test('the best potential score is never below the score now', async () => {
  const { bestTen } = await import('../../src/scoring/site.js');
  assert.equal(bestTen({ ten: 9.3, best: 0.39, ref: 0.4243, parts: { place: 1, trip: 1 } }), 9.3);
  assert.equal(bestTen({ ten: 5, best: 0.39, ref: 0.4243, parts: { place: 1, trip: 1 } }), 9.1);
});

test('a region far from every other one gets its own scale, however few its spots', () => {
  const at = (id, lat, lng) => ({ id, centre: { lat, lng }, radiusKm: 40 });
  const regions = [at('big', -34, 150), at('small-near', -34, 151), at('small-far', -32, 116), at('empty-far', -20, 119)];
  const spots = { big: 9, 'small-near': 2, 'small-far': 2 };
  const ids = (fitted) => regionsToFit(regions, (id) => spots[id] ?? 0, fitted).map((r) => r.id);
  assert.deepEqual(ids(), ['big', 'small-far']);
  assert.deepEqual(ids(new Map([['small-near', {}]])), ['big', 'small-near', 'small-far'], 'one fitted before is kept up to date');
});
