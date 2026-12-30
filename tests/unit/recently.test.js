import test from 'node:test';
import assert from 'node:assert/strict';
import { BEST, dateOf, pastWeather, placeWords, readKept, recentNights, timeWords, weatherWords } from '../../src/recently.js';
import { SCALE, numbers, pack, toCome, toWorkOut, unpack, withoutFindsFrom } from '../../scripts/recently.mjs';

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
const area = (id, s, more = {}) => ({ schemaVersion: 1, scale: SCALE, since: '2026-12-29', days: ['2026-12-28', '2026-12-29'], spots: { [id]: { night: { s, b: [null, null], w: [[20, 80, 10, 0], null], ks: [null, null], kb: [null, null] }, day: { s: [null, null], b: [null, null], w: [null, null], ks: [null, null], kb: [null, null] } } }, ...more });

test('recently: seven nights, newest first, and only the newest two are still coming in', () => {
  const rows = run([]);
  assert.deepEqual([rows.length, rows[0].date, rows[6].date], [7, '2026-12-29', '2026-12-23']);
  assert.deepEqual(rows.map((r) => r.comingIn), [true, true, false, false, false, false, false]);
});

test('recently: day and night finds are both there whichever is picked, and before 6am is the night before', () => {
  assert.equal(dateOf(rec('frog', '2026-12-29', '01:30')), '2026-12-28');
  assert.equal(dateOf(rec('frog', '2026-12-29', undefined)), '2026-12-29');
  const feeds = [{ id: 'a', radiusKm: 2, records: [rec('skink', '2026-12-29', '11:00'), rec('snake', '2026-12-29', '21:21')] }];
  for (const part of ['day', 'night']) assert.deepEqual(run(feeds, { part })[0].best.map((b) => [b.id, b.when]).sort(), [['skink', '11:00am'], ['snake', '9:21pm']]);
});

test('recently: times are as posted, never guessed, and a hidden find only says day or night', () => {
  const at = (time, more) => timeWords(rec('frog', '2026-12-28', time, more), spot('a'));
  assert.deepEqual([at('00:05'), at('12:30'), at('21:40'), at(undefined)], ['12:05am', '12:30pm', '9:40pm', 'no time given']);
  assert.deepEqual([at('11:00', { obscured: true }), at('22:00', { obscured: true }), at(undefined, { obscured: true })], ['by day', 'at night', 'no time given']);
});

test('recently: a date with day and night finds always shows one of each', () => {
  const many = Array.from({ length: BEST }, (_, i) => ({ ...snake, id: `s${i}`, commonName: `Snake ${i}` }));
  const all = new Map([...speciesById, ...many.map((s) => [s.id, s])]);
  const records = [...many.map((s) => rec(s.id, '2026-12-29', '21:00')), rec('skink', '2026-12-29', '11:00')];
  const row = run([{ id: 'a', radiusKm: 2, records }], { speciesById: all, targets: new Set(many.map((s) => s.id)) })[0];
  assert.equal(row.best.length, BEST);
  assert.ok(row.best.some((b) => b.id === 'skink'));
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
  // Never a distance for either: from a few starting points it would pin one down.
  assert.equal(placeWords(rec('rare', '2026-12-28', '21:00'), rare, spot('a'), true, park, 6.2), 'around Made-up National Park');
  assert.equal(placeWords(rec('frog', '2026-12-28', '21:00', { obscured: true }), frog, spot('a'), true, park, 6.2), 'place hidden');
  assert.equal(placeWords(rec('frog', '2026-12-28', '21:00'), frog, spot('a'), false, park, 6.2), 'near Town a, 6\u00a0km\u00a0away');
  assert.equal(placeWords(rec('frog', '2026-12-28', '21:00'), frog, spot('a'), true, park, 0.3), 'beside Track a, under 1\u00a0km\u00a0away');
});

test('recently: the rarest for the region are picked out, everyday ones wait for See all', () => {
  const profiles = new Map([['snake', { share: 0.02, p2: 0.2 }], ['rare', { share: 0.001, p2: 0.05 }], ['skink', { share: 0.2, p2: 0.4 }]]);
  const more = { profilesAt: () => profiles };
  const records = [rec('skink', '2026-12-28', '11:00'), rec('skink', '2026-12-28', '10:00'), rec('snake', '2026-12-28', '21:00'), rec('rare', '2026-12-28', '21:05'), rec(null, '2026-12-28', '12:00', { name: 'Made-up genus' })];
  const row = run([{ id: 'a', radiusKm: 2, records }], more)[1];
  assert.deepEqual(row.best.map((b) => b.id), ['rare', 'snake']);
  assert.deepEqual(row.everything().map((g) => [g.name, g.finds.length]), [['Rare Frog', 1], ['Made-up Snake', 1], ['Made-up Skink', 2], ['Made-up genus', 1]]);
  assert.deepEqual(row.everything()[2].finds.map((f) => f.when), ['10:00am', '11:00am']);
  // Only everyday ones: one of them, not a row.
  assert.deepEqual(run([{ id: 'a', radiusKm: 2, records: records.slice(0, 2) }], more)[1].best.map((b) => b.id), ['skink']);
});

test('recently: an animal people brought here is never picked out over a native one', () => {
  const house = { ...skink, id: 'house', commonName: 'House Gecko', scientificName: 'Hemidactylus fictus', family: 'Gekkonidae' };
  const more = { speciesById: new Map([...speciesById, ['house', house]]), profilesAt: () => new Map([['house', { share: 0.0001, p2: 0.05 }], ['skink', { share: 0.2, p2: 0.4 }]]) };
  const row = run([{ id: 'a', radiusKm: 2, records: [rec('house', '2026-12-28', '20:00'), rec('skink', '2026-12-28', '11:00')] }], more)[1];
  assert.deepEqual([row.best.map((b) => b.id), row.everything().map((g) => g.id)], [['skink'], ['skink', 'house']]);
});

test('recently: in See all a hidden find comes last and a threatened one keeps to its park', () => {
  const records = [rec('snake', '2026-12-28', '20:00', { obscured: true }), rec('snake', '2026-12-29', '01:00'), rec('snake', '2026-12-28', '21:00'), rec('rare', '2026-12-28', '21:05')];
  const all = run([{ id: 'a', radiusKm: 2, records }], { kmTo: () => 5 })[1].everything();
  assert.deepEqual(all.find((g) => g.id === 'snake').finds.map((f) => f.when), ['9:00pm', '1:00am', 'at night']);
  assert.equal(all.find((g) => g.id === 'snake').finds[2].place, 'place hidden');
  assert.equal(all.find((g) => g.id === 'rare').finds[0].place, 'around Made-up National Park');
});

test('recently: a target counts for more, and each species shows once a night', () => {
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
  assert.deepEqual(other.kept.get('a|2026-12-28|night'), { s: null, b: null, w: [20, 80, 10, 0], ks: null, kb: null });
});

test('recently: a score from before stands ahead of one worked out later, and each kind has its own', () => {
  const two = (id, night) => area(id, [null, null], { spots: { [id]: { night: { s: [null, null], w: [null, null], ...night }, day: { s: [null, null], w: [null, null] } } } });
  const kept = readKept([two('a', { s: [null, 40], ks: [null, [30, null, 20]] }), two('b', { b: [55, 90], kb: [[60, 10, null], [80, 81, 82]] })]);
  const rows = (kind) => run([], { kept, kind }).slice(0, 2).map((r) => r.top && [r.top.score, r.top.later]);
  assert.deepEqual(rows('all'), [[40, false], [55, true]]);
  assert.deepEqual(rows('frogs'), [[30, false], [60, true]]);
  assert.deepEqual(rows('lizards'), [[81, true], [10, true]]);
  assert.deepEqual(rows('snakes'), [[20, false], null]);
});

test('recently: scores are kept as [frogs, lizards, snakes], below 0 when unsafe', () => {
  assert.deepEqual(numbers({ ten: 6.2, vetoed: true, kinds: { frog: { ten: 5 }, lizard: { ten: null } } }), { all: -62, kinds: [-50, null, null] });
});

test('recently: only nights nobody kept a score for are worked out', () => {
  const past = ['2026-12-29', '2026-12-28'];
  const { kept } = unpack([area('a', [null, 40])]);
  const out = spot('a', { zones: [{ targets: [{ speciesId: 'frog', group: 'frogs' }] }] });
  const list = (known, since = '2026-12-29') => toWorkOut([out], past, kept, since, new Set(known)).filter((o) => o.part === 'night').map((o) => o.date);
  assert.deepEqual(list(['a']), past); // the 29th only for its kinds, the 28th is from before
  kept.set('a|2026-12-29|night', { s: null });
  assert.deepEqual(list(['a']), ['2026-12-28']); // closed that day: stays without
  assert.deepEqual(list([]), past); // new here
  kept.set('a|2026-12-28|night', { b: 50, kb: [1, 2, 3] });
  assert.deepEqual(list(['a']), []);
});

test('recently: finds from a night on are taken out of what its score is worked out from', () => {
  const near = { nearWalk: true, observer: 'x' };
  const records = [rec('frog', '2026-12-29', '21:00', near), rec('frog', '2026-12-29', '21:10', near), rec('snake', '2026-12-28', '21:00'), rec('frog', '2026-12-20', '21:00', near)];
  const daily = [{ id: 'a', records }];
  const data = { sightings: daily, 'walk-logs': [{ date: '2026-12-28' }, { date: '2026-12-01' }], 'local-records': [{ id: 'a', asOf: '2026-12-30', herpTotal: 10, species: [{ id: 'frog', allTime: 5, last90: 4, visits: 3 }, { id: 'snake', allTime: 1, last90: 1 }] }] };
  const then = withoutFindsFrom(data, '2026-12-28', daily);
  assert.deepEqual(then['local-records'][0], { id: 'a', asOf: '2026-12-30', herpTotal: 7, species: [{ id: 'frog', allTime: 3, last90: 2, visits: 2 }] });
  assert.deepEqual(then.sightings[0].records.map((r) => r.observed), ['2026-12-20']);
  assert.equal(then['walk-logs'].length, 1);
  // Counts read before a find was posted never had it.
  const early = withoutFindsFrom({ ...data, 'local-records': [{ ...data['local-records'][0], asOf: '2026-12-27' }] }, '2026-12-28', daily);
  assert.equal(early['local-records'][0].herpTotal, 10);
});
