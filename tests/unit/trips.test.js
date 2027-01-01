import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, datesLabel, daysBetween, openWalks, PICKS, readTrips, splitFinds, timeOfYear, timesFrom, tripsToShow, TRUST, trustAt } from '../../src/trips-core.js';
import { darkestStart, moonOn, pickOutings, planTrip, plannedRegions, rankTrips, weatherPoint } from '../../scripts/trips/build.mjs';
import { dropMonths, fillPast, missingMonths, unpackNight } from '../../scripts/trips/past-nights.mjs';
import { readJson } from './helpers.js';

test('times run from this week to about two months ahead, with no gap or overlap, from any day', () => {
  for (let i = 0; i < 366; i++) {
    const today = addDays('2027-01-01', i);
    const times = timesFrom(today);
    assert.equal(times[0].from, today);
    assert.equal(new Set(times.map((t) => t.id)).size, times.length);
    times.forEach((t, k) => {
      assert.ok(daysBetween(t.from, t.to) >= 4, `${today}: ${t.label} is too short`);
      if (k) assert.equal(t.from, addDays(times[k - 1].to, 1), `${today}: ${t.label}`);
    });
    assert.ok(daysBetween(today, times.at(-1).to) >= 60 && daysBetween(today, times.at(-1).to) <= 70);
  }
});

test('a forecast counts for less each day and for nothing past day 10', () => {
  for (let d = 1; d < TRUST.length; d++) assert.ok(TRUST[d] <= TRUST[d - 1]);
  assert.equal(trustAt(11), 0);
});

test('dates read plainly', () => {
  assert.equal(datesLabel('2026-12-29', '2026-12-31'), 'Tue 29 to Thu 31 Dec');
  assert.equal(datesLabel('2026-12-31', '2027-01-02'), 'Thu 31 Dec to Sat 2 Jan');
  assert.equal(datesLabel('2027-02-04', '2027-02-06', { weekday: false }), '4 to 6 Feb');
  assert.equal(timeOfYear([0.3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], '2027-02-10').word, 'Best time of year');
});

test('old, broken or missing plans are never shown', () => {
  const file = { schemaVersion: 1, date: '2027-01-01', times: [] };
  assert.equal(readTrips(file, '2027-01-03'), file);
  assert.equal(readTrips(file, '2027-01-09'), null);
  assert.equal(readTrips({}, '2027-01-01'), null);
  assert.equal(readTrips(null, '2027-01-01'), null);
});

const trip = (region, value, nights = ['2027-01-05', '2027-01-06', '2027-01-07']) => ({ region, value, nights });
test('each region is named once, at a time that suits it, and neighbours are spread out', () => {
  const times = ['a', 'b'].map((id) => ({ id, trips: [trip('big', id === 'a' ? 40 : 38), trip('next-door', id === 'a' ? 39 : 37), trip('late', id === 'a' ? 5 : 20), trip('early', id === 'a' ? 20 : 5), trip('fifth', 4), trip('sixth', 3)] }));
  rankTrips(times);
  const shown = tripsToShow({ times }, { keep: () => true, today: '2027-01-01', kmApart: (x, y) => ([x, y].every((r) => ['big', 'next-door'].includes(r)) ? 20 : 500) });
  const picks = shown.map((t) => t.trips.slice(0, t.picks).map((x) => x.region));
  assert.deepEqual(picks.flat().sort(), ['big', 'early', 'fifth', 'late', 'next-door', 'sixth']);
  assert.ok(picks.every((p) => p.length <= PICKS));
  assert.ok(picks[0].includes('big') && picks[0].includes('early') && !picks[0].includes('next-door'));
  assert.ok(picks[1].includes('late') && picks[1].includes('next-door'));
  for (const t of shown) assert.equal(t.trips.length, 6);
  // A trip whose first night has gone is dropped.
  assert.equal(tripsToShow({ times }, { keep: () => true, today: '2027-01-06' }).length, 0);
});

test('a closed walk gives way to the next best', () => {
  const t = { walks: ['a', 'b', 'c'], spare: ['d', 'e'], days: ['f'] };
  assert.deepEqual(openWalks(t, (id) => !['b', 'd', 'f'].includes(id)), { walks: ['a', 'c', 'e'], days: [] });
});

test('outings are picked for different animals, one a night', () => {
  const o = (id, night, chances) => ({ id, night, chances });
  const { picks, chances } = pickOutings([o('x', 1, { frog: 0.9 }), o('x', 2, { frog: 0.9 }), o('y', 2, { frog: 0.85 }), o('z', 2, { snake: 0.5 })], 2, () => 1);
  assert.deepEqual(picks.map((p) => p.id), ['x', 'z']);
  assert.ok(Math.abs(chances.frog - 0.9) < 1e-9 && chances.snake === 0.5);
});

test('a trip lists targets, then what is not near the start point, then what is', () => {
  const rows = [['a', 0.5], ['b', 0.4], ['c', 0.3], ['d', 0.2]];
  const ids = (parts) => Object.values(parts).map((list) => list.map(([id]) => id).join(''));
  assert.deepEqual(ids(splitFinds(rows, new Set(['c']), new Set(['a', 'c']))), ['c', 'bd', 'a']);
  // Where the range can't be worked out, nothing is called different.
  assert.deepEqual(ids(splitFinds(rows, new Set(), null)), ['', '', 'abcd']);
});

test('a trip has its nights in order, and the chance over the trip is of at least one find', () => {
  const at = (s, night) => ({ night: { frog: 0.5, [s.id]: 0.2 }, day: { dragon: 0.4 }, pct: 80, suits: 0.6, n: night });
  const plan = planTrip({ nights: ['1', '2', '3'], spots: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })), at, worth: () => 1 });
  assert.equal(plan.walks.length, 3);
  assert.equal(plan.days.length, 2);
  assert.ok(plan.days.every((d) => !plan.walks.includes(d)));
  assert.deepEqual(plan.species.find(([id]) => id === 'frog'), ['frog', 0.88]);
  assert.deepEqual(plan.species.find(([id]) => id === 'dragon'), ['dragon', 0.64]);
  assert.equal(planTrip({ nights: ['1'], spots: [], at, worth: () => 1 }), null);
});

test('past the forecast the darkest nights are chosen', () => {
  const point = { lat: -33.6, lng: 150.3 };
  const start = darkestStart('2027-01-14', '2027-01-31', point); // full moon 22 January 2027
  assert.ok(moonOn(addDays(start, 1), point) < 0.1);
  assert.ok(moonOn('2027-01-21', point) > 0.5);
});

test('past weather: only what is missing is asked for, within the budget, and kept for next time', async () => {
  const curve = { window: { start: '20:00', end: '23:00' }, factors: [], vetoes: [] };
  const regions = [{ id: 'one', point: { lat: -33, lng: 150 }, models: () => new Map([['frogs', curve], ['dusk', curve]]) }];
  const asked = [];
  const get = async (url) => {
    const q = new URL(url).searchParams;
    asked.push(q.get('start_date'));
    const om = { utc_offset_seconds: 39600, hourly: { time: [] }, daily: { time: [], temperature_2m_min: [], sunset: [], precipitation_sum: [] } };
    const fields = q.get('hourly').split(',');
    for (const f of fields) om.hourly[f] = [];
    for (let d = q.get('start_date'); d <= q.get('end_date'); d = addDays(d, 1)) {
      om.daily.time.push(d); om.daily.temperature_2m_min.push(12); om.daily.sunset.push(`${d}T19:30`); om.daily.precipitation_sum.push(24);
      for (let h = 0; h < 24; h++) { om.hourly.time.push(`${d}T${String(h).padStart(2, '0')}:00`); for (const f of fields) om.hourly[f].push(f === 'temperature_2m' ? 20 : f === 'weather_code' ? 0 : 1); }
    }
    return om;
  };
  const log = () => {};
  const store = await fillPast({ regions: {} }, regions, [1], { get, today: '2027-01-05', log });
  assert.equal(asked.length, 10);
  assert.ok(asked.includes('2016-12-22') && !asked.includes('2026-12-22'), 'January 2027 is not over');
  const nights = store.regions.one.months['01'].nights;
  assert.equal(Object.keys(nights).length, 310);
  assert.deepEqual([unpackNight(nights['2020-01-15'][0]).tempWindow, unpackNight(nights['2020-01-15'][0]).rain72], [20, 72]);
  await fillPast(store, regions, [1], { get, today: '2027-01-06', log });
  assert.equal(asked.length, 10, 'nothing asked twice');
  await fillPast(store, regions, [1, 2], { get, today: '2027-01-06', budget: 5, log });
  assert.equal(asked.length, 10, 'over the budget waits');
  await fillPast(store, regions, [1, 2], { get, today: '2027-01-06', until: 0, log });
  assert.equal(asked.length, 10, 'out of time waits');
  assert.deepEqual(Object.keys(store.regions.one.months), ['01'], 'what was saved is kept');
  assert.equal(missingMonths(store, [{ ...regions[0], point: { lat: -34, lng: 150 } }], [1], () => 2026).length, 1, 'a moved weather point is asked again');
  assert.deepEqual(Object.keys(dropMonths(store, [2]).regions.one.months), []);
});

test('every Explore region has walks to plan with and a weather point near it', () => {
  const read = (n) => Object.values(readJson(`data/${n}.json`)).find(Array.isArray);
  const data = Object.fromEntries(['explore-regions', 'spots', 'regional-profiles', 'scoring-model'].map((n) => [n, read(n)]));
  const regions = plannedRegions(data);
  assert.equal(regions.length, data['explore-regions'].length);
  for (const r of regions) assert.ok(Math.hypot(r.point.lat - r.centre.lat, r.point.lng - r.centre.lng) < 0.7, `${r.id}: weather point is far off`);
  assert.deepEqual(weatherPoint({ centre: { lat: -20, lng: 130 } }, [], data['regional-profiles']).point, { lat: -20, lng: 130 });
});
