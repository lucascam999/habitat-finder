// Intel lists what lives near the start point (data/species-ranges.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { speciesNear } from '../../src/species-range.js';

const ranges = readJson('data/species-ranges.json').ranges;
const species = readJson('data/species.json').species.filter((s) => !s.escapee);
const at = (lat, lng, km = 30) => speciesNear(ranges, { lat, lng }, km);

test('every species in Intel has a range record', () => {
  const have = new Set(ranges.map((r) => r.id));
  assert.deepEqual(species.filter((s) => !have.has(s.id)).map((s) => s.id), [], 'run scripts/species-ranges.py');
});

test('squares stay coarse: about 20 km, never finer', () => {
  for (const r of ranges) for (const v of r.squares.flat()) assert.ok(Math.abs(v * 5 - Math.round(v * 5)) < 1e-6, `${r.id}: ${v}`);
});

test('mountain species stay out of a coastal list, and the reverse', () => {
  const coast = at(-33.7, 151.3);
  const mountains = at(-33.5, 150.37);
  for (const id of ['booroolong-frog', 'highlands-copperhead', 'blue-mountains-water-skink']) {
    assert.ok(mountains.has(id) && !coast.has(id), id);
  }
  for (const id of ['green-and-golden-bell-frog', 'thick-tailed-gecko', 'loggerhead-sea-turtle']) {
    assert.ok(coast.has(id) && !mountains.has(id), id);
  }
  for (const id of ['diamond-python', 'common-eastern-froglet']) assert.ok(coast.has(id) && mountains.has(id), id);
});

test('a start point outside the covered area lists everything', () => {
  assert.equal(at(-16.9, 145.7), null);
  assert.equal(speciesNear([], { lat: -33.7, lng: 151.1 }, 30), null);
});
