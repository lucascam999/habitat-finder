import test from 'node:test';
import assert from 'node:assert/strict';
import { km, ringCells, samplePaths, groupTrails, looseEnds, inGeometry, tileOf, habitatMix, score, slug, pickSpread } from '../../scripts/candidates/lib.mjs';

// Made-up geometry for tests only, not real tracks.
const home = { lat: -33.7, lng: 151.1 };

test('ring cells cover the ring and skip the scanned middle', () => {
  const all = ringCells(home, 0, 10, 4);
  const ring = ringCells(home, 10, 20, 4);
  assert.ok(all.length > 0 && ring.length > all.length);
  const centre = ring.some((c) => home.lat >= c.south && home.lat <= c.north && home.lng >= c.west && home.lng <= c.east);
  assert.equal(centre, false);
});

test('samples fall about every 200 m along a path', () => {
  const p = [[151.1, -33.7], [151.1, -33.709]]; // about 1 km north to south
  const s = samplePaths([p], 200);
  assert.ok(s.length >= 5 && s.length <= 7, String(s.length));
  assert.ok(km(s[0], s[1]) > 0.18 && km(s[0], s[1]) < 0.22);
});

test('same-named tracks join only when they touch', () => {
  const segs = [
    { name: 'TEST', type: 'TRAIL', fh: 8, paths: [[[151.1, -33.7], [151.1, -33.705]]] },
    { name: 'TEST', type: 'TRAIL', fh: 8, paths: [[[151.1, -33.705], [151.1, -33.71]]] },
    { name: 'TEST', type: 'TRAIL', fh: 8, paths: [[[151.3, -33.7], [151.3, -33.71]]] },
    { name: null, type: null, fh: 9, paths: [[[151.2, -33.7], [151.2, -33.71]]] }
  ];
  const t = groupTrails(segs);
  assert.equal(t.length, 2);
  assert.equal(looseEnds(t.find((x) => x.paths.length === 2).paths).length, 2);
});

test('point in polygon and tile names', () => {
  const sq = { type: 'Polygon', coordinates: [[[151, -34], [151.2, -34], [151.2, -33.8], [151, -33.8], [151, -34]]] };
  assert.equal(inGeometry({ lat: -33.9, lng: 151.1 }, sq), true);
  assert.equal(inGeometry({ lat: -33.7, lng: 151.1 }, sq), false);
  assert.match(tileOf({ lat: -33.7, lng: 151.1 }), /^\d+_\d+$/);
});

test('score is habitat-led: records cannot lift poor habitat', () => {
  const good = score({ mix: { 'heath-rock': 80, 'wet-forest-gully': 20 }, allTime: 0, last90Days: 0, trailhead: true });
  const busyPoor = score({ mix: { none: 100 }, allTime: 5000, last90Days: 50, trailhead: true });
  assert.ok(good > busyPoor, `${good} vs ${busyPoor}`);
  assert.ok(score({ mix: { 'heath-rock': 100 }, allTime: 10000, last90Days: 99, trailhead: true }) <= 10);
  assert.deepEqual(habitatMix(['heath-rock', 'heath-rock', 'none', 'none']), { 'heath-rock': 50, none: 50 });
});

test('picks spread out and keep clear of taken spots', () => {
  const c = (lat, s) => ({ location: { lat, lng: 151.1 }, score: s });
  const picked = pickSpread([c(-33.70, 9), c(-33.705, 8), c(-33.75, 7), c(-33.80, 6)], [{ lat: -33.80, lng: 151.1 }], 1.2, 10);
  assert.deepEqual(picked.map((p) => p.score), [9, 7]);
  assert.equal(slug('Smiths Creek West TRAIL from Booligal Road!'), 'smiths-creek-west-trail-from-booligal-road');
});

test('cruise roads: side points sit either side, and bush on both sides drives the score', async () => {
  const { sideSamples, roadScore, longestRun } = await import('../../scripts/candidates/lib.mjs');
  const road = [[151.1, -33.7], [151.1, -33.71]]; // made up, runs north to south
  const s = sideSamples([road], 200, 80);
  assert.ok(s.length >= 5);
  const d = km(s[2].left, s[2].right);
  assert.ok(d > 0.15 && d < 0.17, String(d));
  assert.ok(Math.abs(s[2].left.lat - s[2].right.lat) < 0.0001);
  assert.equal(longestRun([true, true, false, true, true, true]), 3);
  const bush = roadScore({ bothSidesPct: 90, longestKm: 4, wetPct: 20, allTime: 5, last90Days: 0, quiet: false });
  const suburb = roadScore({ bothSidesPct: 5, longestKm: 0.2, wetPct: 0, allTime: 3000, last90Days: 40, quiet: true });
  assert.ok(bush > suburb, `${bush} vs ${suburb}`);
  assert.ok(roadScore({ bothSidesPct: 100, longestKm: 9, wetPct: 90, allTime: 1e5, last90Days: 99, quiet: true }) <= 10);
});
