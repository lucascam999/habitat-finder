import test from 'node:test';
import assert from 'node:assert/strict';
import { firstYear, parkName, photosFor, rankFinds, yearCard, yearSummary, yearsWith } from '../../src/year.js';

const speciesById = new Map([['a', { commonName: 'Test Frog' }], ['b', { commonName: 'Test Gecko' }], ['c', { commonName: 'Rare Test Toadlet', threatened: true }]]);
const speciesByTaxon = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
const walk = (date, ids, more = {}) => ({ id: date, date, spotId: 'one', method: 'walk', found: ids.map((speciesId) => ({ speciesId, how: 'seen' })), ...more });
const base = { speciesByTaxon, speciesById, parkOf: (id) => ({ one: 'Test National Park', two: 'Other Reserve' })[id] ?? null };
const run = (logs, more = {}) => yearSummary(2026, { ...base, logs, ...more });
const ob = (on, id) => ({ observed_on: on, taxon: { id, rank: 'species', name: `T ${id}`, ancestor_ids: [] } });

test('a year counts its own walks only, and new means never found before', () => {
  const s = run([walk('2025-12-30', ['a'], { km: 9 }), walk('2026-01-02', ['a'], { km: 3.2 }), walk('2026-11-14', ['a', 'b'], { km: 4 })]);
  assert.deepEqual([s.nights, s.species, s.fresh, s.km, s.kmPart], [2, 2, 1, 7.2, false]);
  assert.deepEqual(s.best, { date: '2026-11-14', species: 2, day: false });
  assert.equal(s.park, 'Test National Park');
});

test('in a first year nothing is called new, because everything is', () => {
  const c = yearCard(run([walk('2026-11-28', ['a']), walk('2026-12-12', ['b', 'a'])]), null, '2026-12-30');
  assert.deepEqual(c.stats, [[2, 'nights out'], [2, 'species']]);
});

test('one walk, or a walk with nothing found, still makes a card', () => {
  const one = run([walk('2026-12-12', ['a'], { km: 2 })]);
  assert.deepEqual(yearCard(one, one.finds[0], '2026-12-30'), { title: 'My year in herping, 2026', find: 'Test Frog', stats: [[1, 'night out'], [1, 'species'], [2, 'km walked']], rows: [] });
  assert.deepEqual(yearCard(run([walk('2026-12-12', [])]), null, '2026-12-30').stats, [[1, 'night out']]);
});

test('two walks on one night are one night out, and an unsure call is not a find', () => {
  const s = run([walk('2026-12-12', ['a']), { ...walk('2026-12-12', ['b']), id: 'x' }, { ...walk('2026-12-13', []), found: [{ speciesId: 'c', how: 'heard', guess: true }] }]);
  assert.deepEqual([s.nights, s.species, s.best.species], [2, 2, 2]);
});

test('day walks are not called nights', () => {
  const day = { startedAt: '2026-12-12T09:00:00+11:00', endedAt: '2026-12-12T11:00:00+11:00' };
  const s = run([walk('2026-12-12', ['a', 'b'], day), walk('2026-12-13', ['a'])]);
  assert.equal(yearCard(s, null, '2026-12-30').stats[0][1], 'days out');
  assert.equal(yearCard(s, null, '2026-12-30').rows[0][0], 'Best day');
});

test('kilometres: driving never counts, and a walk with no distance is owned up to', () => {
  const s = run([walk('2026-12-12', ['a'], { km: 3 }), walk('2026-12-13', ['a']), walk('2026-12-14', [], { method: 'cruise', km: 40 })]);
  assert.equal(s.km, 3);
  assert.deepEqual(yearCard(s, null, '2026-12-30').stats.at(-1), [3, 'km tracked']);
});

test('sightings alone make a card, and count once with the walks', () => {
  const observations = [ob('2025-03-01', 2), ob('2026-03-01', 1), ob('2026-04-01', 2)];
  assert.deepEqual(yearCard(run([], { observations }), null, '2026-12-30').stats, [[2, 'species'], [1, 'new to me']]);
  assert.equal(run([walk('2026-03-01', ['a'])], { observations }).species, 2);
});

test('only the park is named, never a typed place, and not beside a threatened find', () => {
  const s = run([walk('2026-12-12', ['c']), walk('2026-12-13', ['a']), walk('2026-12-14', [], { spotId: null, place: { name: 'Secret Gully', lat: -33.5, lng: 151.5 } })]);
  const card = (id) => JSON.stringify(yearCard(s, s.finds.find((f) => f.id === id), '2026-12-30'));
  assert.match(card('a'), /Most visited","Test National Park/);
  assert.doesNotMatch(card('c'), /Test National Park/);
  assert.doesNotMatch(card('a') + card('c'), /Secret|33\.5|151\.5/);
  assert.equal(run([walk('2026-12-12', ['a']), walk('2026-12-13', ['a'], { spotId: 'two' })]).park, null, 'a tie has no most visited');
});

test('park names lose the gate and the road', () => {
  assert.equal(parkName('Ku-ring-gai Chase NP: West Head Rd gate'), 'Ku-ring-gai Chase National Park');
  assert.equal(parkName('Manly Dam (War Memorial State Park)'), 'Manly Dam');
});

test('January opens on the year just finished', () => {
  const years = yearsWith({ logs: [walk('2027-01-02', []), walk('2026-05-01', [])] });
  assert.deepEqual(years, [2027, 2026]);
  assert.equal(firstYear(years, '2027-01-20'), 2026);
  assert.equal(firstYear(years, '2027-02-01'), 2027);
  assert.equal(yearCard(run([]), null, '2026-06-01').title, 'My year in herping, 2026 so far');
});

test('favourites: a target first, then new, then found least', () => {
  const f = (id, isNew, times) => ({ id, name: id, isNew, times, first: '2026-01-01' });
  const list = [f('common', false, 9), f('new', true, 1), f('target', false, 5), f('bare', true, 1)];
  assert.deepEqual(rankFinds(list, { targets: new Set(['target']), hasPhoto: (id) => id !== 'bare' }).map((x) => x.id), ['target', 'new', 'common', 'bare']);
});

test('photos: their own first with no credit, others say who and the licence, never no-derivatives', () => {
  const own = [{ on: '2026-02-01', photo: { photoId: 5, ext: 'jpg' }, taxon: { id: 1, up: [] } }, { on: '2025-02-01', photo: { photoId: 6, ext: 'jpg' }, taxon: { id: 1, up: [] } }];
  const library = [{ photoId: 7, ext: 'jpg', view: 'side', by: 'Someone', licence: 'cc-by-nc' }, { photoId: 8, ext: 'jpg', view: 'head', by: 'X', licence: 'cc-by-nc-nd' }];
  assert.deepEqual(photosFor('a', 2026, { own, speciesByTaxon, library }), [{ photoId: 5, ext: 'jpg', credit: '' }, { photoId: 7, ext: 'jpg', credit: 'Photo: Someone, CC BY-NC 4.0' }]);
});
