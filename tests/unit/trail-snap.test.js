import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readLines, snapPath } from '../../src/trail-snap.js';
import { metresToPath, pathMetres } from '../../src/walk-core.js';

// Made-up trails near 0,0: 0.0001 degrees is about 11 m.
const line = (kind, ...pts) => ({ kind, path: pts });
const bent = line(0, [0, 0], [0, 0.002], [0.001, 0.003], [0.001, 0.006]);
const beside = line(0, [0.0004, -0.001], [0.0004, 0.002], [0.0014, 0.003], [0.0014, 0.006]); // 44 m north, never joined
const rough = [[0.0001, 0.0001], [-0.0001, 0.001], [0.0002, 0.0021], [0.0009, 0.0028], [0.0011, 0.004], [0.0009, 0.0055]];
const furthest = (path, trail) => Math.max(...path.map((p) => metresToPath(p, trail.path)));

test('a rough line lands on the trail it follows, not the one beside it', () => {
  const s = snapPath(rough, [bent, beside]);
  assert.ok(furthest(s.path, bent) < 2, `${furthest(s.path, bent)} m off`);
  assert.equal(s.share, 1);
  assert.ok(Math.abs(pathMetres(s.path) - 660) < 40, `${pathMetres(s.path)} m`);
});

test('a stretch with no trail stays as drawn, and no trail at all changes nothing', () => {
  const off = [...rough, [0.004, 0.007], [0.007, 0.007]];
  const s = snapPath(off, [bent]);
  assert.deepEqual(s.path.at(-1), [0.007, 0.007]);
  assert.ok(s.share > 0.3 && s.share < 0.7);
  assert.equal(snapPath([[1, 1], [1, 1.001]], [bent]), null);
});

test('there and back along one trail keeps both ways', () => {
  const s = snapPath([[0.0001, 0.0002], [0, 0.0018], [0.0001, 0.0003]], [bent]);
  assert.ok(pathMetres(s.path) > 300, `${pathMetres(s.path)} m`);
});

test('driving ignores footpaths and takes the road', () => {
  const road = line(2, [0.0003, 0], [0.0003, 0.002]);
  const s = snapPath([[0.0001, 0.0001], [0.0001, 0.0019]], [bent, road], 'drive');
  assert.ok(furthest(s.path, road) < 2);
  assert.equal(snapPath([[0, 0.0001], [0, 0.0019]], [bent], 'drive'), null);
});

test('the shipped trail lines read back as places in the Sydney region', () => {
  const index = JSON.parse(readFileSync(new URL('../../data/trails/index.json', import.meta.url)));
  assert.match(index.source, /OpenStreetMap contributors/);
  const lines = readLines(JSON.parse(readFileSync(new URL(`../../data/trails/${index.tiles[0]}.json`, import.meta.url))));
  assert.ok(lines.length && lines.every((l) => [0, 1, 2].includes(l.kind) && l.path.length > 1));
  assert.ok(lines[0].path.every(([a, b]) => a < -32 && a > -35 && b > 150 && b < 152));
});
