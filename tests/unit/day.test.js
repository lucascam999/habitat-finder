// Day herping: the day group's own hours, inputs and scores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { groupInputs, onlyParts, partChance, partsOf, partVetoes } from '../../src/scoring/day.js';
import { spotView } from '../../src/scoring/view.js';

const gm = readJson('data/scoring-model.json').groups.find((g) => g.id === 'dusk');
const place = { lat: -33.7, lng: 151.1 };
const DATE = '2026-12-24';

/** 12 days of hourly weather; `at(hour)` changes single hours. */
function forecast(at = () => ({})) {
  const time = [];
  const h = { temperature_2m: [], relative_humidity_2m: [], precipitation: [], wind_speed_10m: [], wind_gusts_10m: [], cloud_cover: [], weather_code: [] };
  const days = [];
  for (let d = 0; d < 13; d++) {
    const day = new Date(Date.parse('2026-12-14T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
    days.push(day);
    for (let hr = 0; hr < 24; hr++) {
      time.push(`${day}T${String(hr).padStart(2, '0')}:00`);
      const o = { temperature_2m: 25, relative_humidity_2m: 60, precipitation: 0, wind_speed_10m: 5, wind_gusts_10m: 10, cloud_cover: 10, weather_code: 1, ...at(hr) };
      for (const k of Object.keys(h)) h[k].push(o[k]);
    }
  }
  return { utc_offset_seconds: 39600, hourly: { time, ...h }, daily: { time: days, temperature_2m_min: days.map(() => 17), sunset: days.map((d) => `${d}T20:05`) } };
}
const span = (om) => { const { window } = groupInputs(om, DATE, gm, place); return [window.startMin / 60, window.endMin / 60]; };

test('the day is judged on its best 3 hours, inside daylight', () => {
  const [from, to] = span(forecast());
  assert.equal(to - from, 3);
  assert.ok(from >= 6 && to <= 20);
});

test('a scorching day is best early, a cold morning is best later', () => {
  const hot = span(forecast((h) => ({ temperature_2m: h < 9 ? 24 : 39 })));
  assert.ok(hot[0] <= 7, `hot day starts ${hot[0]}`);
  const cold = span(forecast((h) => ({ temperature_2m: h < 12 ? 9 : 22 })));
  assert.ok(cold[0] >= 11, `cold day starts ${cold[0]}`);
});

test('hours over a safety limit are picked only when there is nothing else', () => {
  const om = forecast((h) => ({ wind_gusts_10m: h > 11 ? 60 : 10 }));
  assert.ok(groupInputs(om, DATE, gm, place).gustMax <= 40);
  assert.ok(groupInputs(forecast(() => ({ wind_gusts_10m: 60 })), DATE, gm, place).gustMax === 60);
});

const sp = (speciesId, today) => ({ speciesId, today, bestDay: today, likelihood: 'likely', presenceBasis: 'record' });
const score = {
  groups: {
    snakes: { id: 'snakes', today: 0.2, bestDay: 0.2, expected: 0.2, species: [sp('n', 0.2)] },
    dusk: { id: 'dusk', today: 0.6, bestDay: 0.6, expected: 0.6, conditions: { vetoes: [{ id: 'gust-veto', label: 'Gusts' }], factors: [] }, species: [sp('d', 0.6)] }
  },
  vetoes: [], hours: 2, today: 0.2, bestDay: 0.2, expected: 0.2
};
const species = new Map([['n', { commonName: 'Night one', taxon: 'snake' }], ['d', { commonName: 'Day one', taxon: 'lizard' }]]);

test('day and night never mix, and each has its own safety limits', () => {
  assert.deepEqual(partsOf('all'), ['day', 'night']);
  assert.equal(partChance(score, 'day'), 0.6);
  assert.ok(Math.abs(partChance(score, 'night') - 0.2) < 1e-9);
  assert.equal(partChance(score, 'all'), 0.6, 'the better outing, not the sum');
  assert.equal(partVetoes(score, 'day').length, 1);
  assert.equal(partVetoes(score, 'night').length, 0);
  assert.deepEqual(Object.keys(onlyParts(score, 'night').groups), ['snakes']);
});

test('the view follows the choice', () => {
  const night = spotView(score, species, { time: 'night' });
  assert.deepEqual(night.allSpecies.map((s) => s.id), ['n']);
  assert.ok(!night.groups.some((g) => g.group === 'dusk'));
  const day = spotView(score, species, { time: 'day' });
  assert.deepEqual(day.groups.map((g) => g.label), ['Lizards']);
  assert.deepEqual(day.allSpecies.map((s) => s.id), ['d']);
  assert.match(day.headline, /^Not today/);
  const all = spotView(score, species, { time: 'all', part: 'day' });
  assert.deepEqual(all.allSpecies.map((s) => s.id), ['d', 'n'], 'the headline outing first');
});
