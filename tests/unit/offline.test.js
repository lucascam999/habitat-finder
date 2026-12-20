import test from 'node:test';
import assert from 'node:assert/strict';
import { tileXY, offlinePlan, needsSave, MAX_TILES, SIX_TOPO } from '../../src/offline.js';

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
