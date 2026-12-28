import test from 'node:test';
import assert from 'node:assert/strict';
import { communityNumbers, shapeNumbers, steady } from '../../scripts/habitat/steady.mjs';

const tile = (gs, cs = []) => ({ type: 'FeatureCollection', features: [...gs.map((g) => ({ properties: { z: 'heath-rock', g } })), ...cs.map((c) => ({ properties: { c } }))] });
/** The tiles of one build, renumbered. */
function build(tiles, names) {
  const numbers = { g: shapeNumbers(Object.entries(tiles).map(([k, fc]) => [k, JSON.stringify(fc)])), c: communityNumbers(names) };
  return Object.fromEntries(Object.entries(tiles).map(([k, fc]) => [k, steady(structuredClone(fc), numbers)]));
}

test('a new area leaves the habitat tiles everywhere else exactly as they were', () => {
  // Shape 1 runs from the first tile into the second.
  const before = build({ '3760_2400': tile([0, 1], [0, 1]), '3761_2400': tile([1, 2], [1]) }, ['Heath', 'Woodland']);
  const after = build({ '3700_2500': tile([0, 1, 2], [0]), '3760_2400': tile([3, 4], [1, 2]), '3761_2400': tile([4, 5], [2]) }, ['Dune scrub', 'Heath', 'Woodland']);
  for (const k of Object.keys(before)) assert.deepEqual(after[k], before[k], k);
});

test('shapes that are one across tiles stay one, and no two shapes share a number', () => {
  const got = build({ '3760_2400': tile([5, 9]), '3761_2400': tile([9, 5, 7]) }, []);
  const [a, b] = Object.values(got).map((fc) => fc.features.map((f) => f.properties.g));
  assert.deepEqual([b[1], b[0]], a);
  assert.equal(new Set([...a, ...b]).size, 3);
  assert.ok([...a, ...b].every(Number.isSafeInteger));
});

test('every community name has a number of its own', () => {
  const names = Array.from({ length: 5000 }, (_, i) => `Community ${i}`);
  assert.equal(new Set(communityNumbers(names)).size, names.length);
});

test('old tiles with a new list, or the other way round, never name the wrong community', () => {
  const [older, newer] = [['Heath', 'Woodland'], ['Dune scrub', 'Heath', 'Woodland', 'Wet forest']];
  const [a, b] = [older, newer].map((names) => { const n = communityNumbers(names); return Object.fromEntries(n.map((c, i) => [c, names[i]])); });
  for (const [c, name] of Object.entries(a)) assert.equal(b[c], name);
  // Tiles and lists from before the numbers were steady: small ones, that now match nothing.
  for (let c = 0; c < 5000; c++) assert.equal(b[c], undefined);
  for (const c of Object.keys(b)) assert.equal(newer[c], undefined);
});
