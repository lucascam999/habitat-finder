// The shared forecast feed and the request limits. Places and weather are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { wholeFeed, getSnapshot, unpackFeed, gridKey, CHUNK, sharedMaxH, packKept, unpackKept, prefetchShared, fetchEarly } from '../../src/scoring/forecast.js';
import { fakeForecastBody } from '../e2e/fake-forecast.js';
import { nightInputs } from '../../src/scoring/weather.js';
import { packFeed, joinFeed, trimPast, everyHours, callsPerPlace, DAILY_BUDGET } from '../../scripts/forecast-feed.mjs';

const NOW = Date.parse('2026-12-26T05:00:00Z');
const om = (k) => ({ timezone: 'Australia/Sydney', utc_offset_seconds: 39600, elevation: 100, hourly: { time: ['2026-12-26T00:00', '2026-12-26T01:00'], temperature_2m: [k.length, 20], relative_humidity_2m: [80, 80], precipitation: [0, 0], wind_speed_10m: [5, 5], wind_gusts_10m: [10, 10], cloud_cover: [50, 50], weather_code: [1, 1] }, daily: { time: ['2026-12-26'], temperature_2m_min: [15], sunset: ['2026-12-26T20:05'] } });
const places = (n) => Array.from({ length: n }, (_, i) => ({ lat: -33 - i * 0.01, lng: 151 }));
const keysOf = (ps) => ps.map((p) => gridKey(p.lat, p.lng));
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
function openMeteo(calls) {
  return async (url) => {
    const u = new URL(url);
    if (u.searchParams.has('models')) return ok({}); // the storm check: storms.test.js
    calls.push(url);
    const lat = u.searchParams.get('latitude').split(',');
    const lng = u.searchParams.get('longitude').split(',');
    return ok(lat.map((a, i) => om(`${a},${lng[i]}`)));
  };
}

test('the feed packs and unpacks to the same forecast', () => {
  const ks = keysOf(places(3));
  const byKey = Object.fromEntries(ks.map((k) => [k, om(k)]));
  const back = unpackFeed(JSON.parse(JSON.stringify(packFeed(byKey, '2026-12-26T04:00:00.000Z'))));
  for (const k of ks) {
    assert.deepEqual(back.byKey[k].hourly, byKey[k].hourly);
    assert.deepEqual(back.byKey[k].daily, byKey[k].daily);
  }
  assert.equal(unpackFeed({}), null);
});

test('a phone reads the shared feed and asks Open-Meteo for nothing', async () => {
  const ps = places(150);
  const feed = packFeed(Object.fromEntries(keysOf(ps).map((k) => [k, om(k)])), new Date(NOW - 3600000).toISOString());
  const calls = [];
  const fetcher = async (url) => (url.startsWith('https://feed/') ? (calls.push(url), ok(feed)) : openMeteo(calls)(url));
  const snap = await getSnapshot({ places: ps, fetcher, storage: mem(), now: () => NOW, sharedUrl: 'https://feed/f.json' });
  assert.equal(calls.filter((u) => u.includes('open-meteo')).length, 0);
  assert.equal(snap.asOf, feed.asOf);
  assert.equal(Object.keys(snap.byKey).length, 150);
});

test('spots added since the feed ran are fetched alone; an old feed is not used', async () => {
  const ps = places(5);
  const feed = packFeed(Object.fromEntries(keysOf(ps.slice(0, 3)).map((k) => [k, om(k)])), new Date(NOW - 3600000).toISOString());
  const calls = [];
  const fetcher = async (url) => (url.startsWith('https://feed/') ? ok(feed) : openMeteo(calls)(url));
  const snap = await getSnapshot({ places: ps, fetcher, storage: mem(), now: () => NOW, sharedUrl: 'https://feed/f.json' });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0]).searchParams.get('latitude').split(',').length, 2);
  assert.equal(Object.keys(snap.byKey).length, 5);
  const old = { ...feed, asOf: new Date(NOW - (sharedMaxH(feed) + 1) * 3600000).toISOString() };
  const calls2 = [];
  await getSnapshot({ places: ps.slice(0, 3), fetcher: async (url) => (url.startsWith('https://feed/') ? ok(old) : openMeteo(calls2)(url)), storage: mem(), now: () => NOW, sharedUrl: 'https://feed/f.json' });
  assert.equal(calls2.length, 1, 'too old: asked directly');
});

test('new spots nobody can forecast yet never take the others down', async () => {
  const ps = places(5);
  const feed = packFeed(Object.fromEntries(keysOf(ps.slice(0, 3)).map((k) => [k, om(k)])), new Date(NOW - 3600000).toISOString());
  const refused = async (url) => (url.startsWith('https://feed/') ? ok(feed) : { ok: false, status: 429 });
  const snap = await getSnapshot({ places: ps, fetcher: refused, storage: mem(), now: () => NOW, sharedUrl: 'https://feed/f.json' });
  assert.equal(snap.stale, false);
  assert.deepEqual(Object.keys(snap.byKey).sort(), keysOf(ps.slice(0, 3)).sort());
  // No signal at all, with a kept copy from before the new spots.
  const store = mem();
  await getSnapshot({ places: ps.slice(0, 3), fetcher: refused, storage: store, now: () => NOW, sharedUrl: 'https://feed/f.json' });
  const off = await getSnapshot({ places: ps, fetcher: async () => { throw new Error('offline'); }, storage: store, now: () => NOW + 5 * 3600000, sharedUrl: 'https://feed/f.json' });
  assert.equal(off.stale, true);
  assert.equal(Object.keys(off.byKey).length, 3);
});

test('an overdue shared forecast is still better than none, and says it is old', async () => {
  const ps = places(3);
  const at = (h) => packFeed(Object.fromEntries(keysOf(ps).map((k) => [k, om(k)])), new Date(NOW - h * 3600000).toISOString());
  const get = (feed) => getSnapshot({ places: ps, fetcher: async (url) => (url.startsWith('https://feed/') ? ok(feed) : { ok: false, status: 429 }), storage: mem(), now: () => NOW, sharedUrl: 'https://feed/f.json' });
  assert.equal((await get(at(10))).stale, true);
  assert.equal(await get(at(13)), null);
});

test('new places join the last feed on its own time, unless a new day began', () => {
  const a = packFeed({ 'b,1': om('b,1') }, '2026-12-26T04:00:00.000Z', 4);
  const b = packFeed({ 'a,1': om('a,1') }, '2026-12-26T05:00:00.000Z', 4);
  const both = joinFeed(a, b);
  assert.deepEqual(Object.keys(both.places), ['a,1', 'b,1']);
  assert.equal(both.asOf, a.asOf);
  assert.equal(joinFeed(a, { ...b, hourlyTime: ['2026-12-27T00:00'] }), null);
});

test('without the feed, a phone asks in pieces of 100 places, never all at once', async () => {
  const ps = places(250);
  const calls = [];
  const snap = await getSnapshot({ places: ps, fetcher: openMeteo(calls), storage: mem(), now: () => NOW });
  assert.equal(calls.length, Math.ceil(250 / CHUNK));
  for (const u of calls) assert.ok(new URL(u).searchParams.get('latitude').split(',').length <= CHUNK);
  assert.equal(Object.keys(snap.byKey).length, 250);
});

test('the feed stays inside the daily limit as spots grow', () => {
  for (const n of [229, 500, 1000, 2000]) {
    const perDay = (24 / everyHours(n)) * n * (callsPerPlace() + 1);
    assert.ok(perDay <= DAILY_BUDGET + 1, `${n} spots: ${Math.round(perDay)} a day`);
  }
  assert.equal(everyHours(229), 3);
});

test('the kept copy comes back the same, with shared hours written once', async () => {
  const at = (k, time) => ({ timezone: 'Australia/Sydney', utc_offset_seconds: 39600, hourly: { time, temperature_2m: time.map((_, i) => i + k.length) }, daily: { time: ['2026-12-26'], sunset: [`${k}T20:05`] } });
  const time = Array.from({ length: 200 }, (_, i) => `2026-12-26T${i}`);
  const snap = { asOf: '2026-12-26T04:00:00.000Z', source: 'Open-Meteo', byKey: { a: at('a', time), bb: at('bb', [...time]), odd: at('odd', time.slice(5)) } };
  const text = await packKept(snap);
  assert.deepEqual(unpackKept(JSON.parse(text)), snap);
  assert.equal(text.split(`"${time[150]}"`).length - 1, 2); // once for all, once for the odd one out
  assert.deepEqual(unpackKept(JSON.parse(JSON.stringify(snap))), snap); // a copy from before this
  assert.equal(unpackKept(null), null);
});

test('the feed leaves out only past hours no score reads', () => {
  const full = JSON.parse(fakeForecastBody('https://x/?latitude=-33.7&longitude=151.1'));
  const slim = trimPast(full);
  assert.equal(slim.hourly.time.length, full.hourly.time.length - 6 * 24);
  assert.deepEqual(slim.daily, full.daily);
  const place = { lat: -33.7, lng: 151.1 };
  // Every day a phone can score, for every group's hours, from midnight on.
  for (const date of full.daily.time.slice(10)) {
    for (const window of [{ start: '00:00', end: '03:00' }, { start: '20:00', end: '23:00' }]) assert.deepEqual(nightInputs(slim, date, window, place), nightInputs(full, date, window, place));
  }
});

test('the live feed starts downloading with the app and is used once', async () => {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return ok({ n: asked.length }); };
  try {
    prefetchShared('https://feed/a.json');
    prefetchShared('https://feed/a.json');
    assert.deepEqual(asked, ['https://feed/a.json']);
    assert.equal((await (await fetchEarly('https://feed/other.json')).json()).n, 2);
    assert.equal((await (await fetchEarly('https://feed/a.json')).json()).n, 1);
    assert.equal((await (await fetchEarly('https://feed/a.json')).json()).n, 3);
  } finally { globalThis.fetch = real; }
});

test('the whole shared forecast is zipped, because GitHub refuses a file over 100 MB', async () => {
  const feed = { asOf: '2027-01-02T00:00:00Z', places: {} };
  const asked = [];
  const got = await wholeFeed(async (url) => { asked.push(url); return new Response(gzipSync(JSON.stringify(feed))); });
  assert.deepEqual(got, feed);
  assert.match(asked[0], /forecast\.json\.gz$/);
  assert.equal(await wholeFeed(async () => new Response('', { status: 404 })), null);
});
