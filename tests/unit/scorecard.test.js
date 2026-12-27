// The background check of the app's chances against finds. Made-up spots only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_WALKS, addDays, judge, outingOf, outings, packPart, placeIn, places, scorecard, unpackPart, walkCheck, words } from '../../scripts/scorecard/core.mjs';

const groupOf = (id) => ({ hopper: 'frogs', croaker: 'frogs', slider: 'snakes', basker: 'dusk' })[id];
const DATES = Array.from({ length: 40 }, (_, i) => addDays('2026-01-01', i));
const good = (i) => i % 2 === 0;

/** Saved files: hopper likelier than croaker, and every second night better. */
function files() {
  return DATES.map((date, i) => {
    const species = [];
    const index = (id) => { if (!species.includes(id)) species.push(id); return species.indexOf(id); };
    const at = (id, today) => ({ speciesId: id, today });
    const k = good(i) ? 1 : 0.2;
    const score = { vetoes: [], groups: { frogs: { species: [at('hopper', 0.5 * k), at('croaker', 0.05 * k)] }, snakes: { species: [at('slider', 0.1 * k)] }, dusk: { species: [at('basker', 0.3)] } } };
    const rows = [{ spot: { id: 'made-up-track' }, score }];
    return { savedAt: `${date}T04:00:00Z`, species, night: packPart(rows, 'night', date, index), day: packPart(rows, 'day', addDays(date, 1), index) };
  });
}
const record = (n, observed, time, speciesId, observer, more = {}) => ({ url: `https://www.inaturalist.org/observations/${n}`, observed, time, speciesId, observer, nearWalk: true, obscured: false, ...more });
const feedOf = (records) => [{ id: 'made-up-track', records }];

test('chances survive being packed, night and day apart', () => {
  const [f] = files();
  assert.deepEqual([...unpackPart(f, 'night').get('made-up-track')], [['hopper', 0.5], ['croaker', 0.05], ['slider', 0.1]]);
  assert.deepEqual([...unpackPart(f, 'day').get('made-up-track')], [['basker', 0.3]]);
});

test('a find after midnight belongs to the night before, and daytime frogs to neither', () => {
  assert.deepEqual(outingOf({ observed: '2026-01-02', time: '01:10' }, 'frogs'), { part: 'night', date: '2026-01-01' });
  assert.equal(outingOf({ observed: '2026-01-02', time: '11:00' }, 'frogs'), null);
  assert.equal(outingOf({ observed: '2026-01-02' }, 'frogs'), null);
  assert.deepEqual(outingOf({ observed: '2026-01-02', time: '11:00' }, 'dusk'), { part: 'day', date: '2026-01-02' });
});

test('one evening by one person is one outing, even at two overlapping spots, and hidden records stay out', () => {
  const a = record(1, '2026-01-01', '20:00', 'hopper', 'p1');
  const b = record(2, '2026-01-01', '21:00', 'slider', 'p1');
  const hidden = record(3, '2026-01-01', '21:00', 'croaker', 'p2', { obscured: true });
  const outs = outings([{ id: 'x', records: [a] }, { id: 'y', records: [a, b, hidden] }], groupOf);
  assert.equal(outs.length, 1);
  assert.equal(outs[0].spot, 'y');
  assert.deepEqual(outs[0].finds.map((f) => f.id), ['hopper', 'slider']);
});

test('a find made before the chances were saved is not counted', () => {
  const [f] = files();
  const late = [{ ...f, savedAt: '2026-01-01T11:00:00Z' }]; // 10pm in Sydney
  const outs = outings(feedOf([record(1, '2026-01-01', '20:00', 'hopper', 'p1')]), groupOf);
  assert.equal(judge([f], outs, { groupOf })['night|2026-01-01'].outings.length, 1);
  assert.equal(judge(late, outs, { groupOf })['night|2026-01-01'].outings.length, 0);
});

test('finds that follow the chances work, finds against them come out backwards', () => {
  const run = (species, on) => scorecard(judge(files(), outings(feedOf(DATES.map((d, i) => [d, i]).filter(([, i]) => on(i)).map(([d, i]) => record(i, d, '20:30', species, `p${i}`))), groupOf), { groupOf }), { groupOf });
  const right = run('hopper', good);
  assert.equal(right.groups.frogs.which.verdict, 'works');
  assert.equal(right.groups.frogs.when.verdict, 'works');
  const wrong = run('croaker', (i) => !good(i));
  assert.equal(wrong.groups.frogs.which.verdict, 'backwards');
  assert.equal(wrong.groups.frogs.when.verdict, 'backwards');
  assert.equal(wrong.species.find((s) => s.id === 'croaker').verdict, 'harsh');
  assert.equal(wrong.species.find((s) => s.id === 'hopper').verdict, 'hopeful');
  assert.equal(right.groups.snakes.which.verdict, 'too few');
  assert.ok(!words(right).includes('NaN') && !words(wrong).includes('undefined'));
});

test('one keen person is one voice: no verdict on a species from them alone', () => {
  const outs = outings(feedOf(DATES.slice(0, 7).map((d, i) => record(i, d, '20:30', 'croaker', 'same'))), groupOf);
  assert.notEqual(scorecard(judge(files(), outs, { groupOf }), { groupOf }).species.find((s) => s.id === 'croaker').verdict, 'harsh');
});

test('nights with more people out count for more', () => {
  assert.equal(placeIn(2, [1, 2, 3]), 0.5);
  assert.ok(placeIn(2, [1, 2, 3], [1, 1, 8]) < 0.2);
});

test('places are judged by finds for the same number of people out', () => {
  const walks = (found) => Array.from({ length: 60 }, (_, i) => ({ spot: `s${i}`, chance: i / 60, effort: 10, found: found(i) }));
  assert.equal(places(walks((i) => (i > 40 ? 3 : 0))).verdict, 'works');
  assert.equal(places(walks((i) => (i < 20 ? 3 : 0))).verdict, 'backwards');
  assert.equal(places(walks(() => 0)).verdict, 'too few');
});

test('blank walks never mark a percentage as too high', () => {
  const blanks = Array.from({ length: 50 }, () => [{ group: 'frogs', expected: 2, found: 0 }]);
  assert.equal(walkCheck(blanks)[0].verdict, 'can\'t say');
  const lots = Array.from({ length: MIN_WALKS }, () => [{ group: 'frogs', expected: 1, found: 4 }]);
  assert.equal(walkCheck(lots)[0].verdict, 'harsh');
  assert.equal(walkCheck(lots.slice(1))[0].verdict, 'too few');
});
