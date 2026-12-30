// The phone owner's iNaturalist history worked through. All sightings, tracks
// and places here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIND_WX_KEY, addFinds, coarse, fillFindWeather, findSummary, placedFinds, spotOf } from '../../src/inat-finds.js';
import { fitOf } from '../../src/walk-conditions.js';

const DAY = '2026-01-10';
/** Hourly UTC weather whose temperature is the hour's place in the list. */
function om() {
  const time = []; const days = [];
  for (let d = 0; d < 14; d++) {
    const day = new Date(Date.parse('2025-12-31T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
    days.push(day);
    for (let h = 0; h < 24; h++) time.push(`${day}T${String(h).padStart(2, '0')}:00`);
  }
  const all = (v) => time.map(() => v);
  return { utc_offset_seconds: 0, hourly: { time, temperature_2m: time.map((_, i) => i), relative_humidity_2m: all(80), precipitation: all(0.5), wind_speed_10m: all(5), wind_gusts_10m: all(10), cloud_cover: all(0), weather_code: all(1) }, daily: { time: days, temperature_2m_min: days.map(() => 15), sunset: days.map((d) => `${d}T09:05`) } };
}
const ob = (id, at, extra = {}) => ({ id, on: at.slice(0, 10), at, lat: -33.51234, lng: 151.51234, acc: 5, hidden: false, taxon: { id: 7, up: [] }, ...extra });
const memory = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const withObs = (obs) => memory({ 'hf.inatUser.v1': 'someone', 'hf.inatFinds.v1': JSON.stringify({ user: 'someone', obs }) });
const byTaxon = new Map([[7, 'x']]);

test('weather is for the hour of the sighting, asked for at a rounded place, once', async () => {
  const night = ob(1, `${DAY}T21:40:00+11:00`);
  const day = ob(2, `${DAY}T12:10:00+11:00`);
  const early = ob(3, '2026-01-11T07:40:00+11:00');
  const store = withObs([night, day, early]);
  const asked = [];
  const o = { today: '2026-01-20', store, now: Date.parse('2026-01-20T00:00:00Z'), fetcher: async (u) => { asked.push(new URL(u)); return { ok: true, status: 200, json: async () => om() }; } };
  assert.deepEqual(await fillFindWeather([night, day, early], o), { done: 3, left: 0 });
  assert.equal(asked.length, 1, 'same place and UTC date share a request');
  assert.equal(asked[0].searchParams.get('latitude'), '-33.510');
  const got = placedFinds({ speciesByTaxon: byTaxon, store });
  const at = (id) => got.find((f) => f.id === id);
  assert.equal(at(1).wx.tempWindow, om().hourly.time.indexOf('2026-01-10T10:00'));
  assert.equal(at(1).wx.rain72, 36);
  assert.equal(at(1).day, false);
  assert.equal(at(1).wx.dayMax, om().hourly.time.indexOf('2026-01-10T09:00'), 'the hottest hour of the day before that night');
  assert.equal(at(1).wx.dayPart, 1);
  assert.ok(at(2).wx.dayPart > 0.3 && at(2).wx.dayPart < 0.6);
  assert.equal(at(3).wx.dayMax, om().hourly.time.indexOf('2026-01-11T09:00'));
  assert.equal(at(2).day, true);
  assert.equal(at(3).day, true);
  await fillFindWeather([night, day, early], o);
  assert.equal(asked.length, 1, 'kept on the phone');
});

test('a hidden position is rounded further; a busy weather service stops the run and loses nothing', async () => {
  assert.deepEqual(coarse(ob(1, DAY, { hidden: true })), { lat: -33.5, lng: 151.5 });
  let n = 0;
  const obs = Array.from({ length: 30 }, (_, i) => ob(i, `2026-01-${String((i % 9) + 1).padStart(2, '0')}T21:00:00+11:00`, { lat: -33 - i / 10 }));
  const store = memory();
  const got = await fillFindWeather(obs, { today: '2026-01-20', store, fetcher: async () => { n++; return { ok: false, status: 429 }; } });
  assert.ok(n <= 4);
  assert.deepEqual(got, { done: 0, left: 30 });
  assert.equal(store.getItem(FIND_WX_KEY), '{}');
});

test('a sighting is placed only when one spot is clearly nearest', () => {
  const line = (dLat) => [[-33.5 + dLat, 151.5], [-33.5 + dLat, 151.53]];
  const o = ob(1, DAY, { lat: -33.5, lng: 151.51 });
  assert.equal(spotOf(o, [{ id: 'a', paths: [line(0.0005)] }, { id: 'b', paths: [line(0.01)] }]).id, 'a');
  assert.deepEqual(spotOf(o, [{ id: 'a', paths: [line(0.0005)] }, { id: 'b', paths: [line(-0.001)] }]).near, ['a', 'b']);
  assert.equal(spotOf(o, [{ id: 'a', paths: [line(0.01)] }]), null);
  assert.equal(spotOf({ ...o, hidden: true }, [{ id: 'a', paths: [line(0)] }]), null);
  assert.equal(spotOf({ ...o, acc: 2000 }, [{ id: 'a', paths: [line(0)] }]), null);
  assert.equal(spotOf(o, [{ id: 'a', paths: [] }]), null);
});

test('a find made on a logged walk belongs to that walk; others stand alone and repeats merge', () => {
  const loc = { lat: -33.512, lng: 151.512 };
  const log = { id: 'w', date: DAY, spotId: 's', found: [] };
  const store = withObs([ob(1, `${DAY}T21:40:00+11:00`), ob(2, `${DAY}T21:55:00+11:00`), ob(3, '2026-01-05T21:00:00+11:00'), ob(4, '2026-01-05T21:20:00+11:00'), ob(5, '2026-01-02')].map((o) => (o.id === 5 ? { ...o, at: null } : o)));
  store.setItem(FIND_WX_KEY, JSON.stringify(Object.fromEntries([1, 2, 3, 4].map((id) => { const at = { 1: `${DAY}T21:40:00+11:00`, 2: `${DAY}T21:55:00+11:00`, 3: '2026-01-05T21:00:00+11:00', 4: '2026-01-05T21:20:00+11:00' }[id]; return [`${id}|${at}|-33.51|151.51`, { tempWindow: 20 + id, rain72: 3, day: false, settled: true }]; }))));
  const finds = placedFinds({ speciesByTaxon: byTaxon, store, walks: [{ log, loc, trails: [] }] });
  assert.equal(finds.length, 3);
  assert.deepEqual(findSummary(finds), { total: 3, weather: 2, spot: 0, walk: 1 });
  const rows = [{ id: 'w', wx: { tempWindow: 10, rain72: 0 }, v: 0.1, fit: 'wrong', how: null, lives: false, timed: false }];
  const all = addFinds(rows, finds, { speciesId: 'x', inputs: ['tempWindow', 'rain72'], valueAt: () => 0.9, fitOf });
  assert.equal(all.rows[0].how, 'seen');
  assert.equal(all.rows[0].fit, 'right');
  assert.ok([21, 22].includes(all.rows[0].wx.tempWindow), 'no times on the walk: the find gives the hour');
  assert.equal(all.finds.length, 1);
  assert.equal(all.noTime, 1);
  const timed = addFinds([{ ...rows[0], timed: true }], finds, { speciesId: 'x', inputs: ['tempWindow', 'rain72'], valueAt: () => 0.9, fitOf });
  assert.equal(timed.rows[0].wx.tempWindow, 10, 'a timed walk keeps its own hours');
});

test('To assign: unclear sightings are listed once, a pick settles them everywhere, undo brings them back', async () => {
  const { assign, toAssign } = await import('../../src/inat-assign.js');
  const { readWalkOf } = await import('../../src/inat-walks.js');
  // Two walks the same night the same distance away: neither is certain.
  const at = `${DAY}T21:40:00+11:00`;
  const walks = ['w1', 'w2'].map((id, i) => ({ log: { id, date: DAY, spotId: `s${i}`, found: [] }, loc: { lat: -33.51234 + (i ? 0.005 : -0.005), lng: 151.51234 }, trails: [] }));
  const near = (d) => [[[-33.3 + d, 151.5], [-33.3 + d, 151.53]]];
  const spots = [{ id: 's0', paths: near(0.0004) }, { id: 's9', paths: near(-0.0004) }];
  const store = withObs([ob(1, at), ob(2, at), ob(3, '2026-01-03T12:00:00+11:00', { lat: -33.3, lng: 151.51 }), ob(4, '2026-01-02T12:00:00+11:00', { lat: -32, lng: 150 })]);
  const list = () => toAssign(placedFinds({ speciesByTaxon: byTaxon, store, walks, spots }), [{ id: 1, name: 'dup', at, walks: ['w1', 'w2'] }, { id: 50, name: 'Bandicoot', at, walks: ['w1', 'w2'] }], { name: () => 'X', spotOfWalk: (id) => walks.find((w) => w.log.id === id).log.spotId });
  const rows = list();
  assert.deepEqual(rows.map((r) => r.ids).sort((a, b) => a[0] - b[0]), [[1, 2], [3], [50]]);
  assert.deepEqual(rows.find((r) => r.ids[0] === 3).spots.sort(), ['s0', 's9']);
  assign([1, 2], { walk: 'w2' }, store);
  assert.deepEqual(readWalkOf(store), { 1: 'w2', 2: 'w2' });
  assert.equal(placedFinds({ speciesByTaxon: byTaxon, store, walks, spots }).find((f) => f.id === 1).walkId, 'w2');
  assign([3], { spot: 's9' }, store);
  assert.equal(placedFinds({ speciesByTaxon: byTaxon, store, walks, spots }).find((f) => f.id === 3).spot.id, 's9');
  assert.ok(!list().some((r) => r.ids[0] === 3));
  assign([3], { undo: true }, store);
  assert.ok(list().some((r) => r.ids[0] === 3));
  assign([3], {}, store);
  assert.ok(!list().some((r) => r.ids[0] === 3));
});
