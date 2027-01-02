import test from 'node:test';
import assert from 'node:assert/strict';
import { byCountry, countryWords, firstYear, foundWords, frontFinds, parkName, photoFor, yearSummary, yearTiles, yearsWith } from '../../src/year.js';

const speciesById = new Map([['a', { commonName: 'Test Frog', taxon: 'frog' }], ['b', { commonName: 'Test Gecko', taxon: 'lizard' }], ['c', { commonName: 'Rare Test Toadlet', taxon: 'frog', threatened: true }]]);
const speciesByTaxon = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
const walk = (date, ids, more = {}) => ({ id: date, date, spotId: 'one', method: 'walk', found: ids.map((speciesId) => ({ speciesId, how: 'seen' })), ...more });
const base = { speciesByTaxon, speciesById, parkOf: (id) => ({ one: 'Test National Park', two: 'Other Reserve' })[id] ?? null };
const run = (logs, more = {}) => yearSummary(2026, { ...base, logs, ...more });
const ob = (on, id) => ({ observed_on: on, taxon: { id, rank: 'species', name: `T ${id}`, ancestor_ids: [] } });
const tiles = (s) => yearTiles(s).map(([, n, words]) => `${n} ${words}`);

test('a year counts its own walks only, and new means never found before', () => {
  const s = run([walk('2025-12-30', ['a'], { km: 9 }), walk('2026-01-02', ['a'], { km: 3.2 }), walk('2026-11-14', ['a', 'b'], { km: 4 })]);
  assert.deepEqual(tiles(s), ['2 species', '1 new to you', '2 nights out', '7.2 km walked']);
  assert.deepEqual(s.fresh.map((x) => x.id), ['b']);
  assert.deepEqual([s.best.date, s.best.ids.size, s.best.day], ['2026-11-14', 2, false]);
  assert.deepEqual([s.park.name, s.park.walks.length], ['Test National Park', 2]);
});

test('every tile is as long as the list behind it, and the months add up', () => {
  const s = run([walk('2026-01-02', ['a']), walk('2026-01-09', ['a', 'b'], { km: 2 }), walk('2026-03-01', ['b'], { km: 3 })]);
  assert.equal(s.species.length, 2);
  assert.deepEqual(s.species.map((x) => [x.id, x.dates.length]), [['a', 2], ['b', 2]]);
  assert.deepEqual(s.months.map((m) => m.species), [2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(s.months.reduce((n, m) => n + m.nights, 0), s.nights);
  assert.equal(s.months.reduce((n, m) => n + m.km, 0), s.km);
});

test('in a first year nothing is called new, because everything is', () => {
  const s = run([walk('2026-11-28', ['a']), walk('2026-12-12', ['b', 'a'])]);
  assert.deepEqual(tiles(s), ['2 species', '2 nights out']);
  assert.ok(s.species.every((x) => !x.isNew));
});

test('one walk, or a walk with nothing found, still makes a page', () => {
  const one = run([walk('2026-12-12', ['a'], { km: 2 })]);
  assert.deepEqual(tiles(one), ['1 species', '1 night out', '2 km walked']);
  assert.deepEqual([one.best, one.park], [null, null]);
  assert.deepEqual(tiles(run([walk('2026-12-12', [])])), ['1 night out']);
});

test('two walks on one night are one night out, and an unsure call is not a find', () => {
  const s = run([walk('2026-12-12', ['a']), { ...walk('2026-12-12', ['b']), id: 'x' }, { ...walk('2026-12-13', []), found: [{ speciesId: 'c', how: 'heard', guess: true }] }]);
  assert.deepEqual([s.nights, s.species.length, s.best.ids.size, s.walks.length], [2, 2, 2, 3]);
});

test('day walks are not called nights', () => {
  const day = { startedAt: '2026-12-12T09:00:00+11:00', endedAt: '2026-12-12T11:00:00+11:00' };
  const s = run([walk('2026-12-12', ['a', 'b'], day), walk('2026-12-13', ['a'])]);
  assert.ok(tiles(s).includes('2 days out'));
  assert.equal(s.best.day, true);
});

test('kilometres: driving never counts, and a walk with no distance is owned up to', () => {
  const s = run([walk('2026-12-12', ['a'], { km: 3 }), walk('2026-12-13', ['a']), walk('2026-12-14', [], { method: 'cruise', km: 40 })]);
  assert.deepEqual([s.km, s.noKm], [3, 1]);
  assert.equal(tiles(s).at(-1), '3 km tracked');
});

test('sightings alone make a page, and one day is counted once with its walk', () => {
  const observations = [ob('2025-03-01', 2), ob('2026-03-01', 1), ob('2026-04-01', 2)];
  assert.deepEqual(tiles(run([], { observations })), ['2 species', '1 new to you']);
  const s = run([walk('2026-03-01', ['a'])], { observations });
  assert.deepEqual(s.species.find((x) => x.id === 'a').dates, ['2026-03-01']);
});

test('a photo from after midnight belongs to the walk it was taken on', () => {
  const late = { startedAt: '2026-03-31T22:00:00+11:00', endedAt: '2026-04-01T00:40:00+11:00' };
  const s = run([walk('2026-03-31', ['a'], late)], { observations: [ob('2026-04-01', 1)] });
  assert.deepEqual(s.species[0].dates, ['2026-03-31']);
  assert.equal(s.months[3].species, 0);
});

test('most visited needs two visits and no tie, and a typed place is not a park', () => {
  assert.equal(run([walk('2026-12-12', ['a']), walk('2026-12-13', ['a'], { spotId: 'two' })]).park, null);
  assert.equal(run([walk('2026-12-12', [], { spotId: null, place: { name: 'Gully' } }), walk('2026-12-13', [], { spotId: null, place: { name: 'Gully' } })]).park, null);
});

test('front photos: your own first, then targets, then new, then found least', () => {
  const x = (id, isNew, n) => ({ id, name: id, isNew, dates: Array.from({ length: n }, (_, i) => `2026-01-0${i + 1}`) });
  const all = [x('often', false, 5), x('once', false, 1), x('new', true, 3), x('target', false, 4), x('mine', false, 6), x('bare', true, 1)];
  assert.deepEqual(frontFinds(all, { targets: new Set(['target']), ownPhoto: (id) => id === 'mine', photo: (id) => id !== 'bare' }).map((s) => s.id), ['mine', 'target', 'new', 'once', 'often']);
});

test('a photo is your own from that year, or one that may be cropped', () => {
  const library = [{ photoId: 1, ext: 'jpg', by: 'A', licence: 'cc-by-nd', view: 'head' }, { photoId: 2, ext: 'jpg', by: 'B', licence: 'cc-by', view: 'belly' }, { photoId: 3, ext: 'jpg', by: 'C', licence: 'cc-by', view: 'side' }];
  const own = [{ on: '2025-05-01', photo: { photoId: 8, ext: 'jpg' }, taxon: { id: 1, up: [] } }, { on: '2026-05-01', photo: { photoId: 9, ext: 'jpg', closed: true }, taxon: { id: 77, up: [1] } }];
  assert.deepEqual(photoFor('a', 2026, { own, speciesByTaxon, library }), { photoId: 9, ext: 'jpg', closed: true, mine: true });
  assert.equal(photoFor('b', 2026, { own, speciesByTaxon, library }).photoId, 3);
  assert.equal(photoFor('b', 2026, { own, speciesByTaxon, library: library.slice(0, 1) }), null);
});

test('animals from overseas are told apart, with their country, kind and own photo', () => {
  const abroad = (on, id, country, up = []) => ({ observed_on: on, country, taxon: { id, rank: 'species', name: `T ${id}`, ancestor_ids: up } });
  const s = run([walk('2026-03-01', ['a'])], { observations: [abroad('2026-10-01', 1, 'Thailand'), abroad('2026-10-01', 2, 'Thailand'), abroad('2026-10-02', 50, 'Thailand', [20979]), abroad('2026-05-01', 51, 'Cambodia', [26172, 85553]), ob('2026-06-01', 3)] });
  assert.deepEqual(s.abroad.map((x) => x.id).sort(), ['b', 'inat-50', 'inat-51']); // 'a' was in Australia too, and the place of 'c' is not known
  assert.deepEqual(byCountry(s.species).map((p) => [p.name, p.species.length]), [['Australia', 2], ['Thailand', 2], ['Cambodia', 1]]);
  assert.equal(countryWords(s.abroad), 'Thailand and Cambodia');
  assert.deepEqual(['inat-50', 'inat-51'].map((id) => s.species.find((x) => x.id === id).taxon), ['frog', 'snake']);
  assert.equal(byCountry(run([walk('2026-03-01', ['a'])]).species), null);
  const own = [{ on: '2026-10-02', photo: { photoId: 5, ext: 'jpg' }, taxon: { id: 50, up: [] } }];
  assert.equal(photoFor('inat-50', 2026, { own, speciesByTaxon }).photoId, 5);
});

test('words and years', () => {
  assert.match(foundWords(['2026-11-14']), /^Once, .*14 Nov/);
  assert.match(foundWords(['2026-11-14', '2026-11-20']), /^Twice, first .*14 Nov/);
  assert.deepEqual(yearsWith({ ...base, logs: [walk('2025-03-01', []), walk('2026-03-01', [])] }), [2026, 2025]);
  assert.equal(firstYear([2027, 2026], '2027-01-04'), 2026);
  assert.equal(firstYear([2027, 2026], '2027-02-04'), 2027);
  assert.equal(typeof parkName('Test National Park'), 'string');
});
