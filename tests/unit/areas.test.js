// The app starts with a short list of every spot and loads the rest by area
// (src/areas.js). Nothing a person sees may differ from loading it all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AREA_SETS, INDEX, areaFile, createAreas, startLists } from '../../src/areas.js';
import { DATASETS, buildSchema, kmBetween } from '../../src/data.js';
import { localRecords } from '../../src/frogid-records.js';
import { lightSchema } from '../../src/route-lines.js';
import { createScorer } from '../../src/scores.js';
import { areaUrl, gridKey } from '../../src/scoring/forecast.js';
import { standIns } from '../../src/scoring/scale.js';
import { PARK_SPECIES, foundHere } from '../../src/found-here.js';
import { SEARCH_FILE, animalLine, buildSpotIndex, findSpots, readMore } from '../../src/spot-search.js';
import { byArea } from '../../scripts/forecast/by-area.mjs';
import { syncAreas } from '../../scripts/records/areas.mjs';
import { sync } from '../../scripts/records/sync.mjs';
import { fakeForecastBody } from '../e2e/fake-forecast.js';

sync();
syncAreas();
const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const common = read('schemas/common.json');
const schemas = Object.fromEntries(DATASETS.map((d) => [d, buildSchema(read(`schemas/${d}.schema.json`), common)]));
schemas.routes = lightSchema(schemas.routes);
const listOf = (d) => read(`data/${d === 'routes' ? 'routes-light' : d}.json`)[schemas[d].file.key];
/** A phone's data: everything at once, as it was, or by area. */
const whole = () => Object.fromEntries(DATASETS.map((d) => [d, listOf(d)]));
function phone(opts = {}) {
  const data = { ...Object.fromEntries(DATASETS.filter((d) => !AREA_SETS.includes(d)).map((d) => [d, listOf(d)])), ...startLists(read(INDEX)) };
  const issues = [];
  const areas = createAreas({ data, schemas, get: async (url) => read(url), onIssues: (i) => issues.push(...i), ...opts });
  return { data, areas, issues };
}
const SYDNEY = { lat: -33.72, lng: 151.11 };
const FAR = { lat: -16.9, lng: 145.7 };

test('the areas together hold every record, once for each area it belongs in', () => {
  const index = read(INDEX);
  const got = Object.fromEntries(AREA_SETS.map((s) => [s, new Map()]));
  for (const { id } of index.regions) for (const s of AREA_SETS) for (const x of read(areaFile(id))[s]) got[s].set(x.id, x);
  const used = { access: new Set(), subareas: new Set() };
  for (const s of listOf('spots')) { used.access.add(s.accessId); used.subareas.add(s.subareaId); }
  for (const s of AREA_SETS) assert.deepEqual([...got[s]].sort(([a], [b]) => (a < b ? -1 : 1)), listOf(s).filter((x) => !used[s] || used[s].has(x.id)).map((x) => [x.id, x]).sort(([a], [b]) => (a < b ? -1 : 1)), s);
});

test('an area with no scale of its own brings the one it borrows', () => {
  const borrowed = standIns(listOf('score-scale'), listOf('regional-profiles'));
  assert.ok(borrowed.size > 0);
  for (const [id, record] of borrowed) assert.deepEqual(read(areaFile(id))['score-scale'], [record], id);
});

test('a spot stays the same object when its area arrives, and is then complete', async () => {
  const { data, areas, issues } = phone();
  const near = areas.needed({ origin: SYDNEY, radiusKm: 30 });
  assert.ok(near.includes('sydney') && near.length < 8, near.join());
  const before = data.spots.find((s) => s.light.area === 'sydney');
  const joined = [];
  areas.onJoin((a) => joined.push(a.id));
  assert.equal(areas.bring(['sydney']) instanceof Promise, true);
  await areas.bring(near);
  assert.deepEqual(joined.sort(), [...near].sort());
  const after = data.spots.find((s) => s.id === before.id);
  assert.equal(after, before);
  assert.deepEqual(after, listOf('spots').find((s) => s.id === before.id));
  assert.equal(data.spots.length, listOf('spots').length);
  assert.deepEqual(issues, []);
});

test('an area that cannot be fetched is asked for again later, or at once when signal is back', async () => {
  let time = 0;
  let signal = false;
  const { areas } = phone({ now: () => time, get: async (url) => { if (!signal) throw new Error('no signal'); return read(url); } });
  assert.deepEqual(await areas.bring(['sydney']), []);
  assert.deepEqual(areas.waiting(['sydney']), []);
  assert.deepEqual(areas.lost(['sydney']), ['sydney']);
  time += 60000;
  assert.deepEqual(areas.waiting(['sydney']), ['sydney']);
  await areas.bring(['sydney']);
  areas.forget();
  signal = true;
  assert.deepEqual(await areas.bring(['sydney']), ['sydney']);
});

const now = Date.now();
/** The shared forecast as published, with different made-up weather at each spot. */
function feedFor(spots) {
  const places = {};
  let one;
  for (const s of spots) {
    const key = gridKey(s.location.lat, s.location.lng);
    const [latitude, longitude] = key.split(',');
    one = JSON.parse(fakeForecastBody(`https://x/?latitude=${latitude}&longitude=${longitude}`));
    const { time: _h, ...h } = one.hourly;
    const { time: _d, ...d } = one.daily;
    places[key] = { o: one.utc_offset_seconds, e: 100, h, d };
  }
  return { asOf: new Date(now).toISOString(), everyH: 6, timezone: 'Australia/Sydney', hourlyTime: one.hourly.time, dailyTime: one.daily.time, places };
}

test('scores by area are the same as with every spot loaded, at home and on a trip', async () => {
  const all = whole();
  const feed = feedFor(all.spots);
  const parts = byArea(feed, all.spots, all['regional-profiles']);
  const url = 'https://feed.example/forecast.json';
  const asked = [];
  const make = (data) => createScorer(data, { storage: null, sharedUrl: url, now: () => now, fetcher: async (u) => {
    asked.push(u);
    if (u === url) return { ok: true, json: async () => feed };
    const part = [...parts].find(([id]) => areaUrl(url, id) === u)?.[1];
    return part ? { ok: true, json: async () => part } : { ok: false, status: 404 };
  } });
  // One phone after the other: the colours' settings are the app's, not a scorer's.
  const visits = [[SYDNEY, 30], [FAR, 100]];
  const seen = async (scorer, origin, radiusKm) => {
    scorer.setPlace(origin);
    await scorer.whenAll();
    const near = all.spots.filter((s) => kmBetween(origin, s.location) <= radiusKm);
    assert.ok(near.length > 5);
    return near.map((s) => [s.id, scorer.rows.get(s.id)?.score, ...['night', 'day'].map((part) => scorer.site(s.id, kmBetween(origin, s.location), part))]);
  };
  const full = make(all);
  const expected = [];
  for (const v of visits) expected.push(await seen(full, ...v));
  const { data, areas } = phone();
  await areas.bring(areas.needed({ origin: SYDNEY, radiusKm: 30 }));
  const part = make(data);
  for (const [i, [origin, radiusKm]] of visits.entries()) {
    await areas.bring(areas.needed({ origin, radiusKm }));
    await part.grow();
    const got = await seen(part, origin, radiusKm);
    for (const [n, want] of expected[i].entries()) {
      assert.ok(want[1], `${want[0]} has a score`);
      assert.deepEqual(got[n], want, want[0]);
    }
  }
  assert.ok(asked.some((u) => u.includes('/areas/')), 'weather by area');
  assert.ok(part.rows.size < full.rows.size / 2, 'only the spots in reach were scored');
});

test('the species number for a spot is how many animals its page lists', () => {
  const all = whole();
  const { data } = phone();
  const local = localRecords(all);
  const speciesById = new Map(all.species.map((s) => [s.id, s]));
  const scorer = createScorer(all, { storage: null, sharedUrl: null });
  const park = read(PARK_SPECIES);
  assert.equal(data.speciesCounts.spots.size, all.spots.length);
  for (const spot of all.spots.filter((_, i) => i % 25 === 0)) {
    const f = foundHere({ spot, record: local.get(spot.id) ?? null, speciesById, park, suited: scorer.suitedAt(spot) });
    assert.equal(data.speciesCounts.spots.get(spot.id), f.recorded + f.expected.length + f.threatened.length, spot.id);
  }
  for (const n of data.speciesCounts.spots.values()) assert.ok(n > 0);
  for (const r of all['explore-regions']) assert.ok(data.speciesCounts.regions.get(r.id) >= r.counts.total, r.id);
});

test('search finds the same spots for the same reasons with only the short list', () => {
  const all = whole();
  const a = buildSpotIndex(all, { records: localRecords(all), park: read(PARK_SPECIES) });
  const { data } = phone();
  const b = buildSpotIndex(data, { more: readMore(read(SEARCH_FILE)) });
  const answers = (index, q) => findSpots(index, q, (s) => kmBetween(SYDNEY, s.location)).map((h) => [h.spot.id, h.animals.map((x) => [x.name, animalLine(x)])]);
  for (const q of ['death adder west head', 'green tree frog', 'lesueurs', 'frogs in victoria', 'python daintree', 'heath', 'car park', 'blue mountains', 'goanna act', 'creek']) assert.deepEqual(answers(b, q), answers(a, q), q);
  // With no signal for the rest, names and places still work.
  assert.ok(answers(buildSpotIndex(data), 'daintree').length > 0);
});
