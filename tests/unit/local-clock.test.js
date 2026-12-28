import test from 'node:test';
import assert from 'node:assert/strict';
import { onLocalClock } from '../../src/scoring/local-clock.js';
import { nightInputs } from '../../src/scoring/weather.js';

// Three made-up days in Sydney time, the temperature being the hour since the start.
const days = (list) => ({
  utc_offset_seconds: 39600,
  hourly: {
    time: list.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}:00`)),
    ...Object.fromEntries(['temperature_2m', 'relative_humidity_2m', 'precipitation', 'wind_speed_10m', 'wind_gusts_10m', 'cloud_cover', 'weather_code'].map((k) => [k, Array.from({ length: list.length * 24 }, (_, i) => (k === 'temperature_2m' ? i : 0))]))
  },
  daily: { time: list, sunset: list.map((d) => `${d}T22:20`), temperature_2m_min: list.map(() => 10), precipitation_sum: list.map(() => 0) }
});
const summer = () => days(['2026-12-27', '2026-12-28', '2026-12-29']);
const window = { start: '20:00', end: '23:00' };
const perth = { lat: -32, lng: 116 };

test('8 to 11pm in Perth is 11pm to 2am in Sydney in summer', () => {
  const om = summer();
  const local = onLocalClock(om, 'Australia/Perth');
  assert.equal(local.daily.sunset[0], '2026-12-27T19:20');
  assert.equal(local.utc_offset_seconds, 8 * 3600);
  assert.equal(nightInputs(local, '2026-12-27', window, perth).tempWindow, 24);
  assert.equal(nightInputs(om, '2026-12-27', window, perth).tempWindow, 21, 'the forecast itself is not changed');
  assert.equal(onLocalClock(om, 'Australia/Perth'), local, 'worked out once');
});

test('an evening the forecast does not reach has no weather, not half of it', () => {
  const local = onLocalClock(summer(), 'Australia/Perth');
  assert.deepEqual(local.daily.time, ['2026-12-27', '2026-12-28']);
  assert.throws(() => nightInputs(local, '2026-12-29', window, perth));
});

test('Sydney stays as it is; Brisbane is an hour back in summer only', () => {
  const om = summer();
  assert.equal(onLocalClock(om, 'Australia/Sydney'), om);
  assert.equal(onLocalClock(undefined, 'Australia/Perth'), undefined);
  assert.equal(onLocalClock(om, 'Australia/Brisbane').daily.sunset[0], '2026-12-27T21:20');
  const winter = { ...days(['2026-07-01', '2026-07-02', '2026-07-03']), utc_offset_seconds: 36000 };
  assert.equal(onLocalClock(winter, 'Australia/Brisbane'), winter);
});
