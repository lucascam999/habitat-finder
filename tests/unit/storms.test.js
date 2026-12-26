// The storm check: three forecasts compared. Places and weather are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORM_MODELS, addStorms, stormCells, stormLevel, stormVotes } from '../../src/scoring/storms.js';
import { mergeMetno } from '../../src/scoring/metno.js';
import { nightInputs, roughLines, windowHours } from '../../src/scoring/weather.js';
import { getSnapshot, gridKey, unpackFeed } from '../../src/scoring/forecast.js';
import { packFeed } from '../../scripts/forecast-feed.mjs';

const DAY = '2026-12-26';
const time = Array.from({ length: 24 }, (_, h) => `${DAY}T${String(h).padStart(2, '0')}:00`);
const all = (v) => time.map(() => v);
const PLACE = { lat: -33.01, lng: 151.02 };
const KEY = gridKey(PLACE.lat, PLACE.lng);
/** Thunder in the main forecast at these hours. */
const main = (hours = []) => ({ timezone: 'Australia/Sydney', utc_offset_seconds: 39600, hourly: { time, temperature_2m: all(22), relative_humidity_2m: all(80), precipitation: all(0), wind_speed_10m: all(5), wind_gusts_10m: all(10), cloud_cover: all(50), weather_code: time.map((_, h) => (hours.includes(h) ? 95 : 1)) }, daily: { time: [DAY], temperature_2m_min: [15], sunset: [`${DAY}T20:05`] } });
/** Thunder hours per model, in STORM_MODELS order; null for a model with no answer. */
const check = (...models) => ({ hourly: { time, ...Object.fromEntries(STORM_MODELS.map((m, i) => [`weather_code_${m}`, time.map((_, h) => (models[i] === null ? null : models[i].includes(h) ? 95 : 1))])) } });
const joined = (hours, answer) => addStorms({ [KEY]: main(hours) }, { [stormCells([KEY])[0]]: answer })[KEY];
const thunder = (om) => nightInputs(om, DAY, { start: '20:00', end: '23:00' }, PLACE).thunder;

test('one forecast alone is possible, not a storm; two within an hour are', () => {
  assert.equal(thunder(joined([21], check([21], [], []))), 0);
  assert.equal(stormLevel(joined([21], check([21], [], [])), 21), 1);
  assert.equal(thunder(joined([21], check([21], [], [22]))), 1, 'an hour apart still agrees');
  assert.equal(thunder(joined([20], check([20], [], [23]))), 0, 'three hours apart does not');
  assert.equal(thunder(joined([], check([], [21], [21]))), 1, 'the main forecast need not show it');
  assert.equal(thunder(joined([], check([], [], []))), 0);
  assert.equal(stormLevel(joined([21], check([], [], [])), 21), 1, 'thunder only at the spot itself is still possible');
});

test('with nothing to compare, the main forecast counts, the careful way round', () => {
  assert.equal(thunder(main([21])), 1);
  assert.equal(thunder(joined([21], check([21], null, null))), 1);
  assert.equal(stormVotes({ error: true }).size, 0);
  assert.equal(thunder(joined([21], check([21], null, []))), 0, 'two answers are enough to compare');
});

test('the rough weather box says likely or possible', () => {
  const lines = (om) => roughLines([windowHours(om, DAY, { start: '20:00', end: '23:00' })], 40);
  assert.ok(lines(joined([21], check([21], [21], []))).includes('Storms: likely 8pm to 11pm.'));
  assert.ok(lines(joined([20], check([20], [], []))).includes('Storms: possible 8pm to 10pm (1 of 3 forecasts).'));
});

test('the backup forecast, which never shows thunder here, does not wipe a storm', () => {
  const metno = { properties: { timeseries: [{ time: '2026-12-26T10:00:00Z', data: { instant: { details: { air_temperature: 20 } }, next_1_hours: { summary: { symbol_code: 'clearsky_night' }, details: { precipitation_amount: 0 } } } }] } };
  const { om, hours } = mergeMetno(main([21]), metno);
  assert.equal(hours, 1);
  assert.equal(om.hourly.temperature_2m[21], 20);
  assert.equal(thunder(om), 1);
  assert.equal(thunder(mergeMetno(joined([], check([21], [21], [])), metno).om), 1);
});

test('the shared feed carries the check, and a phone asking directly makes it too', async () => {
  const om = joined([21], check([21], [], []));
  const back = unpackFeed(JSON.parse(JSON.stringify(packFeed({ [KEY]: om }, '2026-12-26T04:00:00.000Z'))));
  assert.deepEqual(back.byKey[KEY].hourly.storm_votes, om.hourly.storm_votes);
  const ask = (stormsOk) => async (url) => {
    const storms = new URL(url).searchParams.has('models');
    return { ok: !storms || stormsOk, json: async () => (storms ? check([21], [], []) : main([21])) };
  };
  const get = async (stormsOk) => (await getSnapshot({ places: [PLACE], fetcher: ask(stormsOk) })).byKey[KEY];
  assert.equal(thunder(await get(true)), 0);
  assert.equal(thunder(await get(false)), 1, 'a failed check keeps the forecast and its storm');
});
