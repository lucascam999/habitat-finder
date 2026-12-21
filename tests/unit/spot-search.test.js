import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpotIndex, searchSpots } from '../../src/spot-search.js';

// Made-up spots for the test.
const data = {
  subareas: [{ id: 'sa1', name: 'Testville bushland', notes: 'Council reserve' }],
  access: [{ id: 'a1', name: 'Test Park gate' }],
  species: [{ id: 'frog-x', commonName: 'Test Tree Frog' }],
  spots: [
    { id: 'one', name: 'Gully Track, Testville', subareaId: 'sa1', accessId: 'a1', methods: ['trail'], zones: [{ name: 'Fern gully', habitat: 'wet-forest-gully', targets: [{ speciesId: 'frog-x', group: 'frogs' }] }] },
    { id: 'two', name: 'Ridge Road cruise', subareaId: 'sa1', accessId: 'a1', methods: ['road-cruise'], zones: [{ name: 'Ridge', habitat: 'woodland-ridge', targets: [] }] }
  ]
};
const ids = (q) => searchSpots(buildSpotIndex(data), q).map((s) => s.id);

test('search finds spots by name, suburb, habitat, method and target species', () => {
  assert.deepEqual(ids('gully'), ['one']);
  assert.deepEqual(ids('testville'), ['one', 'two']);
  assert.deepEqual(ids('rainforest'), ['one']);
  assert.deepEqual(ids('cruise'), ['two']);
  assert.deepEqual(ids('tree frog'), ['one']);
  assert.deepEqual(ids('ridge testville'), ['two']);
  assert.deepEqual(ids('nothing here'), []);
  assert.deepEqual(ids('  '), []);
});
