import test from 'node:test';
import assert from 'node:assert/strict';
import { tileXY, offlinePlan, needsSave, spotsToSave, MAX_TILES, SIX_TOPO } from '../../src/offline.js';

const spot = (id, lat, lng) => ({ id, location: { lat, lng }, parking: { lat, lng } });

test('tileXY matches the standard web map tile scheme', () => {
  assert.deepEqual(tileXY(0, 0, 1), [1, 1]);
  assert.deepEqual(tileXY(-33.86, 151.21, 12), [3768, 2457]);
});

test('offline plan covers each spot with topo tiles under the cap', () => {
  const plan = offlinePlan([spot('a', -33.7, 151.1), spot('b', -33.6, 151.25)], new Map(), ['3767_2455']);
  assert.ok(plan.topo.length > 0 && plan.topo.length <= MAX_TILES);
  assert.ok(plan.topo.every((u) => u.startsWith(SIX_TOPO)));
  assert.ok(plan.topo.some((u) => u.startsWith(`${SIX_TOPO}16/`)));
  assert.deepEqual(plan.zones.filter((k) => k !== '3767_2455'), []);
});

test('a huge route drops the closest zoom rather than blowing the cap', () => {
  const long = { options: [{ path: [[-33.5, 151.0], [-33.9, 151.4]] }] };
  const plan = offlinePlan([spot('a', -33.7, 151.2)], new Map([['a', long]]));
  assert.ok(plan.topo.length <= MAX_TILES);
  assert.ok(!plan.topo.some((u) => u.startsWith(`${SIX_TOPO}16/`)));
});

test('needsSave: new spots, stale saves, off and Wi-Fi only', () => {
  const now = 1e12;
  assert.equal(needsSave(null, ['a'], now, 'always'), true);
  assert.equal(needsSave({ at: now - 60e3, spotIds: ['a'] }, ['a'], now, 'always'), false);
  assert.equal(needsSave({ at: now - 60e3, spotIds: ['a'] }, ['a', 'b'], now, 'always'), true);
  assert.equal(needsSave({ at: now - 4 * 3600e3, spotIds: ['a'] }, ['a'], now, 'always'), true);
  assert.equal(needsSave(null, ['a'], now, 'off'), false);
  assert.equal(needsSave(null, ['a'], now, 'wifi', { type: 'cellular' }), false);
  assert.equal(needsSave(null, ['a'], now, 'wifi', { type: 'wifi' }), true);
  assert.equal(needsSave(null, ['a'], now, 'always', { online: false }), false);
});

test('what is saved follows the start point, the same way anywhere', () => {
  for (const [lat, lng] of [[-33.7, 151.1], [-30.2, 152.9]]) {
    const all = [spot('far', lat + 0.5, lng), spot('near', lat + 0.05, lng), spot('nearest', lat + 0.01, lng), spot('pick', lat + 0.1, lng)];
    assert.deepEqual(spotsToSave([all[3]], all, { lat, lng }, new Map()).map((s) => s.id), ['pick', 'nearest', 'near']);
  }
  // A crowded area stops while the closest zoom still fits.
  const many = Array.from({ length: 300 }, (_, i) => spot(`s${i}`, -33.7 + (i % 20) * 0.008, 151.1 + Math.floor(i / 20) * 0.01));
  const kept = spotsToSave([], many, { lat: -33.7, lng: 151.1 }, new Map());
  assert.ok(kept.length > 5 && kept.length < many.length);
  assert.ok(offlinePlan(kept, new Map()).topo.some((u) => u.startsWith(`${SIX_TOPO}16/`)));
});

test('starred spots are saved wherever they are, as long as they fit', () => {
  const home = { lat: -33.7, lng: 151.1 };
  const pick = spot('pick', -33.7, 151.1);
  const far = spot('far', -31.3, 142.3);
  const huge = spot('huge', -30, 150);
  const routes = new Map([['huge', { options: [{ path: [[-30, 150], [-30.6, 150.6]] }] }]]);
  const ids = (stars) => spotsToSave([pick], [pick, far, huge], home, routes, stars).map((s) => s.id);
  assert.deepEqual(ids([]), ['pick']);
  assert.deepEqual(ids([huge, far, pick]), ['pick', 'far']);
});
