// Best times chart: the evening in half hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { sunsetUtc } from '../../src/scoring/astro.js';
import { clockFactor, nightClock } from '../../src/scoring/night-clock.js';
import { bestStretch, clockText, evening, inputsAt, runs, spanText } from '../../src/scoring/times.js';
import { scoreSpot } from '../../src/scoring/model.js';
import { nightInputs } from '../../src/scoring/weather.js';
import { headline, scaleTop, series, smoothPath } from '../../src/best-times.js';

const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
const profiles = new Map(readJson('data/activity-profiles.json').profiles.map((p) => [p.id, p]));
const DATE = '2026-12-24';
const place = { lat: -33.7, lng: 151.1 };

/** 12 days of hourly weather; `at(hour, day)` changes single hours. */
function forecast(at = () => ({})) {
  const time = [];
  const h = { temperature_2m: [], relative_humidity_2m: [], precipitation: [], wind_speed_10m: [], wind_gusts_10m: [], cloud_cover: [], weather_code: [] };
  const days = [];
  for (let d = 0; d < 13; d++) {
    const day = new Date(Date.parse('2026-12-14T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
    days.push(day);
    for (let hr = 0; hr < 24; hr++) {
      time.push(`${day}T${String(hr).padStart(2, '0')}:00`);
      const o = { temperature_2m: 22, relative_humidity_2m: 80, precipitation: 0, wind_speed_10m: 5, wind_gusts_10m: 10, cloud_cover: 100, weather_code: 1, ...at(hr, day) };
      for (const k of Object.keys(h)) h[k].push(o[k]);
    }
  }
  return { utc_offset_seconds: 39600, hourly: { time, ...h }, daily: { time: days, temperature_2m_min: days.map(() => 17), sunset: days.map((d) => `${d}T20:05`) } };
}
const spot = { id: 'x', zones: [{ name: 'Z', habitat: 'woodland-ridge', targets: [
  { speciesId: 'golden-crowned-snake', group: 'snakes', likelihood: 'likely' },
  { speciesId: 'red-crowned-toadlet', group: 'frogs', likelihood: 'likely' },
  { speciesId: 'eastern-water-skink', group: 'dusk', likelihood: 'likely' }] }] };
function night(om, extra) {
  const inputs = Object.fromEntries([...groupModels].map(([id, gm]) => [id, nightInputs(om, DATE, gm.window, place)]));
  const score = scoreSpot({ spot, groupModels, profiles, inputs, date: DATE });
  return { score, eve: evening(score, { om, date: DATE, place, groupModels, profiles, ...extra }) };
}

test('sunset is within two minutes of the published Sydney times', () => {
  // Geoscience Australia style almanac values: 21 Jun 4:54pm AEST, 21 Dec 8:05pm AEDT.
  const at = (d) => new Date(sunsetUtc(d, -33.87, 151.21)).getTime();
  assert.ok(Math.abs(at('2026-06-21') - Date.parse('2026-06-21T06:54:00Z')) < 120000);
  assert.ok(Math.abs(at('2026-12-21') - Date.parse('2026-12-21T09:05:00Z')) < 120000);
});

test('every species has a time of night curve that peaks at 1', () => {
  for (const p of profiles.values()) {
    assert.equal(p.afterSunset?.length, 12, p.id);
    assert.equal(Math.max(...p.afterSunset), 1, p.id);
  }
});

test('the clock averages 1 over the usual window, and is 1 with no curve', () => {
  const p = profiles.get('golden-crowned-snake');
  const win = { start: 1200, end: 1380 };
  const xs = [1215, 1245, 1275, 1305, 1335, 1365].map((m) => clockFactor(p, m, 1205, win));
  assert.ok(Math.abs(xs.reduce((a, b) => a + b, 0) / 6 - 1) < 1e-9);
  assert.equal(clockFactor({}, 1300, 1205, win), 1);
  assert.equal(nightClock({ afterSunset: [0, 1, ...new Array(10).fill(0)] }, -1), 0.5);
});

test('the evening runs from an hour before sunset to 1am and never beats the best-day chance', () => {
  const { score, eve } = night(forecast());
  assert.equal(eve.points[0].min, 19 * 60);
  assert.equal(eve.points.at(-1).min, 24 * 60 + 30);
  for (const p of eve.points) for (const [g, x] of Object.entries(p.score.groups)) x.species.forEach((s, i) => assert.ok(s.today <= score.groups[g].species[i].bestDay + 1e-9));
});

test('with steady weather the 8 to 11pm average matches the usual chance', () => {
  const { score, eve } = night(forecast());
  const xs = eve.points.filter((p) => p.min >= 1200 && p.min < 1380).map((p) => p.score.groups.snakes.today);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  assert.ok(Math.abs(mean / score.groups.snakes.today - 1) < 0.1, `${mean} vs ${score.groups.snakes.today}`);
});

test('diurnal species are out of it once the dusk window shuts', () => {
  assert.ok(night(forecast()).eve.points.every((p) => !p.score.groups.dusk));
  const { eve } = night(forecast(), { dusk: true });
  assert.deepEqual(Object.keys(eve.points[0].score.groups), ['dusk']);
  assert.ok(eve.points[0].score.groups.dusk.today > 0);
  for (const p of eve.points.filter((x) => x.min >= 20 * 60 + 35)) assert.equal(p.score.groups.dusk.today, 0);
});

test('weather is read at the time: temperature between hours, gusts for their own hour', () => {
  const om = forecast((h, d) => ({ temperature_2m: 30 - h / 2, wind_gusts_10m: h === 22 && d === DATE ? 60 : 10 }));
  const w = inputsAt(om, DATE, 21 * 60, place);
  assert.equal(w.tempWindow, 19.4); // 19.5 at 9pm falling to 19 at 10pm, a quarter of the way
  assert.equal(w.gustMax, 60); // the 10pm label covers 9 to 10pm
  assert.equal(inputsAt(om, DATE, 22 * 60, place).gustMax, 10);
});

const valueOf = (s) => ({ value: s.today, label: 'x' });
test('unsafe hours score 0, keep the calm value, and lead the headline on an unsafe night', () => {
  const om = forecast((h) => ({ wind_gusts_10m: h >= 21 && h <= 22 ? 60 : 10 }));
  const { eve } = night(om);
  const rows = series(eve.points, 'all', valueOf);
  assert.deepEqual(rows.filter((r) => r.value === 0).map((r) => r.min), [1200, 1230, 1260, 1290]);
  assert.ok(rows.every((r) => r.calm > 0));
  assert.equal(headline(rows, { nightUnsafe: true }).title, 'Not safe 8 to 10pm');
  const all = series(night(forecast(() => ({ wind_gusts_10m: 64 }))).eve.points, 'all', valueOf);
  const h = headline(all, { nightUnsafe: true });
  assert.equal(h.title, 'No safe time tonight');
  assert.match(h.line, /gusts to 64 km\/h/);
  assert.equal(h.best, null);
});

test('best stretch, runs and clock words', () => {
  const pts = [0.2, 0.5, 0.95, 1, 0.92, 0.4].map((value, i) => ({ min: 1200 + i * 30, value }));
  const b = bestStretch(pts);
  assert.deepEqual([b.from, b.to, b.flat], [1260, 1350, false]);
  assert.equal(bestStretch(pts.map((p) => ({ ...p, value: 0 }))), null);
  assert.equal(bestStretch(pts.map((p) => ({ ...p, value: 1 }))).flat, true);
  assert.deepEqual([bestStretch(pts, 0.9).from, bestStretch(pts, 0.9).to], [1290, 1320]);
  assert.equal(runs(pts, (p) => p.value < 0.6).length, 2);
  assert.equal(spanText({ from: 1230, to: 1320 }), '8:30 to 10pm');
  assert.equal(spanText({ from: 1380, to: 1470 }), '11pm to 12:30am');
  assert.equal(spanText({ from: 1380, to: 1440 }), '11pm to midnight');
  assert.equal(clockText(1470), '12:30am');
});

test('the line never overshoots its points, and the scale leaves room', () => {
  const nums = smoothPath([[0, 10], [10, 2], [20, 2], [30, 8]]).match(/-?\d+(\.\d+)?/g).map(Number);
  const ys = nums.filter((_, i) => i % 2);
  assert.ok(Math.min(...ys) >= 2 && Math.max(...ys) <= 10);
  assert.equal(scaleTop(0.62), 0.8);
  assert.equal(scaleTop(1), 1);
});
