// A species found beside a walk on separate visits is listed there even when
// the walk's zones leave it out. Made-up spot and records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { spotSpecies } from '../../src/scoring/model.js';

const profiles = new Map(readJson('data/activity-profiles.json').profiles.map((p) => [p.id, p]));
const speciesGroup = new Map([['water-dragon', 'dusk'], ['common-eastern-froglet', 'frogs'], ['broad-headed-snake', 'snakes']]);
const spot = { id: 'made-up', zones: [{ name: 'Z', habitat: 'woodland-ridge', targets: [] }] };
const ids = (list) => list.map(({ t }) => t.speciesId).sort();

test('a species found beside the walk on separate visits joins the list', () => {
  const local = { 'water-dragon': { count: 3, visits: 2 }, 'common-eastern-froglet': { count: 1, visits: 1 } };
  const list = spotSpecies({ spot, profiles, local, herpTotal: 50, speciesGroup });
  assert.deepEqual(ids(list), ['common-eastern-froglet', 'water-dragon']);
  assert.ok(list.every(({ t }) => t.recorded && !t.inferred));
});

test('no visits, or a threatened species, adds nothing', () => {
  const local = { 'water-dragon': { count: 2, visits: 0 }, 'broad-headed-snake': { count: 1, visits: 1 } };
  const list = spotSpecies({ spot, profiles, local, herpTotal: 50, speciesGroup, threatened: new Set(['broad-headed-snake']) });
  assert.deepEqual(ids(list), []);
});

test('a park open in daylight only gains day species alone', () => {
  const local = { 'water-dragon': { count: 3, visits: 2 }, 'common-eastern-froglet': { count: 2, visits: 2 } };
  const list = spotSpecies({ spot: { ...spot, openHoursOnly: true }, profiles, local, herpTotal: 50, speciesGroup });
  assert.deepEqual(ids(list), ['water-dragon']);
});
