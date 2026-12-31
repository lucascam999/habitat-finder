// Past walks on the conditions chart. Walks and places are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WALK_WX_KEY, loadWalkWeather, tally, walkRows } from '../../src/walk-conditions.js';
import { nightInputs } from '../../src/scoring/weather.js';
import { localIso } from '../../src/sydney-time.js';
import { fakeForecastBody } from '../e2e/fake-forecast.js';

const LOC = { lat: -33.5, lng: 151.5 };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
const back = (n) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const usual = { night: { start: '20:00', end: '23:00' }, dusk: { start: 'sunset-60', end: 'sunset+30' } };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const setup = () => {
  const asked = [];
  const fetcher = async (url) => { asked.push(url); return { ok: true, json: async () => JSON.parse(fakeForecastBody(url)) }; };
  return { asked, o: { locOf: (l) => (l.nowhere ? null : LOC), usual, today, store: memory(), fetcher } };
};

test('untimed walks use the usual hours, timed walks their own, and each is asked for once', async () => {
  const { asked, o } = setup();
  const d = back(3);
  const logs = [
    { id: 'a', date: d },
    { id: 'b', date: d, startedAt: localIso(d, '21:00'), endedAt: localIso(d, '22:00') },
    { id: 'c', date: d, nowhere: true }
  ];
  const got = await loadWalkWeather(logs, o);
  const om = JSON.parse(fakeForecastBody(asked[0]));
  assert.equal(got.get('a').night.tempWindow, nightInputs(om, d, usual.night, LOC).tempWindow);
  assert.equal(got.get('b').night.tempWindow, nightInputs(om, d, { start: '21:00', end: '22:00' }, LOC).tempWindow);
  assert.equal(got.get('b').dusk, null, 'not out around sunset');
  assert.ok(!got.has('c'));
  assert.equal(asked.length, 2);
  assert.deepEqual(await loadWalkWeather(logs, o), got);
  assert.equal(asked.length, 2, 'kept on the phone');
});

test("tonight's walk is asked for again until its weather settles; a failed lookup is left out", async () => {
  const { asked, o } = setup();
  const logs = [{ id: 'a', date: today }];
  const now = Date.parse(localIso(today, '23:30'));
  await loadWalkWeather(logs, { ...o, now });
  assert.equal(JSON.parse(o.store.getItem(WALK_WX_KEY))[Object.keys(JSON.parse(o.store.getItem(WALK_WX_KEY)))[0]].settled, false);
  await loadWalkWeather(logs, { ...o, now });
  assert.equal(asked.length, 2);
  const none = await loadWalkWeather([{ id: 'z', date: back(2) }], { ...o, fetcher: async () => { throw new Error('offline'); } });
  assert.equal(none.size, 0);
});

test('only walks where the species lives are counted', () => {
  const wx = (t) => ({ night: { tempWindow: t, rain72: 0 }, dusk: null });
  const logs = [
    { id: 'a', date: '2026-01-01', spotId: 's', found: [] },
    { id: 'b', date: '2026-01-02', spotId: 's', found: [{ speciesId: 'x', how: 'heard' }] },
    { id: 'c', date: '2026-01-03', spotId: 'other', found: [] },
    { id: 'd', date: '2026-01-04', spotId: 'other', found: [{ speciesId: 'x', how: 'seen' }] },
    { id: 'e', date: '2026-01-05', spotId: 's', found: [] }
  ];
  const weather = new Map([['a', wx(10)], ['b', wx(20)], ['c', wx(20)], ['d', wx(15)]]);
  const o = { speciesId: 'x', inputs: ['tempWindow', 'rain72'], valueAt: ({ tempWindow: t }) => t / 20 - (t === 15 ? 0.25 : t === 10 ? 0.3 : 0), listedAt: (l) => l.spotId === 's' };
  const rows = walkRows(logs, weather, o);
  assert.deepEqual(rows.map((r) => r.id), ['d', 'c', 'b', 'a']);
  assert.deepEqual(tally(rows), { walks: 3, right: 1, between: 1, wrong: 1, found: 2, foundRight: 1, elsewhere: 1 });
  assert.equal(walkRows(logs, weather, { ...o, dusk: true }).length, 0);
});
