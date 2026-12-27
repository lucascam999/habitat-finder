// "Why this spot": the reasons and species on a spot page must come from its
// own score. Real spots here are only scored on made-up weather.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScorer } from '../../src/scores.js';
import { checkAll } from '../../src/data.js';
import { groundText, isNotable, weatherText, whySpot, WHY } from '../../src/scoring/why.js';
import { fakeForecastBody } from '../e2e/fake-forecast.js';
import { loadFiles, loadSchemas } from './helpers.js';

const { data } = checkAll(loadFiles('data'), loadSchemas());
const speciesById = new Map(data.species.map((s) => [s.id, s]));

/** Score every spot with one steady kind of weather. */
async function scorerFor(weather) {
  const fetcher = async (url) => {
    if (!url.includes('open-meteo')) return { ok: false };
    const body = JSON.parse(fakeForecastBody(url));
    for (const om of [body].flat()) for (const [k, v] of Object.entries(weather)) om.hourly[k] = om.hourly.time.map(() => v);
    return { ok: true, json: async () => body };
  };
  const s = createScorer(data, { fetcher, storage: null, learn: false });
  await s.whenAll();
  assert.ok(s.rows.size, 'spots were scored');
  return s;
}
const calm = { temperature_2m: 26, relative_humidity_2m: 85, precipitation: 0, wind_speed_10m: 4, wind_gusts_10m: 8, cloud_cover: 60, weather_code: 1 };
const [warmDry, coldNight, wetCool, gusty] = await Promise.all([calm, { ...calm, temperature_2m: 12 }, { ...calm, temperature_2m: 18, precipitation: 0.4 }, { ...calm, wind_gusts_10m: 55 }].map(scorerFor));

const whyAt = (scorer, id, time, filter = {}, km = 5) => {
  const spot = data.spots.find((s) => s.id === id);
  return whySpot({ spot, score: scorer.rows.get(id).score, site: scorer.site(id, km, time), speciesById, profiles: scorer.profilesAt(spot), route: data.routes.find((r) => r.id === id), check: data['spot-habitat'].find((c) => c.id === id), km, filter: { ...filter, parts: [time] } });
};
const textOf = (w) => w.reasons.map((r) => r.text).join(' | ');
const taxa = (w) => w.notable.map((n) => speciesById.get(n.id));
const ids = [...warmDry.rows.keys()];

test('every spot gets up to three clean reasons, by day and by night', () => {
  for (const s of [warmDry, coldNight, wetCool, gusty]) {
    for (const id of ids) {
      for (const time of ['day', 'night']) {
        const w = whyAt(s, id, time);
        assert.ok(w.reasons.length >= 1 && w.reasons.length <= WHY.reasons, `${id} ${time}`);
        assert.doesNotMatch(`${w.title} ${textOf(w)} ${w.notableNote ?? ''}`, /undefined|NaN|null/, `${id} ${time}: ${textOf(w)}`);
        assert.ok(w.reasons.every((r) => r.text));
        assert.ok(w.notable.length <= WHY.notable);
      }
    }
  }
});

test('day animals are never notable at night, nor night animals by day', () => {
  for (const id of ids) {
    assert.ok(taxa(whyAt(warmDry, id, 'night')).every((sp) => sp.group !== 'dusk'), id);
    assert.ok(taxa(whyAt(warmDry, id, 'day')).every((sp) => sp.group === 'dusk'), id);
  }
});

test('the habitat line names only what is measured along the route', () => {
  const route = (habitatMix, stops = []) => ({ options: [{ id: 'a', pick: 'main', habitatMix, stops: stops.map((kind) => ({ kind })) }] });
  const check = (x) => ({ options: [{ id: 'a', freshM: 0, tidalM: 0, sandstonePct: 0, habitatNear: {}, ...x }] });
  assert.equal(groundText('frogs', route({ 'woodland-ridge': 99 }, ['crossing']), check({})), 'Nearly all woodland, with a creek crossing');
  assert.equal(groundText('frogs', route({ 'woodland-ridge': 60 }), check({})), 'Mostly woodland');
  assert.equal(groundText('snakes', route({ 'woodland-ridge': 60, 'heath-rock': 30 }, ['rock', 'rock', 'crossing']), check({})), 'Woodland and rocky heath, with 2 rock walls');
  assert.equal(groundText('snakes', null, null), 'Bush');
});

test('one weather line never says a group is both helped and held back while another group is', () => {
  for (const id of ids) {
    const w = whyAt(wetCool, id, 'night');
    const rain = w.reasons.find((r) => r.good && /suits frogs/.test(r.text));
    const cool = w.reasons.find((r) => !r.good && /cooler than/.test(r.text));
    if (rain && cool && /snakes|geckos/.test(cool.text)) assert.doesNotMatch(cool.text, /frogs/, id);
  }
});

test('the weather reason follows the weather', () => {
  const temps = (s) => ids.map((id) => whyAt(s, id, 'night').reasons.find((r) => r.id === 'tempWindow')).filter(Boolean);
  assert.ok(temps(warmDry).length && temps(warmDry).every((r) => r.good && r.text.includes('26\u00b0C')));
  assert.ok(temps(coldNight).length && temps(coldNight).every((r) => !r.good && r.text.includes('12\u00b0C')));
  assert.ok(ids.some((id) => /29 mm of rain in the last 3 days suits frogs/.test(textOf(whyAt(wetCool, id, 'night')))));
});

test('a night over a safety limit leads with it, and gives chances for a good night', () => {
  const w = whyAt(gusty, ids[0], 'night');
  assert.equal(w.title, 'Why not tonight');
  assert.match(w.reasons[0].text, /^Gusts up to 55 km\/h/);
  assert.equal(w.reasons[0].good, false);
  if (w.notable.length) assert.match(w.notableTitle, /good night/);
});

test('reasons and species follow the filter', () => {
  for (const id of ids) {
    const snakes = whyAt(warmDry, id, 'night', { group: 'snakes' });
    assert.match(snakes.title, /snakes$/);
    assert.ok(taxa(snakes).every((sp) => sp.taxon === 'snake'), id);
    assert.doesNotMatch(textOf(snakes), /frogs|geckos|to search/, id);
  }
  const has = ids.find((id) => warmDry.rows.get(id).score.groups.frogs?.species.some((s) => s.speciesId === 'red-crowned-toadlet'));
  const one = whyAt(warmDry, has, 'night', { speciesId: 'red-crowned-toadlet' });
  assert.match(one.title, /Red-crowned Toadlet$/);
  assert.match(textOf(one), /Red-crowned Toadlet/);
  assert.equal(one.notable.length, 0);
});

test('a species that lives nowhere at the spot says so', () => {
  const id = ids.find((x) => !Object.values(warmDry.rows.get(x).score.groups).some((g) => g.species.some((s) => s.speciesId === 'land-mullet')));
  const w = whyAt(warmDry, id, 'day', { speciesId: 'land-mullet' });
  assert.equal(w.weak, true);
  assert.match(textOf(w), /does not suit the Land Mullet/);
});

test('a far spot can lose points for the drive, a near one never does', () => {
  const trips = (km) => ids.map((id) => whyAt(warmDry, id, 'night', {}, km).reasons.find((r) => r.id === 'trip')).filter(Boolean);
  // Deep inside a locked gate the walk in costs more than the drive, and says so.
  assert.ok(trips(60).length && trips(60).every((r) => !r.good && /^60 km away|^\d+(\.\d)? km walk in each way once the gate locks/.test(r.text)));
  assert.ok(trips(60).some((r) => /^60 km away/.test(r.text)));
  assert.ok(trips(3).every((r) => r.good || /walk in/.test(r.text)));
});

test('notable means exciting, not everyday', () => {
  const profile = (id) => data['activity-profiles'].find((p) => p.id === id);
  const is = (id) => isNotable(speciesById.get(id), profile(id));
  for (const id of ['diamond-python', 'giant-burrowing-frog', 'lace-monitor', 'broad-tailed-gecko', 'eastern-blue-tongue']) assert.ok(is(id), id);
  for (const id of ['common-eastern-froglet', 'perons-tree-frog', 'leaf-green-tree-frog', 'water-dragon', 'asian-house-gecko', 'dark-flecked-garden-skink', 'cane-toad', 'blackish-blind-snake']) assert.ok(!is(id), id);
});

test('every weather input the scores use has words', () => {
  const models = data['scoring-model'].flatMap((g) => [...g.factors, ...(g.guilds ?? []).flatMap((x) => x.factors)]);
  for (const input of new Set(models.map((f) => f.input))) {
    if (input === 'dayPart') continue;
    for (const good of [true, false]) assert.ok(weatherText({ input, value: 12 }, 'frogs', good), input);
  }
});
