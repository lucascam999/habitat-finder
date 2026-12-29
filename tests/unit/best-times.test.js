// Best times chart: the evening in half hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { sunsetUtc } from '../../src/scoring/astro.js';
import { clockFactor, nightClock } from '../../src/scoring/night-clock.js';
import { bestStretch, clockText, evening, inputsAt, runs, spanText } from '../../src/scoring/times.js';
import { scoreSpot } from '../../src/scoring/model.js';
import { groupInputs } from '../../src/scoring/day.js';
import { bothHeadline, headline, scaleTop, smoothPath } from '../../src/best-times.js';
import { averageDay, averageRows } from '../../src/scoring/average-times.js';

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
  const inputs = Object.fromEntries([...groupModels].map(([id, gm]) => [id, groupInputs(om, DATE, gm, place)]));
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

test('day species run from sunrise to just past sunset and never share a night score', () => {
  assert.ok(night(forecast()).eve.points.every((p) => !p.score.groups.dusk));
  const { eve } = night(forecast(), { parts: ['day', 'night'] });
  assert.equal(eve.points[0].min, 5 * 60 + 30, 'starts at sunrise');
  assert.equal(eve.points.at(-1).min, 24 * 60 + 30, 'ends at 1am');
  assert.deepEqual(Object.keys(eve.points[0].score.groups), ['dusk']);
  const noon = eve.points.find((p) => p.min === 720);
  assert.ok(noon.score.groups.dusk.today > 0);
  assert.equal(noon.score.today, 0, 'night animals add nothing at noon');
  for (const p of eve.points.filter((x) => x.min >= 20 * 60 + 35)) assert.equal(p.score.groups.dusk, undefined);
  const day = night(forecast(), { parts: ['day'] }).eve;
  assert.ok(day.points.every((p) => Object.keys(p.score.groups).join() === 'dusk'));
});

test('weather is read at the time: temperature between hours, gusts for their own hour', () => {
  const om = forecast((h, d) => ({ temperature_2m: 30 - h / 2, wind_gusts_10m: h === 22 && d === DATE ? 60 : 10 }));
  const w = inputsAt(om, DATE, 21 * 60, place);
  assert.equal(w.tempWindow, 19.4); // 19.5 at 9pm falling to 19 at 10pm, a quarter of the way
  assert.equal(w.gustMax, 60); // the 10pm label covers 9 to 10pm
  assert.equal(inputsAt(om, DATE, 22 * 60, place).gustMax, 10);
});

const oneSpot = (eve, value = (s, part) => (part === 'day' ? s.groups.dusk.today : s.today)) => ({ evening: eve, value });
const series = (...eves) => averageRows(averageDay(eves.map((e) => oneSpot(e))), 'all').map((r) => ({ ...r, label: 'x' }));
test('unsafe hours are marked, keep the calm value, and lead the headline on an unsafe night', () => {
  const om = forecast((h) => ({ wind_gusts_10m: h >= 21 && h <= 22 ? 60 : 10 }));
  const { eve } = night(om);
  const rows = series(eve);
  assert.deepEqual(rows.filter((r) => r.value === 0).map((r) => r.min), [1200, 1230, 1260, 1290]);
  assert.ok(rows.every((r) => r.calm > 0));
  assert.equal(headline(rows, { nightUnsafe: true }).title, 'Not advised 8 to 10pm');
  const all = series(night(forecast(() => ({ wind_gusts_10m: 64 }))).eve);
  const h = headline(all, { nightUnsafe: true });
  assert.equal(h.title, 'Not advised tonight');
  assert.match(h.line, /gusts to 64 km\/h/);
  assert.deepEqual([h.lead, h.bests], [null, []]);
});

test('day and night together: no words on an ordinary day, and the marker starts on what is still ahead', () => {
  const pt = (min, value) => ({ min, value, calm: value, label: (value * 10).toFixed(1), vetoes: [] });
  const day = [pt(540, 0.3), pt(570, 0.8), pt(600, 0.3)];
  const dark = [pt(1200, 0.2), pt(1230, 0.5), pt(1260, 0.2)];
  const outs = [{ part: 'day', rows: day, floor: 0, unsafe: false }, { part: 'night', rows: dark, floor: 0, unsafe: false }];
  const am = bothHeadline([...day, ...dark], outs, 400);
  assert.deepEqual([am.title, am.line], [null, ''], 'the chart shows the best time by itself');
  assert.deepEqual(am.bests.map((b) => b.from), [570, 1230], 'both are shaded');
  assert.equal(am.lead.from, 570);
  assert.equal(bothHeadline([...day, ...dark], outs, 900).lead.from, 1230, 'a time that has gone never leads');
  const unsafe = bothHeadline([...day, ...dark], [outs[0], { ...outs[1], unsafe: true }], 400);
  assert.deepEqual([unsafe.title, unsafe.line], [null, 'After dark: not safe.'], 'safety is always said');
});

test('the chart is the average of every spot, not the best one', () => {
  const warm = night(forecast(() => ({ temperature_2m: 26 }))).eve;
  const cool = night(forecast(() => ({ temperature_2m: 14 }))).eve;
  const at = (rows, min) => rows.find((r) => r.min === min).calm;
  const [a, b] = [at(series(warm), 1290), at(series(cool), 1290)];
  assert.ok(a > b);
  assert.ok(Math.abs(at(series(warm, cool), 1290) - (a + b) / 2) < 1e-9);
  assert.ok(Math.abs(at(series(warm, cool, cool), 1290) - (a + 2 * b) / 3) < 1e-9);
  const snakes = averageRows(averageDay([oneSpot(warm), oneSpot(cool)]), 'snakes');
  assert.ok(Math.abs(at(snakes, 1290) - (at(averageRows(averageDay([oneSpot(warm)]), 'snakes'), 1290) + at(averageRows(averageDay([oneSpot(cool)]), 'snakes'), 1290)) / 2) < 1e-9);
});

test('a spot over a safety limit is left out of that hour, and most of them make the hour unsafe', () => {
  const calm = night(forecast()).eve;
  const gusty = night(forecast((h) => ({ wind_gusts_10m: h === 22 ? 60 : 10 }))).eve; // 9 to 10pm
  const row = (rows) => rows.find((r) => r.min === 1260);
  const one = row(series(calm, calm, gusty));
  assert.deepEqual([one.safe, one.total, one.vetoes.length], [2, 3, 0]);
  assert.ok(Math.abs(one.value - row(series(calm)).value) < 1e-9, 'left out, not counted as 0');
  const most = row(series(calm, gusty, gusty));
  assert.equal(most.value, 0);
  assert.ok(most.vetoes.length > 0 && most.calm > 0);
});

test('species follow the average: chance over all the spots, activity where they live', () => {
  const { eve } = night(forecast());
  const empty = { ...eve, points: eve.points.map((p) => ({ ...p, score: { ...p.score, groups: { frogs: p.score.groups.frogs } } })) };
  const both = averageDay([oneSpot(eve), oneSpot(empty)]).species.get('golden-crowned-snake');
  const alone = averageDay([oneSpot(eve)]).species.get('golden-crowned-snake');
  both.run.forEach((r, i) => {
    assert.ok(Math.abs(r.chance - alone.run[i].chance / 2) < 1e-9);
    assert.ok(Math.abs(r.value - alone.run[i].value) < 1e-9);
  });
});

test('the marker never starts on a best time that has passed', () => {
  const rows = [3, 9, 5, 4].map((value, i) => ({ min: 720 + i * 30, value, calm: value, vetoes: [], label: `${value}%` }));
  assert.equal(headline(rows, { nowMin: 725 }).lead.from, 750);
  const h = headline(rows, { nowMin: 785 });
  assert.equal(h.lead.from, 780);
  assert.deepEqual(h.bests.map((b) => b.from), [750], 'the shading stays on the best of the day');
  assert.deepEqual([h.title, h.line], [null, '']);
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
