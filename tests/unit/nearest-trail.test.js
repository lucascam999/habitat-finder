import test from 'node:test';
import assert from 'node:assert/strict';
import { metresToLine, nearestTrail } from '../../src/nearest-trail.js';
import { trailRows } from '../../src/trail-picker.js';
import { searchSpots } from '../../src/spot-search.js';

// Made-up places, all in open water.
const spot = (id, lat, lng, extra = {}) => ({ id, name: id, methods: ['trail'], parking: { name: 'x', lat, lng }, location: { lat, lng }, ...extra });
function linesOf(paths, arrive = true) {
  return {
    bounds: (id) => (paths[id] ? [[[Math.min(...paths[id].map((p) => p[0])), Math.min(...paths[id].map((p) => p[1]))], [Math.max(...paths[id].map((p) => p[0])), Math.max(...paths[id].map((p) => p[1]))]]] : []),
    loadAll: () => (arrive ? Promise.resolve() : new Promise(() => {})),
    whole: (id) => (arrive && paths[id] ? { options: [{ path: paths[id] }] } : null)
  };
}

test('distance to a line is to its nearest stretch, not its corners', () => {
  assert.ok(Math.abs(metresToLine([-35.001, 155.05], [[-35, 155], [-35, 155.1]]) - 111) < 2);
  assert.equal(metresToLine([-35, 155], []), Infinity);
});

test('part way along a long trail beats the car park of another', async () => {
  const spots = [spot('long', -35, 155), spot('other', -35.005, 155.05)];
  const lines = linesOf({ long: [[-35, 155], [-35, 155.1]] });
  assert.equal((await nearestTrail({ lat: -35.0005, lng: 155.05, accuracy: 10 }, spots, lines)).id, 'long');
});

test('nothing near, or a very rough fix, gives nothing', async () => {
  const spots = [spot('a', -35, 155)];
  assert.equal(await nearestTrail({ lat: -35.03, lng: 155, accuracy: 10 }, spots), null);
  assert.equal(await nearestTrail({ lat: -35, lng: 155, accuracy: 5000 }, spots), null);
});

test('inside the box of a trail but far from its line gives nothing', async () => {
  const lines = linesOf({ a: [[-35, 155], [-35, 155.1], [-35.1, 155.1]] });
  assert.equal(await nearestTrail({ lat: -35.08, lng: 155.02, accuracy: 10 }, [spot('a', -35, 155)], lines), null);
});

test('one car park, a walk and a road cruise: the walk', async () => {
  const spots = [spot('a-cruise', -35, 155, { methods: ['road-cruise'] }), spot('b-walk', -35, 155)];
  assert.equal((await nearestTrail({ lat: -35, lng: 155, accuracy: 10 }, spots)).id, 'b-walk');
});

test('lines that never arrive: parking decides', async () => {
  const lines = linesOf({ a: [[-35, 155], [-35, 155.1]] }, false);
  assert.equal((await nearestTrail({ lat: -35.001, lng: 155, accuracy: 10 }, [spot('a', -35, 155)], lines, 20)).id, 'a');
});

test('the list is A to Z and found by suburb or an old name', () => {
  const rows = trailRows([spot('Zed Track', 0, 0, { suburb: 'Nowhere Bay' }), spot('Abel Walk', 0, 0, { formerNames: ['Old Gully'] })]);
  assert.deepEqual(rows.map((r) => r.name), ['Abel Walk', 'Zed Track']);
  const find = (q) => searchSpots(rows.map((r) => r.find), q, Infinity).map((s) => s.name);
  assert.deepEqual(find('nowhere'), ['Zed Track']);
  assert.deepEqual(find('old gul'), ['Abel Walk']);
});
