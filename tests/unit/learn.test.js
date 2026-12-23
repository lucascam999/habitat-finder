import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HABITAT_LIMIT, learnFromWalks, mergeLogs, spotMix, walkRate, walkTrials } from '../../src/scoring/learn.js';
import { scoreSpot } from '../../src/scoring/model.js';
import { walkNote } from '../../src/scoring/view.js';
import { biggestShifts, speciesFromWalks } from '../../src/walk-species.js';
import { readJson } from './helpers.js';

const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
// Made-up walks: a gecko chance on ground that is 20% rock, 80% gully.
const target = (speciesId, group = 'geckos') => ({ speciesId, group, presence: 0.8, p2: 0.4, exposure: 0.9, today: 0.3 });
const walk = (n, { zone = null, found = Boolean(zone), hours = 2 } = {}) => ({
  id: `w${n}`, date: `2026-01-${String(n + 1).padStart(2, '0')}`, spotId: 'test-spot', hours, method: 'walk',
  found: found ? [{ speciesId: 'gecko-a', how: 'seen' }] : [], targets: [target('gecko-a')],
  where: { mix: { 'heath-rock': 20, 'wet-forest-gully': 80 }, finds: zone ? [{ speciesId: 'gecko-a', zone }] : [] }
});
const many = (n, o) => Array.from({ length: n }, (_, i) => walk(i, o));

test('one find nudges, many agreeing finds move further, and there is a limit', () => {
  const at = (n) => learnFromWalks(many(n, { zone: 'heath-rock' })).habitat.species['gecko-a']['heath-rock'];
  assert.ok(at(1) > 1 && at(1) < 1.1, `one find: ${at(1)}`);
  assert.ok(at(6) > at(1));
  assert.equal(at(60), HABITAT_LIMIT);
});

test('finds spread like the ground he covered teach nothing about habitat', () => {
  const logs = [walk(0, { zone: 'heath-rock' }), ...[1, 2, 3, 4].map((i) => walk(i, { zone: 'wet-forest-gully' }))];
  for (const w of Object.values(learnFromWalks(logs).habitat.species['gecko-a'])) assert.ok(Math.abs(w - 1) < 0.02, `${w}`);
});

test('blank walks count: they pull the rate down and their ground counts against a habitat', () => {
  const found = many(3, { zone: 'heath-rock' });
  const rockBlanks = [10, 11, 12].map((n) => ({ ...walk(n), where: { mix: { 'heath-rock': 100 }, finds: [] } }));
  const a = learnFromWalks(found);
  const b = learnFromWalks([...found, ...rockBlanks]);
  assert.ok(b.groups.geckos < a.groups.geckos);
  assert.ok(b.habitat.species['gecko-a']['heath-rock'] < a.habitat.species['gecko-a']['heath-rock']);
  assert.deepEqual([b.evidence['gecko-a'].looked, b.evidence['gecko-a'].found], [6, 3]);
});

test('the same logs give the same answer in any order, and a walk can be left out', () => {
  const logs = many(5, { zone: 'heath-rock' });
  assert.deepEqual(learnFromWalks(mergeLogs(logs, [])), learnFromWalks(mergeLogs([...logs].reverse(), [])));
  assert.deepEqual(learnFromWalks(logs, { skip: 'w4' }), learnFromWalks(logs.slice(0, 4)));
});

test('a group he was not out for is not a blank, and rates restart from the profile', () => {
  const log = { ...walk(0, { zone: 'heath-rock' }), targets: [target('gecko-a'), target('dragon-a', 'dusk')] };
  assert.deepEqual(walkTrials(log).map((t) => t.speciesId), ['gecko-a']);
  assert.deepEqual(walkTrials({ ...log, after: { own: { hours: 1, groups: { geckos: {}, dusk: {} } } } }).map((t) => t.hours), [1, 1]);
  assert.equal(walkTrials(log, () => 0.1)[0].p2, 0.1);
});

test('broken or missing phone data is ignored and phone edits win', () => {
  assert.deepEqual(mergeLogs([walk(0)], null).length, 1);
  assert.deepEqual(mergeLogs([walk(0)], [{ id: 'x' }, null]).length, 1);
  assert.equal(mergeLogs([walk(0)], [walk(0, { hours: 5 })])[0].hours, 5);
  assert.deepEqual(learnFromWalks([]).habitat, { groups: {}, species: {} });
});

test('scores: presence stays put, rock spots gain more than gully spots, and the shift is labelled', () => {
  const spot = { id: 'test-spot', zones: [{ name: 'Rock', habitat: 'heath-rock', targets: [{ speciesId: 'gecko-a', group: 'geckos', likelihood: 'possible' }] }] };
  const run = (calibration, mix) => scoreSpot({ spot, groupModels, profiles: new Map([['gecko-a', { id: 'gecko-a', group: 'geckos', p2: 0.4, season: Array(12).fill(1), hour: Array(24).fill(1), share: 0.01 }]]), inputs: { geckos: { temp: 24, humidity: 70, rain72: 5, wind: 5, gust: 10, moonUp: 0 } }, date: '2026-01-20', calibration, mix }).groups.geckos.species[0];
  const learnt = learnFromWalks(many(8, { zone: 'heath-rock' }));
  const [plain, rock, gully] = [run(null), run(learnt, { 'heath-rock': 100 }), run(learnt, { 'wet-forest-gully': 100 })];
  assert.equal(rock.presence, plain.presence);
  assert.ok(rock.today > gully.today && rock.today > plain.today);
  assert.equal(rock.without, plain.today);
  assert.match(walkNote(rock), /^up from \d+% from your walks$/);
  assert.equal(walkNote(plain), null);
});

test('spotMix uses the main route, else the zones in equal parts', () => {
  const spot = { zones: [{ habitat: 'heath-rock' }, { habitat: 'wetland-creek' }] };
  assert.deepEqual(spotMix(spot, { options: [{ pick: 'short' }, { pick: 'main', habitatMix: { 'heath-rock': 100 } }] }), { 'heath-rock': 100 });
  assert.deepEqual(spotMix(spot), { 'heath-rock': 50, 'wetland-creek': 50 });
  assert.equal(walkRate(null, 'geckos', 'gecko-a', {}), 1);
});

test('species page: counts, where it was found, and what differs from the profile', () => {
  const logs = many(3, { zone: 'heath-rock' });
  const learnt = learnFromWalks(logs);
  const w = speciesFromWalks('gecko-a', logs, { learnt, profileZones: ['wet-forest-gully'] });
  assert.match(w.summary, /Found on 3 of 3 walks/);
  assert.deepEqual(w.rows.find(([k]) => k === 'Habitat'), ['Habitat', 'heath and rock (3)']);
  assert.match(w.differs, /heath and rock/);
  assert.match(w.effect, /up about \d+%/);
  assert.match(speciesFromWalks('gecko-a', logs, {}).effect, /switched off/);
  assert.equal(speciesFromWalks('nobody', logs, { learnt }), null);
  assert.equal(biggestShifts(learnt, () => 'geckos')[0].id, 'gecko-a');
  // A species he never found can still rise with its group, and says so.
  const other = logs.map((l) => ({ ...l, targets: [...l.targets, { ...target('gecko-b'), presence: 0.05 }] }));
  assert.match(speciesFromWalks('gecko-b', other, { learnt: learnFromWalks(other) }).effect, /rest of its group/);
});
