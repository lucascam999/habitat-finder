import test from 'node:test';
import assert from 'node:assert/strict';
import { outingOf, pastWeather, placeWords, readKept, recentNights, weatherWords } from '../../src/recently.js';
import { SCALE, pack, toCome, unpack } from '../../scripts/recently.mjs';

// Everything here is made up.
const frog = { id: 'frog', commonName: 'Made-up Frog', scientificName: 'Rana ficta', taxon: 'frog', group: 'frogs', family: 'Hylidae', activity: 'nocturnal' };
const snake = { id: 'snake', commonName: 'Made-up Snake', scientificName: 'Serpens ficta', taxon: 'snake', group: 'snakes', family: 'Elapidae', activity: 'nocturnal' };
const rare = { ...frog, id: 'rare', commonName: 'Rare Frog', threatened: true };
const skink = { id: 'skink', commonName: 'Made-up Skink', scientificName: 'Scincus fictus', taxon: 'lizard', group: 'dusk', family: 'Scincidae', activity: 'diurnal' };
const speciesById = new Map([frog, snake, rare, skink].map((s) => [s.id, s]));
const spot = (id, more = {}) => ({ id, name: `Track ${id}`, suburb: `Town ${id}`, methods: ['trail'], location: { lat: -30, lng: 150 }, accessId: id, ...more });
let n = 0;
const rec = (speciesId, observed, time, more = {}) => ({ speciesId, name: 'x', observed, time, grade: 'research', obscured: false, url: `https://www.inaturalist.org/observations/${++n}`, ...more });
const run = (feeds, more = {}) => recentNights({ today: '2026-12-30', part: 'night', spots: [spot('a'), spot('b')], feeds, speciesById, profilesAt: () => new Map(), targets: new Set(), parkOf: () => 'Made-up National Park', kept: readKept([]), ...more });
const area = (id, s, more = {}) => ({ schemaVersion: 1, scale: SCALE, since: '2026-12-29', days: ['2026-12-28', '2026-12-29'], spots: { [id]: { night: { s, w: [[20, 80, 10, 0], null] }, day: { s: [null, null], w: [null, null] } } }, ...more });

test('recently: seven nights, newest first, and only the newest two are still coming in', () => {
  const rows = run([]);
  assert.deepEqual([rows.length, rows[0].date, rows[6].date], [7, '2026-12-29', '2026-12-23']);
  assert.deepEqual(rows.map((r) => r.comingIn), [true, true, false, false, false, false, false]);
});

test('recently: before 6am is the night before, and day animals never show under Night', () => {
  assert.equal(outingOf(rec('frog', '2026-12-29', '01:30'), frog).date, '2026-12-28');
  assert.equal(outingOf(rec('skink', '2026-12-29', '21:30'), skink).part, 'day');
  assert.equal(outingOf(rec('snake', '2026-12-29', '11:21'), snake).byDay, true);
  const feeds = [{ id: 'a', radiusKm: 2, records: [rec('skink', '2026-12-29', '21:00'), rec('snake', '2026-12-29', '11:21')] }];
  assert.deepEqual(run(feeds)[0].best.map((b) => [b.id, b.byDay]), [['snake', true]]);
  assert.deepEqual(run(feeds, { part: 'day' })[0].best.map((b) => b.id), ['skink']);
});

test('recently: one record near two spots counts once, at the walk it is beside', () => {
  const r = rec('frog', '2026-12-28', '21:00');
  const [, row] = run([{ id: 'a', radiusKm: 1, records: [r] }, { id: 'b', radiusKm: 3, records: [{ ...r, nearWalk: true }] }]);
  assert.equal(row.count, 1);
  assert.equal(row.best[0].place, 'beside Track b');
});

test('recently: a threatened animal gets its park only, a hidden one no place', () => {
  const park = () => 'Made-up National Park';
  assert.equal(placeWords(rec('rare', '2026-12-28', '21:00'), rare, spot('a'), false, park), 'around Made-up National Park');
  assert.equal(placeWords(rec('rare', '2026-12-28', '21:00'), rare, spot('a'), true, () => null), 'place not shown');
  assert.equal(placeWords(rec('frog', '2026-12-28', '21:00', { obscured: true }), frog, spot('a'), true, park), 'place hidden');
});

test('recently: targets come first, and each species shows once a night', () => {
  const feeds = [{ id: 'a', radiusKm: 2, records: [rec('snake', '2026-12-28', '21:00'), rec('frog', '2026-12-28', '21:05'), rec('frog', '2026-12-28', '22:05')] }];
  const row = run(feeds, { targets: new Set(['frog']) })[1];
  assert.deepEqual(row.best.map((b) => b.id), ['frog', 'snake']);
  assert.equal(row.count, 3);
});

test('recently: a night with no kept score shows none, and an unsafe one says so', () => {
  const kept = readKept([area('a', [null, -64]), area('b', [null, 50])]);
  const rows = run([], { kept });
  assert.deepEqual([rows[0].top.score, rows[0].top.unsafe, rows[0].top.spot.id], [64, true, 'a']);
  assert.equal(rows[1].top, null);
  assert.deepEqual(rows[1].weather, [20, 80, 10, 0]);
  assert.equal(run([], { kept, scored: null })[0].top, null);
  assert.equal(readKept([null, {}, 'x']).at('a', '2026-12-29', 'night').score, null);
});

test('recently: weather needs every hour', () => {
  const time = Array.from({ length: 24 }, (_, h) => `2026-12-29T${String(h).padStart(2, '0')}:00`);
  const hourly = { time, temperature_2m: time.map((_, h) => h), relative_humidity_2m: time.map(() => 70), wind_gusts_10m: time.map((_, h) => (h === 20 ? 90 : 30)), precipitation: time.map(() => 0.5) };
  // The 8pm gust was before 8pm.
  assert.deepEqual(pastWeather({ hourly }, '2026-12-29', 'night'), [22, 70, 30, 1.5]);
  assert.equal(pastWeather({ hourly }, '2026-12-29', 'day')[0], 18);
  assert.equal(pastWeather({ hourly: { ...hourly, precipitation: hourly.precipitation.with(22, null) } }, '2026-12-29', 'night'), null);
  assert.equal(pastWeather({ hourly }, '2026-12-28', 'night'), null);
  assert.equal(weatherWords([21.4, 76, 35, 0]), '21\u00b0, 76% humid, gusts 35 km/h, dry');
});

test('recently: a score is only kept while its outing is still to come', () => {
  assert.deepEqual(toCome('2026-12-30', '15:50').map((x) => x.join(' ')), ['night 2026-12-30', 'night 2026-12-31', 'day 2026-12-31']);
  assert.ok(!toCome('2026-12-30', '19:00').some(([p, d]) => p === 'night' && d === '2026-12-30'));
  assert.ok(toCome('2026-12-30', '03:00').some(([p, d]) => p === 'day' && d === '2026-12-30'));
});

test('recently: kept files survive a round trip, and scores on another scale are dropped', () => {
  const f = area('a', [40, -64]);
  const same = unpack([f]);
  assert.deepEqual(pack(['a'], f.days, same.kept, { since: same.since }).spots, f.spots);
  const other = unpack([{ ...f, scale: 'older' }]);
  assert.equal(other.since, null);
  assert.deepEqual(other.kept.get('a|2026-12-28|night'), { s: null, w: [20, 80, 10, 0] });
});
