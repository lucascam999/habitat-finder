// Go colours (night bands) and Unseen / Targets only. Scores here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goLevel, percentileIn, excludeSpecies, configureGo, nightOf, goFor, siteGo, setSpotTables, setScale, rankIn } from '../../src/scoring/go.js';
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
  assert.equal(goLevel(80, true).word, 'Good');
  assert.equal(goLevel(95, true).word, 'Good', 'never Definitely go over a safety limit');
  assert.equal(goLevel(30, true).word, 'Poor');
  assert.equal(goLevel(null).level, 'na');
  assert.match(goLevel(89).why, /8 in 10/, 'rounded down, so 9 in 10 always means Definitely go');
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
  // Over a safety limit the word follows the night, never above Good, with a warning (Lucas, 29 Dec 2026).
  assert.equal(siteGo({ vetoed: true, ten: 9.5 }).word, 'Good');
  assert.equal(siteGo({ vetoed: true, ten: 9.5 }).warn, true);
  assert.equal(siteGo({ vetoed: true, ten: 3 }).word, 'Poor');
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

test('green needs a good night and a good spot', () => {
  const flat = { season: new Array(12).fill(1), share: 0.01 };
  configureGo({
    bands: [{ id: 'snakes', kind: 'group', basis: 'group', q: lin }, { id: 'rare-snake', kind: 'species', basis: 'species', q: lin }],
    profiles: new Map([['rare-snake', flat]]),
    species: [{ id: 'rare-snake', group: 'snakes', taxon: 'snake' }]
  });
  const n = nightOf(score({ snakes: [cond(0.95), [sp('rare-snake', 0.03, 0.06, 1, 0.95)]] }));
  setSpotTables({ site: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], groups: {}, species: { 'rare-snake': [0.01, 0.02, 0.03, 0.04, 0.05, 0.06] } });
  // Great night, best spot for the rare snake: green at a 3% chance.
  assert.equal(goFor(0.03, { speciesId: 'rare-snake', spotBest: 0.06 }, n).word, 'Definitely go');
  // Same night, its weakest spot: not green.
  assert.equal(goFor(0.005, { speciesId: 'rare-snake', spotBest: 0.01 }, n).word, "Don't bother");
  // A site's word follows its score out of 100 (28 Dec 2026): a weak site is red, a top one green.
  assert.equal(siteGo({ night: n, ten: 1.2, parts: { place: 0.1 } }).word, "Don't bother");
  assert.equal(siteGo({ night: n, ten: 9.3, parts: { place: 1 } }).word, 'Definitely go');
  assert.match(siteGo({ night: n, ten: 5, parts: { place: 0.5 } }).why, /^50 out of 100/);
  assert.equal(siteGo({ night: n, ten: 9.3, vetoed: true, parts: { place: 1 } }).word, 'Good');
  assert.match(siteGo({ night: n, ten: 9.3, vetoed: true, parts: { place: 1 } }).why, /not advised/);
  // A poor night caps even the best spot.
  const poor = nightOf(score({ snakes: [cond(0.25), [sp('rare-snake', 0.01, 0.06, 1, 0.25)]] }));
  assert.equal(goFor(0.01, { speciesId: 'rare-snake', spotBest: 0.06 }, poor).word, 'Poor');
  setSpotTables({});
});

test('a 0% chance is never coloured green', () => {
  const flat = { season: new Array(12).fill(1), share: 0.01 };
  configureGo({ bands: [{ id: 'snakes', kind: 'group', basis: 'group', q: lin }], profiles: new Map([['s', flat]]), species: [{ id: 's', group: 'snakes', taxon: 'snake' }] });
  const n = nightOf(score({ snakes: [cond(0.99), [sp('s', 0.2, 0.3, 1, 0.99)]] }));
  assert.equal(goFor(0.2, { group: 'snakes' }, n).word, 'Definitely go');
  assert.equal(goFor(0, { group: 'snakes' }, n).word, "Don't bother");
});

test('rank: the best on its own is 100, ties share the middle', () => {
  assert.equal(rankIn([1, 2, 3, 4], 4), 100);
  assert.equal(rankIn([1, 2, 3, 4], 1), 25);
  assert.equal(rankIn([1, 1, 1, 1], 1), 50);
  assert.equal(rankIn([], 1), null);
});

test('same number, same colour: on a scored date the colour follows the number on screen', () => {
  const flat = { season: new Array(12).fill(1), share: 0.01 };
  configureGo({ bands: [{ id: 'snakes', kind: 'group', basis: 'group', q: lin }], profiles: new Map([['s', flat]]), species: [{ id: 's', group: 'snakes', taxon: 'snake' }] });
  const cap = { ...goLevel(75, false, 'day'), unit: 'day' };
  setScale((date) => (date !== '2026-12-15' ? null : {
    night: () => ({ pct: 95, vetoed: false }),
    chances: () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    site: () => ({ cap, tens: [1, 1.5, 2, 2.5, 3, 3.2, 3.4, 3.6, 4.2, 4.2] })
  }));
  // Two spots at 42: different nights, different best-night potential, same colour, from the score.
  const at = (activity, place) => siteGo({ date: '2026-12-15', ten: 4.2, part: 'day', outings: ['day', 'night'], night: nightOf(score({ snakes: [cond(activity), [sp('s', 0.03, 0.06, 1, activity)]] })), parts: { place } });
  assert.equal(at(0.9, 0.9).level, at(0.2, 0.1).level);
  assert.equal(at(0.9, 0.9).word, 'Fair');
  // The same chance of the same animal, on a better and a worse night at the spot.
  const chance = (activity, spotBest) => goFor(0.05, { group: 'snakes', spotBest }, nightOf(score({ snakes: [cond(activity), [sp('s', 0.05, 0.06, 1, activity)]] }))).level;
  assert.equal(chance(0.9, 0.9), chance(0.3, 0.1));
  // Over a safety limit the night still counts, with the warning.
  const storm = nightOf(score({ snakes: [cond(1, [{ id: 'storm-veto' }]), [sp('s', 0.05, 0.06)]] }));
  const g = goFor(0.05, { group: 'snakes', spotBest: 0.06 }, storm);
  assert.match(g.why, /not advised/);
  assert.ok(g.level < 4);
  setScale(null);
});
