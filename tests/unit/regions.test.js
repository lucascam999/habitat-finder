// Fair in any climate: regional rarity, season and temperature shift.
// Regions, climates and species here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionFor, climateShift, shiftCurve, shiftModel, profilesIn, regionalContext, CLIMATE_TRACKING, MAX_SHIFT } from '../../src/scoring/regions.js';
import { curve } from '../../src/scoring/model.js';
import { readJson } from './helpers.js';

const flat = (t) => new Array(12).fill(t);
const ref = { id: 'home', reference: true, centre: { lat: -30, lng: 150 }, radiusKm: 50, climate: { evening: flat(20), dailyMin: flat(15) } };
const cool = { id: 'hills', centre: { lat: -30, lng: 149 }, radiusKm: 30, climate: { evening: flat(14), dailyMin: flat(9) }, species: [{ id: 'frog-a', records: 300, share: 0.2, season: [1, 1, 1, 0.5, 0.2, 0.1, 0.1, 0.2, 0.5, 1, 1, 1] }] };
const regions = [ref, cool];

test('a place takes the region whose circle holds it, else the reference', () => {
  assert.equal(regionFor({ lat: -30, lng: 149.05 }, regions).id, 'hills');
  assert.equal(regionFor({ lat: -30, lng: 150.1 }, regions).id, 'home');
  assert.equal(regionFor({ lat: -40, lng: 140 }, regions).id, 'home');
  // In a gap between circles it is the region whose edge is nearest, up to 30 km.
  const gap = [{ id: 'home', reference: true, centre: { lat: -34, lng: 151 }, radiusKm: 50 }, { id: 'north', centre: { lat: -16, lng: 145 }, radiusKm: 30 }];
  assert.equal(regionFor({ lat: -16.4, lng: 145 }, gap).id, 'north');
  assert.equal(regionFor({ lat: -17, lng: 145 }, gap).id, 'home');
  assert.equal(regionFor({ lat: -40, lng: 140 }, [cool]), null);
});

test('a cooler region shifts by the share of the gap animals track (Sunday et al. 2014)', () => {
  const s = climateShift(cool, ref, '2026-12-26');
  assert.equal(s.temp, Math.round(CLIMATE_TRACKING * 6 * 10) / 10);
  assert.equal(s.warmth, Math.round(CLIMATE_TRACKING * 6 * 10) / 10);
  assert.deepEqual(climateShift(ref, ref, '2026-12-26'), { temp: 0, warmth: 0 });
  assert.deepEqual(climateShift({ ...cool, climate: undefined }, ref, '2026-12-26'), { temp: 0, warmth: 0 });
  const far = { ...cool, climate: { evening: flat(0), dailyMin: flat(-5) } };
  assert.equal(climateShift(far, ref, '2026-12-26').temp, MAX_SHIFT);
});

test('only the cool side of a curve moves: the peak and hot side stay', () => {
  const pts = [[10, 0.05], [16, 0.1], [25, 1], [30, 1], [33, 0.8]];
  const moved = shiftCurve(pts, 4);
  assert.deepEqual(moved, [[6, 0.05], [12, 0.1], [25, 1], [30, 1], [33, 0.8]]);
  // A 12 C hills night scores as a 16 C home night; a hot night is the same.
  assert.equal(curve(moved, 12), curve(pts, 16));
  assert.equal(curve(moved, 33), curve(pts, 33));
  // A warmer place: points move up but never past the peak.
  const warm = shiftCurve(pts, -12);
  for (let i = 1; i < warm.length; i++) assert.ok(warm[i][0] > warm[i - 1][0]);
  assert.equal(shiftCurve(pts, 0), pts);
});

test('shifted models carry the shift on temperature factors and guilds only', () => {
  const gm = { id: 'frogs', factors: [{ key: 'temp', input: 'tempWindow', points: [[10, 0.2], [25, 1]] }, { key: 'rain72', input: 'rain72', points: [[0, 0.5], [10, 1]] }, { key: 'warmth', input: 'meanMin10', points: [[6, 0.5], [13, 1]] }], guilds: [{ id: 'g', species: ['frog-a'], factors: [{ key: 'temp', input: 'tempWindow', points: [[12, 0.3], [20, 1]] }] }] };
  const m = shiftModel(gm, { temp: 3, warmth: 2 });
  assert.deepEqual(m.factors[0].points, [[7, 0.2], [25, 1]]);
  assert.equal(m.factors[1], gm.factors[1]);
  assert.deepEqual(m.factors[2].points, [[4, 0.5], [13, 1]]);
  assert.deepEqual(m.guilds[0].factors[0].points, [[9, 0.3], [20, 1]]);
  assert.equal(shiftModel(gm, { temp: 0, warmth: 0 }), gm);
});

test('a region lays its own rarity and season over the base profiles', () => {
  const base = new Map([['frog-a', { id: 'frog-a', share: 0.0001, season: flat(1), p2: 0.4 }], ['frog-b', { id: 'frog-b', share: 0.1, season: flat(1), p2: 0.4 }]]);
  const p = profilesIn(cool, base);
  assert.equal(p.get('frog-a').share, 0.2);
  assert.equal(p.get('frog-a').season[5], 0.1);
  assert.equal(p.get('frog-a').p2, 0.4);
  assert.equal(p.get('frog-b'), base.get('frog-b'));
  assert.equal(profilesIn(ref, base), base);
});

test('the reference region changes nothing (Sydney scores hold)', () => {
  const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
  const base = new Map(readJson('data/activity-profiles.json').profiles.map((p) => [p.id, p]));
  const file = readJson('data/regional-profiles.json').regions;
  const ctx = regionalContext(file, base, groupModels);
  const sydney = ctx.regionOf({ lat: -33.72, lng: 151.12 });
  assert.equal(sydney.id, 'sydney');
  assert.equal(ctx.profilesFor(sydney), base);
  for (const [id, gm] of ctx.modelsFor(sydney, '2026-12-26')) assert.equal(gm, groupModels.get(id));
});

test('every region in the file has normals, and mountains are cooler than Sydney', () => {
  const file = readJson('data/regional-profiles.json').regions;
  const syd = file.find((r) => r.reference);
  for (const r of file) assert.ok(r.climate, `${r.id} has no climate`);
  for (const id of ['blue-mountains', 'kanangra', 'southern-highlands']) {
    const r = file.find((x) => x.id === id);
    assert.ok(r.climate.evening[0] < syd.climate.evening[0] - 2, `${id} not cooler in January`);
  }
});

test('Intel: seasons and condition curves follow the start point region', async () => {
  const { seasonStage } = await import('../../src/peaking.js');
  const groupModels = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
  const base = new Map(readJson('data/activity-profiles.json').profiles.map((p) => [p.id, p]));
  const ctx = regionalContext(readJson('data/regional-profiles.json').regions, base, groupModels);
  const mountains = ctx.regionOf({ lat: -33.5, lng: 150.38 });
  assert.equal(mountains.id, 'blue-mountains');
  const frog = ctx.profilesFor(mountains).get('blue-mountains-tree-frog');
  // Thin in Sydney's records, plenty in the mountains: its own curve there.
  assert.equal(seasonStage(base.get('blue-mountains-tree-frog'), 10).borrowed, true);
  assert.equal(seasonStage(frog, 10).borrowed, false);
  const temp = (m) => m.get('frogs').factors.find((f) => f.input === 'tempWindow').points[0][0];
  assert.ok(temp(ctx.modelsFor(mountains, '2026-12-26')) < temp(groupModels));
});
