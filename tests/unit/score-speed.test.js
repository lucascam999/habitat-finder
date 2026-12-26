// Scoring hundreds of spots over a week has to stay quick on a phone (26 Dec
// 2026: Plan took 5 seconds at 305 spots). These check the shortcuts give the
// same answers as the long way, by what is worked out, never by the clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAll } from '../../src/data.js';
import { createScorer } from '../../src/scores.js';
import { groupConditions, scoreSpot, spotSpecies, weatherFit } from '../../src/scoring/model.js';
import { groupInputs } from '../../src/scoring/day.js';
import { nightInputs, timeIndex } from '../../src/scoring/weather.js';
import { fakeForecastBody } from '../e2e/fake-forecast.js';
import { loadFiles, loadSchemas } from './helpers.js';

const { data: all } = checkAll(loadFiles('data'), loadSchemas());
const models = all['scoring-model'];
const profiles = new Map(all['activity-profiles'].map((p) => [p.id, p]));
const spots = all.spots.slice(0, 12);
const place = { lat: -33.7, lng: 151.1 };
const forecast = () => JSON.parse(fakeForecastBody(`https://x/?latitude=${place.lat}&longitude=${place.lng}`));

test('times are found where they sit in the forecast, or not at all', () => {
  const { time } = forecast().hourly;
  for (const i of [0, 25, time.length - 1]) assert.equal(timeIndex(time, time[i]), i);
  assert.equal(timeIndex(time, '1999-01-01T00:00'), -1);
});

test('no hour of a night or a day is searched for along the whole forecast', () => {
  const om = forecast();
  const date = om.daily.time[10];
  const plain = models.map((gm) => groupInputs(om, date, gm, place));
  const strict = forecast();
  for (const list of [strict.hourly.time, strict.daily.time]) list.indexOf = () => { throw new Error('searched the whole list'); };
  assert.deepEqual(models.map((gm) => groupInputs(strict, date, gm, place)), plain);
});

test('the quick weather number is the full working, less 1 over a limit', () => {
  const om = forecast();
  for (const gm of models) {
    for (const date of om.daily.time.slice(5, 15)) {
      const inputs = nightInputs(om, date, { start: '20:00', end: '23:00' }, place);
      for (const x of [inputs, { ...inputs, gustMax: 200 }, { ...inputs, tempWindow: null }]) {
        const c = groupConditions(gm, x);
        assert.equal(weatherFit(gm, x), c.activity * c.detection - (c.vetoes.length ? 1 : 0));
      }
    }
  }
});

test('a spot\'s species worked out once score the same as worked out each day', () => {
  const om = forecast();
  const groupModels = new Map(models.map((m) => [m.id, m]));
  for (const spot of spots) {
    const listed = spotSpecies({ spot, profiles, herpTotal: 40 });
    for (const date of om.daily.time.slice(10, 13)) {
      const inputs = Object.fromEntries(models.map((gm) => [gm.id, groupInputs(om, date, gm, place)]));
      const args = { spot, groupModels, profiles, inputs, date, herpTotal: 40 };
      assert.deepEqual(scoreSpot({ ...args, listed }), scoreSpot(args));
    }
  }
});

test('Plan shows today exactly as Today does', async () => {
  const data = { ...all, spots };
  const make = () => createScorer(data, { storage: null, now: () => 1e12, date: forecast().daily.time[10], fetcher: async (u) => ({ ok: true, json: async () => JSON.parse(fakeForecastBody(u)) }) });
  const [first, cold] = [make(), make()];
  await first.whenAll();
  const after = await first.scoreWeek(spots);
  const alone = await cold.scoreWeek(spots);
  const byKey = (rows) => new Map(rows.map((r) => [`${r.spot.id}|${r.date}`, r.score]));
  assert.equal(after.length, spots.length * 7);
  assert.deepEqual(byKey(after), byKey(alone));
  for (const s of spots) assert.deepEqual(byKey(after).get(`${s.id}|${first.date}`), first.rows.get(s.id).score);
});
