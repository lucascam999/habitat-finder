// Go colours and Unseen only. Scores here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goRefs, goLevel, excludeSpecies } from '../../src/scoring/go.js';

const sp = (speciesId, today, bestDay) => ({ speciesId, today, bestDay });
const score = (snakes, frogs) => {
  const g = (species) => ({ species, today: 1 - species.reduce((m, s) => m * (1 - s.today), 1), bestDay: 1 - species.reduce((m, s) => m * (1 - s.bestDay), 1) });
  const groups = { snakes: g(snakes), frogs: g(frogs) };
  const all = [...snakes, ...frogs];
  return { groups, today: 1 - all.reduce((m, s) => m * (1 - s.today), 1), bestDay: 1 - all.reduce((m, s) => m * (1 - s.bestDay), 1), expected: 0 };
};

test('a 10% snake night can be green while 40% frogs is not', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ score: score([sp('snake-a', 0.05, 0.08 + i * 0.005)], [sp('frog-a', 0.4, 0.8 + i * 0.015)]) }));
  const refs = goRefs(rows);
  assert.ok(refs.groups.snakes < 0.15, `snake ref ${refs.groups.snakes}`);
  assert.ok(refs.groups.frogs > 0.8, `frog ref ${refs.groups.frogs}`);
  assert.equal(goLevel(0.1, refs.groups.snakes).word, 'Definitely go');
  assert.ok(goLevel(0.4, refs.groups.frogs).level <= 2);
  assert.equal(goLevel(0.001, refs.groups.snakes).word, "Don't bother");
  assert.equal(goLevel(5, 0.1).fill, 1);
});

test('unseen only drops seen species and recomputes totals', () => {
  const s = score([sp('snake-a', 0.1, 0.2)], [sp('frog-a', 0.5, 0.9), sp('frog-b', 0.2, 0.4)]);
  const u = excludeSpecies(s, new Set(['frog-a']));
  assert.deepEqual(u.groups.frogs.species.map((x) => x.speciesId), ['frog-b']);
  assert.ok(Math.abs(u.groups.frogs.today - 0.2) < 1e-9);
  assert.ok(u.today < s.today);
  assert.ok(u.today <= u.bestDay);
  const none = excludeSpecies(s, new Set(['snake-a']));
  assert.equal(none.groups.snakes, undefined);
  assert.equal(excludeSpecies(s, new Set()), s);
});

test('site colour follows tonight against a perfect night at a top spot', async () => {
  const { setGoRefs, siteGo } = await import('../../src/scoring/go.js');
  const sites = Array.from({ length: 10 }, (_, i) => ({ parts: { place: 0.4 + i * 0.04, tonight: 0.2 } }));
  setGoRefs(goRefs([], sites));
  assert.equal(siteGo({ parts: { tonight: 0.7, place: 0.8 } }).word, 'Definitely go');
  assert.equal(siteGo({ parts: { tonight: 0.05, place: 0.8 } }).word, "Don't bother");
  assert.equal(siteGo({ vetoed: true, parts: { tonight: 0.9, place: 0.9 } }).word, "Don't bother");
});
