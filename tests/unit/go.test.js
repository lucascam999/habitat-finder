// Go colours (night bands) and Unseen / Targets only. Scores here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goLevel, percentileIn, excludeSpecies, configureGo, nightOf, goFor, siteGo } from '../../src/scoring/go.js';
import { checkAll } from '../../src/data.js';
import { loadFiles, loadSchemas } from './helpers.js';

const sp = (speciesId, today, bestDay, season = 1, weather = 1) => ({ speciesId, today, bestDay, season, weather });
const cond = (activity, vetoes = []) => ({ activity, detection: 1, vetoes, factors: [] });
const anyOf = (xs) => 1 - xs.reduce((m, p) => m * (1 - p), 1);
const score = (groups, date = '2026-12-15') => {
  const g = Object.fromEntries(Object.entries(groups).map(([id, [c, species]]) => [id, { conditions: c, species, today: anyOf(species.map((s) => s.today)), bestDay: anyOf(species.map((s) => s.bestDay)) }]));
  const all = Object.values(g).flatMap((x) => x.species);
  return { date, groups: g, today: anyOf(all.map((s) => s.today)), bestDay: anyOf(all.map((s) => s.bestDay)) };
};
const lin = Array.from({ length: 21 }, (_, i) => i / 20); // made-up band: quality = percentile / 100

test('percentiles and bands', () => {
  assert.equal(percentileIn(lin, 0.95), 95);
  assert.equal(percentileIn(lin, -1), 0);
  assert.equal(goLevel(95).word, 'Definitely go');
  assert.equal(goLevel(96).why, 'Among the best nights of the year');
  assert.equal(goLevel(10).word, "Don't bother");
  assert.equal(goLevel(80, true).word, "Don't bother");
  assert.equal(goLevel(null).level, 'na');
  assert.match(goLevel(88).why, /9 in 10/);
});

test('a rare species goes green on its own good night even at a low chance', () => {
  const flat = { season: new Array(12).fill(1), share: 0.01 };
  configureGo({
    bands: [{ id: 'snakes', kind: 'group', basis: 'group', q: lin }, { id: 'rare-snake', kind: 'species', basis: 'species', q: lin.map((x) => x * 0.5) }],
    profiles: new Map([['rare-snake', flat], ['common-snake', flat]]),
    species: [{ id: 'rare-snake', group: 'snakes', taxon: 'snake' }, { id: 'common-snake', group: 'snakes', taxon: 'snake' }]
  });
  const s = score({ snakes: [cond(0.5), [sp('rare-snake', 0.03, 0.06, 1, 0.48), sp('common-snake', 0.3, 0.5, 1, 0.5)]] });
  const n = nightOf(s);
  assert.equal(goFor(0.03, { speciesId: 'rare-snake' }, n).word, 'Definitely go');
  assert.equal(goFor(0.3, { speciesId: 'common-snake' }, n).word, 'Fair');
  assert.ok(n.overall > 50 && n.overall < 100);
  const vetoed = nightOf(score({ snakes: [cond(1, [{ id: 'gust-veto' }]), [sp('rare-snake', 0, 0.06)]] }));
  assert.equal(siteGo({ night: vetoed }).word, "Don't bother");
  assert.equal(siteGo({ vetoed: true }).word, "Don't bother");
});

test('unseen only drops seen species and recomputes totals', () => {
  const s = score({ snakes: [cond(1), [sp('snake-a', 0.1, 0.2)]], frogs: [cond(1), [sp('frog-a', 0.5, 0.9), sp('frog-b', 0.2, 0.4)]] });
  const u = excludeSpecies(s, new Set(['frog-a']));
  assert.deepEqual(u.groups.frogs.species.map((x) => x.speciesId), ['frog-b']);
  assert.ok(Math.abs(u.groups.frogs.today - 0.2) < 1e-9);
  assert.ok(u.today < s.today);
  assert.equal(excludeSpecies(s, new Set(['snake-a'])).groups.snakes, undefined);
  assert.equal(excludeSpecies(s, new Set()), s);
});

test('night bands file passes its schema and covers every group', () => {
  const { data, issues } = checkAll(loadFiles('data'), loadSchemas());
  assert.deepEqual(issues.filter((i) => i.dataset === 'night-bands'), []);
  const ids = new Set(data['night-bands'].map((b) => b.id));
  for (const g of ['frogs', 'snakes', 'geckos', 'dusk']) assert.ok(ids.has(g), g);
  for (const b of data['night-bands']) for (let i = 1; i < 21; i++) assert.ok(b.q[i] >= b.q[i - 1], `${b.id} rises`);
});
