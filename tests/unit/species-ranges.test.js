// Intel lists what lives near the start point (data/species-ranges.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { speciesNear, speciesWithin } from '../../src/species-range.js';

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
  assert.equal(at(-12.4, 130.9), null);
  assert.equal(speciesNear([], { lat: -33.7, lng: 151.1 }, 30), null);
});

test('the count for a distance grows with it, takes in the spots there and leaves escaped pets out', () => {
  const squares = [[-33.8, 151]];
  const data = {
    species: [{ id: 'near' }, { id: 'pet', escapee: true }, { id: 'far' }, { id: 'at-spot' }],
    'species-ranges': [{ id: 'near', squares }, { id: 'pet', squares }, { id: 'far', squares: [[-33.4, 151]] }],
    spots: [{ location: { lat: -33.7, lng: 151.35 }, zones: [{ targets: [{ speciesId: 'at-spot' }] }] }]
  };
  const within = speciesWithin(data, { lat: -33.7, lng: 151.1 }, 100);
  assert.deepEqual([...within(5)], ['near']);
  assert.deepEqual([...within(30)].sort(), ['at-spot', 'near']);
  assert.deepEqual([...within(60)].sort(), ['at-spot', 'far', 'near']);
  assert.equal(speciesWithin(data, { lat: -20, lng: 120 }, 100), null);
});
