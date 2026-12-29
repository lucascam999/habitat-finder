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
  assert.equal(goForTen(9.5, { vetoed: true }).word, 'Good');
  assert.equal(goForTen(3, { vetoed: true }).word, 'Poor');
  assert.match(goForTen(9.5, { vetoed: true }).why, /not advised/);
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

test('one kind of animal never carries a spot to 100: the score is the average of its kinds', async () => {
  const { siteScore } = await import('../../src/scoring/site.js');
  const speciesById = new Map([['f', { id: 'f', taxon: 'frog', group: 'frogs' }], ['l', { id: 'l', taxon: 'lizard', group: 'geckos' }], ['s', { id: 's', taxon: 'snake', group: 'snakes' }]]);
  const profiles = new Map([['f', { p2: 0.5 }], ['l', { p2: 0.5 }], ['s', { p2: 0.5 }]]);
  const sp = (id, today) => ({ speciesId: id, today, bestDay: today });
  const score = (f, l, s) => ({ groups: { frogs: { id: 'frogs', species: [sp('f', f)] }, geckos: { id: 'geckos', species: [sp('l', l)] }, snakes: { id: 'snakes', species: [sp('s', s)] } } });
  const national = { night: { frog: 0.1, lizard: 0.1, snake: 0.1 }, day: {} };
  const opts = { spot: { difficulty: { level: 'easy' } }, speciesById, profiles, national, ref: 0.1 };
  const frogsOnly = siteScore(score(1, 0, 0), opts);
  assert.equal(frogsOnly.kinds.frog.ten, 10);
  // About a third, with the night lift (BALANCE_LIFT).
  assert.ok(frogsOnly.ten <= 3.9, `frogs alone ${frogsOnly.ten}`);
  const every = siteScore(score(1, 1, 1), opts);
  assert.equal(every.ten, 10);
  // The go word still reads the region's own best nights, so it does not drop with the number.
  assert.ok(frogsOnly.goTen > frogsOnly.ten);
});

test('a set of species (Targets only) is scored against its own best, and missing ones pull it down', async () => {
  const { setScore } = await import('../../src/scoring/site.js');
  const speciesById = new Map([['a', { id: 'a', group: 'snakes' }], ['b', { id: 'b', group: 'snakes' }]]);
  const profiles = new Map([['a', { p2: 0.1 }], ['b', { p2: 0.1 }]]);
  const score = { groups: { snakes: { id: 'snakes', species: [{ speciesId: 'a', today: 0.05, bestDay: 0.08 }] } } };
  const refOf = () => 0.05;
  assert.equal(setScore(score, { part: 'night', speciesById, profiles, set: { ids: ['a'], refOf } }).ten, 10);
  const both = setScore(score, { part: 'night', speciesById, profiles, set: { ids: ['a', 'b'], refOf } });
  assert.ok(both.ten > 3 && both.ten < 8, `one of two targets at its best: ${both.ten}`);
  assert.equal(setScore(score, { part: 'day', speciesById, profiles, set: { ids: ['a'], refOf } }), null);
});

test('the national reference pools every region, each counting the same', async () => {
  const { nationalOf, TAIL } = await import('../../scripts/fit-score-scale.mjs');
  const flat = (v) => TAIL.map(() => v);
  const ramp = (a, b) => TAIL.map((_, i) => a + ((b - a) * i) / (TAIL.length - 1));
  const n = nationalOf([{ kinds: { night: { frog: ramp(0.2, 0.4) } } }, { kinds: { night: { frog: flat(0.1) } } }]);
  // Half the nights pooled are at 0.1, so the pooled 98th percentile is the first region's 96th.
  assert.ok(Math.abs(n.night.frog - 0.36) < 0.005, String(n.night.frog));
});

test('How close to its best nights reads the region\'s real best weather, not every curve at its peak', async () => {
  const { idealFor } = await import('../../src/scoring/ideal.js');
  const cond = { activity: 0.5, detection: 0.8, factors: [{ input: 'tempWindow', value: 20, points: [[10, 0.1], [25, 1]] }] };
  const score = { groups: { frogs: { id: 'frogs', conditions: cond, species: [{ speciesId: 'x', bestDay: 0.5 }] }, snakes: { species: [] }, geckos: { species: [] } } };
  assert.equal(idealFor(score, 'night', () => true).fit, 0.4);
  assert.equal(idealFor(score, 'night', () => true, (k) => (k === 'frogs' ? 0.5 : null)).fit, 0.8);
});
