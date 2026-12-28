// The forecast read from Open-Meteo's data files, and the storm check laid over it. Places and weather are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cellsToAsk, layStorms, packFeed, stormEveryHours, stormsFrom, stormsIn, sunsetLabel, DAILY_BUDGET } from '../../scripts/forecast-feed.mjs';
import { stormLevel } from '../../src/scoring/storms.js';

const DIR = fileURLToPath(new URL('../../scripts/forecast', import.meta.url));
const py = (code) => JSON.parse(execFileSync('python3', ['-I', '-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(DIR)}); from open_data import *\n${code}`], { encoding: 'utf8' }));

test('the grid has as many points as ECMWF says, and the nearest are near', () => {
  assert.equal(py('print(line_start(2 * LINES))'), 6599680);
  const around = py('print(json.dumps(squares_around(-33.652, 151.256)))');
  assert.equal(new Set(around.map((q) => q[0])).size, 9);
  assert.ok(Math.min(...around.map((q) => q[1])) < 8);
});

test('a spot reads the nearest square unless that is sea or far off its height', () => {
  const pick = (heights, elevation) => py(`h = ${JSON.stringify(heights)}\nprint(pick_square([(0, 4), (1, 5), (2, 12)], lambda i: h[i], ${elevation}))`);
  assert.equal(pick([200, 290, 290], 290), 0); // 90 m off: near enough
  assert.equal(pick([100, 290, 290], 290), 1); // too far off, and the closer of two that fit
  assert.equal(pick([-999, 20, 60], 60), 1); // sea; 7 km further costs more than 40 m
  assert.equal(pick([-999, -999, -999], 0), 0);
});

test('heights, humidity and rounding follow the web service', () => {
  const a = py(`n = 48
raw = {'temperature_2m': [20.0] * n, 'dew_point_2m': [10.0] * n, 'precipitation': [0.25] * n, 'wind_u_component_10m': [3.0] * n, 'wind_v_component_10m': [4.0] * n, 'wind_gusts_10m': [10.0] * n, 'cloud_cover': [55.0] * n, 'temperature_2m_min': [19.0] * n}
labels = [f'2026-12-{26 + i // 24}T{i % 24:02d}:00' for i in range(n)]
print(json.dumps(answer(raw, 300, 100, labels, 39600)))`);
  assert.equal(a.hourly.temperature_2m[0], 21.3); // 200 m lower than its square
  assert.equal(a.hourly.relative_humidity_2m[0], 53);
  assert.equal(a.hourly.wind_speed_10m[0], 18);
  assert.equal(a.hourly.wind_gusts_10m[0], 36);
  assert.equal(a.hourly.precipitation[0], 0.3);
  assert.deepEqual(a.daily, { time: ['2026-12-26', '2026-12-27'], temperature_2m_min: [20.3, 20.3], precipitation_sum: [6, 6] });
});

const time = ['2026-12-26T19:00', '2026-12-26T20:00', '2026-12-26T21:00'];
const om = () => ({ timezone: 'Australia/Sydney', utc_offset_seconds: 39600, elevation: 100, hourly: { time, temperature_2m: [20, 20, 20], relative_humidity_2m: [80, 80, 80], precipitation: [0, 0, 0], wind_speed_10m: [5, 5, 5], wind_gusts_10m: [10, 10, 10], cloud_cover: [50, 50, 50], weather_code: [null, null, null] }, daily: { time: ['2026-12-26'], temperature_2m_min: [15], sunset: ['2026-12-26T20:05'], precipitation_sum: [0] } });
const [A, B] = ['-33.652,151.256', '-33.671,151.262']; // one square
const storm = { hourly: { time, weather_code_ecmwf_ifs: [1, 95, 1], weather_code_icon_seamless: [1, 95, 1], weather_code_ukmo_seamless: [1, 1, 1] } };

test('the storm check lasts from one feed to the next, for every spot in its square', () => {
  const laid = layStorms({ [A]: om() }, stormsFrom({ '-33.7,151.3': storm }));
  assert.equal(stormLevel(laid[A], 1), 2);
  const feed = JSON.parse(JSON.stringify(packFeed(laid, '2026-12-26T04:00:00.000Z')));
  const later = layStorms({ [A]: om(), [B]: om() }, stormsIn(feed));
  assert.deepEqual(later[A].hourly, laid[A].hourly);
  assert.equal(stormLevel(later[B], 1), 2);
  // No storm check at all: nothing is known, so nothing is claimed.
  assert.equal(stormLevel(layStorms({ [A]: om() }, new Map())[A], 1), 0);
});

test('storm checks stay inside the daily limit, and new squares never wait', () => {
  for (const n of [500, 1600, 5000]) assert.ok((24 / stormEveryHours(n)) * n <= DAILY_BUDGET + 1);
  const now = Date.parse('2026-12-26T05:00:00Z');
  const known = new Map([['a', {}]]);
  assert.deepEqual(cellsToAsk(['a', 'b'], known, '2026-12-26T04:00:00Z', now), ['b']);
  assert.deepEqual(cellsToAsk(['a', 'b'], known, '2026-12-26T02:00:00Z', now), ['a', 'b']);
  assert.deepEqual(cellsToAsk(['a', 'b'], known, null, now), ['a', 'b']);
});

test('sunset is in whole local minutes', () => {
  assert.match(sunsetLabel('2026-12-26', A, 39600), /^2026-12-26T20:0\d$/);
});
