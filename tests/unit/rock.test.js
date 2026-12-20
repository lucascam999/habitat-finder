import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAll } from '../../src/data.js';
import { loadSchemas, loadFiles } from './helpers.js';
import { containsPoint, rockAt, rockMix, ROCK_COLOURS } from '../../src/rock.js';

// Made-up squares, not real geology.
const square = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]] });
const fc = { features: [
  { properties: { rock: 'sandstone' }, geometry: square(0, 0) },
  { properties: { rock: 'shale' }, geometry: { type: 'MultiPolygon', coordinates: [square(1, 0).coordinates] } }
] };

test('rock: point lookup and route mix', () => {
  assert.equal(containsPoint(square(0, 0), 0.5, 0.5), true);
  assert.equal(containsPoint(square(0, 0), 1.5, 0.5), false);
  assert.equal(rockAt(fc, 1.5, 0.5), 'shale');
  assert.equal(rockAt(fc, 5, 5), null);
  // [lat, lng] points: 3 on sandstone, 1 on shale.
  const mix = rockMix(fc, [[0.5, 0.2], [0.5, 0.4], [0.5, 0.6], [0.5, 1.5]]);
  assert.deepEqual(mix, [{ rock: 'sandstone', share: 0.75 }, { rock: 'shale', share: 0.25 }]);
});

test('rock types: real file passes its schema, covers every map rock, cites real evidence', () => {
  const { data, issues } = checkAll(loadFiles('data'), loadSchemas());
  assert.deepEqual(issues.filter((i) => i.dataset === 'rock-types'), []);
  assert.deepEqual(data['rock-types'].map((r) => r.id).sort(), Object.keys(ROCK_COLOURS).sort());
  const ev = new Set(data.evidence.map((e) => e.id));
  for (const r of data['rock-types']) for (const h of r.herps) for (const id of h.evidence) assert.ok(ev.has(id), `${r.id}: unknown evidence ${id}`);
});
