import test from 'node:test';
import assert from 'node:assert/strict';
import { headline, howWent, nightAnswer, partOf, readChances } from '../../src/how-went.js';
import { readKept } from '../../src/recently.js';
import { split } from '../../scripts/recently-chances.mjs';

// Everything here is made up.
const sp = (id, more = {}) => ({ id, commonName: `Made-up ${id}`, taxon: 'frog', group: 'frogs', activity: 'nocturnal', ...more });
const species = [...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => sp(id)), sp('rare', { threatened: true }), sp('dragon', { group: 'dusk' })];
const speciesById = new Map(species.map((s) => [s.id, s]));
const spot = (id) => ({ id, name: `Track ${id}`, suburb: `Town ${id}`, methods: ['trail'], location: { lat: -30, lng: 150 } });
const spots = [spot('one'), spot('two'), spot('three')];
let n = 0;
const rec = (speciesId, more = {}) => ({ speciesId, name: 'x', observed: '2026-12-28', time: '21:00', grade: 'research', obscured: false, url: `https://www.inaturalist.org/observations/${++n}`, ...more });
const days = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29'];
const none = days.map(() => null);
const kept = (scores) => readKept([{ schemaVersion: 1, days, spots: Object.fromEntries(Object.entries(scores).map(([id, s]) => [id, { night: { s: none, b: s, w: none }, day: { s: none, b: none, w: none } }])) }]);
const flat = (x) => days.map((_, i) => (i === 5 ? x : 20));
const chances = readChances([{ schemaVersion: 1, species: ['a', 'b', 'c', 'd', 'e', 'f'], night: { savedAt: '2026-12-28T05:00:00Z', spots: { one: [0, 400, 1, 200, 2, 150, 3, 100, 4, 90, 5, 20] } } }]);
const run = (records, more = {}) => howWent({ today: '2026-12-30', date: '2026-12-28', part: 'night', spots, feeds: [{ id: 'one', radiusKm: 1, records }, { id: 'two', radiusKm: 1, records: [] }, { id: 'three', radiusKm: 1, records: [] }], speciesById, targets: new Set(), kept: kept({ one: flat(90), two: flat(85), three: flat(80) }), chances, ...more });
const beside = (id, who, more = {}) => rec(id, { nearWalk: true, observer: who, ...more });

test('how did we go: night is 7pm to 6am, and a find with no time is in neither', () => {
  assert.deepEqual(['18:59', '19:00', '05:59', '06:00', undefined].map((time) => partOf({ time })), ['day', 'night', 'night', 'day', null]);
  assert.equal(run([rec('a'), rec('a', { time: undefined }), rec('a', { time: '12:00' }), rec('b', { observed: '2026-12-29', time: '02:00' })]).count, 2);
});

test('how did we go: the night is compared with the others, and too few finds is never a verdict', () => {
  const rows = [[66, 30], [59, 11], [60, 10], [46, 19], [24, 0], [19, 2], [49, 2]].map(([score, count]) => ({ score, count }));
  const best = nightAnswer(rows[0], rows, 'night', true);
  assert.deepEqual([best.is, best.verdict, best.text], ['right', 'Right so far', 'It had our best score of the last 7 nights, and the most finds.']);
  assert.equal(headline(best, 'night'), 'A good night, and it showed');
  const upset = nightAnswer(rows[3], rows, 'night', false);
  assert.deepEqual([upset.verdict, upset.is], ['Better than we said', 'wrong']);
  const flop = { score: 70, count: 0 };
  assert.equal(nightAnswer(flop, [flop, ...rows.slice(1)], 'night', false).verdict, 'Quieter than we said');
  // The same night while finds are still being posted is not called a miss yet.
  assert.equal(nightAnswer(flop, [flop, ...rows.slice(1)], 'night', true).verdict, 'Too early to say');
  assert.equal(nightAnswer(rows[0], rows.map((r) => ({ ...r, count: 1 })), 'night', false).is, 'unknown');
  assert.equal(nightAnswer({ score: null, count: 5 }, rows, 'night', false).verdict, 'No score');
});

test('how did we go: animals are judged only beside walks, against what was said there', () => {
  const h = run([beside('b', 'p1'), beside('c', 'p2'), beside('f', 'p1'), beside('g', 'p1', { grade: 'needs_id' }), rec('d')], { chances: readChances([{ schemaVersion: 1, species: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], night: { savedAt: 'x', spots: { one: [0, 400, 1, 200, 2, 150, 3, 100, 4, 90, 5, 20], two: [6, 10] } } }]) });
  assert.deepEqual([h.animals.judged, h.animals.said, h.animals.unlisted, h.animals.is], [4, 2, 1, 'mixed']);
  assert.deepEqual(h.missed.map((m) => [m.kind, m.id, m.people]), [['unlisted', 'g', 1], ['no-show', 'a', 2]]);
  assert.deepEqual(h.longShots.map((x) => [x.id, x.chance]), [['f', 0.02]]);
});

test('how did we go: an animal the app gives no chance to then is not a miss', () => {
  assert.equal(run([beside('dragon', 'p1')]).animals.judged, 0);
  assert.deepEqual(run([beside('dragon', 'p1')]).missed, []);
});

test('how did we go: a threatened or hidden animal is counted, never named with a walk', () => {
  const h = run([rec('rare'), rec('f', { obscured: true })]);
  assert.equal(h.count, 2);
  assert.doesNotMatch(JSON.stringify([h.missed, h.longShots, h.walks]), /rare|Made-up/);
});

test('how did we go: a walk nobody posted from is untested, and one never read is not listed', () => {
  const h = run([rec('a')]);
  assert.deepEqual(h.untested.map((x) => x.spot.id), ['two', 'three']);
  assert.deepEqual([h.walks.tested, h.walks.best, h.walks.near], [1, 3, 1]);
  const unread = howWent({ today: '2026-12-30', date: '2026-12-28', part: 'night', spots, feeds: [], speciesById, targets: new Set(), kept: kept({ one: flat(90) }), chances: null });
  assert.deepEqual([unread.untested, unread.animals.saved], [[], false]);
});

test('how did we go: a low walk with finds near it is a miss of ours', () => {
  const h = run([rec('a'), rec('b')], { kept: kept({ one: flat(30), two: flat(85), three: flat(80) }) });
  assert.deepEqual(h.missed.map((m) => [m.kind, m.spot.id, m.score, m.count]), [['low', 'one', 30, 2]]);
});

test('how did we go: chances are split by date and area as saved, nothing changed', () => {
  const file = { savedAt: '2026-12-28T05:00:00Z', species: ['a', 'b', 'c'], night: { date: '2026-12-28', spots: { one: [2, 40, 0, 7], far: [1, 300] } }, day: { date: '2026-12-29', spots: { one: [1, 5] } } };
  const out = split([file], ['2026-12-28', '2026-12-29'], (id) => (id === 'far' ? 'there' : 'here'));
  assert.deepEqual([...out.keys()], ['2026-12-28/here', '2026-12-28/there', '2026-12-29/here']);
  const back = readChances([out.get('2026-12-28/here')]);
  assert.deepEqual([...back.at('one', 'night')], [['c', 0.04], ['a', 0.007]]);
  assert.equal(back.at('one', 'day'), null);
  assert.equal(back.savedAt('night'), file.savedAt);
  assert.equal(split([file], ['2026-12-01'], () => 'here').size, 0);
});
