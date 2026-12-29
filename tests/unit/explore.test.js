import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { bestMonths, dotsAt, noticesFor, placesIn, seasonOf, sortRegions, spotsByRegion } from '../../src/explore-core.js';
import { season } from '../../scripts/explore/counts.mjs';
import { readJson } from './helpers.js';

const { regions } = readJson('data/explore-regions.json');
const { spots } = readJson('data/spots.json');
const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));

test('every region has several checked spots, never one walk', () => {
  const found = spotsByRegion(regions, spots);
  for (const r of regions) assert.ok(found.get(r.id).length >= 3, `${r.id} has ${found.get(r.id).length}`);
});

test('regions are counted, and what they show is recorded there', () => {
  for (const r of regions) {
    assert.ok(r.counts && r.season && r.countsChecked, `${r.id}: run scripts/explore/counts.mjs`);
    assert.equal(r.counts.total, r.counts.frogs + r.counts.snakes + r.counts.lizards + r.counts.turtles, r.id);
    assert.equal(Math.max(...r.season), 1, r.id);
    for (const id of r.speciesFound) assert.ok(species.has(id), `${r.id}: ${id}`);
    for (const id of r.notable) assert.ok(r.speciesFound.includes(id), `${r.id}: ${id} is not recorded there`);
  }
});

test('photos are on disk, small enough for a phone, and none is left over', () => {
  const used = regions.flatMap((r) => r.photos.map((p) => p.file));
  assert.equal(new Set(used).size, used.length, 'a photo is used twice');
  for (const f of used) {
    assert.ok(existsSync(`data/explore/${f}`), f);
    assert.ok(statSync(`data/explore/${f}`).size < 260_000, `${f} is too big`);
  }
  assert.deepEqual(readdirSync('data/explore').sort(), used.sort());
});

const spot = (id, lat, lng) => ({ id, location: { lat, lng } });
const region = (id, lat, lng, radiusKm, more = {}) => ({ id, country: 'Australia', state: 'NSW', centre: { lat, lng }, radiusKm, ...more });

test('a spot goes to one region only, the nearest for its size, or none', () => {
  const found = spotsByRegion([region('big', -30, 150, 100), region('small', -30, 150.8, 30)], [spot('a', -30, 150.75), spot('b', -30, 150.1), spot('c', -35, 150)]);
  assert.deepEqual([...found].map(([id, list]) => [id, list.map((s) => s.id)]), [['big', ['b']], ['small', ['a']]]);
});

test('best months read across the new year', () => {
  assert.equal(bestMonths([1, 0.9, 0.5, 0.2, 0, 0, 0, 0.1, 0.3, 0.6, 0.8, 0.9]), 'November to February');
  assert.equal(bestMonths([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]), 'July');
  assert.equal(bestMonths(Array(12).fill(1)), 'All year');
  assert.equal(seasonOf(0.5).id, 'good');
  assert.equal(seasonOf(0).id, 'quiet');
});

test('places: states at home, countries overseas', () => {
  assert.deepEqual(placesIn([{ country: 'Peru', state: 'Loreto' }, { country: 'Australia', state: 'QLD' }, { country: 'Australia', state: 'NSW' }]), ['NSW', 'QLD', 'Peru']);
});

test('sorting: best now then nearest, nearest, most species', () => {
  const row = (id, now, km, total) => ({ km, region: { id, season: Array(12).fill(now), counts: { total } } });
  const rows = [row('far-best', 1, 300, 50), row('near-slow', 0.3, 20, 60), row('near-best', 0.85, 90, 40)];
  const ids = (sort) => sortRegions(rows, sort, 0).map((r) => r.region.id);
  assert.deepEqual(ids('season'), ['near-best', 'far-best', 'near-slow']);
  assert.deepEqual(ids('near'), ['near-slow', 'near-best', 'far-best']);
  assert.deepEqual(ids('species'), ['near-slow', 'far-best', 'near-best']);
});

test('season follows the share of records, and a quiet region leans on its state', () => {
  const all = Array(12).fill(10000);
  const busy = { found: [900, 700, 400, 200, 100, 50, 50, 100, 300, 500, 700, 800], all };
  assert.equal(season(busy)[0], 1);
  assert.ok(season(busy)[5] < 0.2);
  // Twice as many people out in June is not twice as good a June.
  const crowd = season({ found: busy.found.map((n, i) => (i === 5 ? n * 2 : n)), all: all.map((n, i) => (i === 5 ? n * 2 : n)) });
  assert.ok(Math.abs(crowd[5] - season(busy)[5]) < 0.02);
  // A handful of winter records must not make winter the best time.
  const quiet = { found: [2, 1, 1, 1, 0, 0, 3, 0, 1, 1, 2, 2], all: Array(12).fill(60) };
  const alone = season(quiet, [quiet, busy]);
  assert.equal(alone.indexOf(1), 0);
  assert.ok(alone[6] < 0.25);
});

test('a closed spot is counted as shut and its notice shows once', () => {
  const a = { park: 'Made-up Park', title: 'Track closed' };
  const { shut, notices } = noticesFor([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Map([['a', { status: 'closed', alerts: [a] }], ['b', { status: 'alert', alerts: [a] }]]));
  assert.equal(shut, 1);
  assert.deepEqual(notices, [a]);
});

test('a tap on the region map means the nearest dot, or asks when dots sit together', () => {
  const dots = [{ x: 0, y: 0, spot: 'a' }, { x: 6, y: 0, spot: 'b' }, { x: 60, y: 0, spot: 'c' }];
  assert.deepEqual(dotsAt({ x: 1, y: 0 }, dots), ['a', 'b']);
  assert.deepEqual(dotsAt({ x: 45, y: 0 }, dots), ['c']); // beside the dot still counts
  assert.deepEqual(dotsAt({ x: 24, y: 0 }, dots), ['b', 'a']);
  assert.deepEqual(dotsAt({ x: 0, y: 40 }, dots), []);
});
