import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animalLine, buildSpotIndex, findSpots } from '../../src/spot-search.js';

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
const ids = (q) => findSpots(buildSpotIndex(data), q).map((h) => h.spot.id);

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

// More made-up spots, in open water: animals on record, and places.
const frog = (id, commonName, extra = {}) => ({ id, commonName, scientificName: `Testus ${id}`, taxon: 'frog', group: 'frogs', family: 'Testidae', activity: 'nocturnal', ...extra });
const target = (speciesId, likelihood) => ({ speciesId, likelihood, group: 'frogs' });
const at = (id, name, lng, targets, extra = {}) => ({ id, name, subareaId: 'sa', accessId: `${id}-park`, location: { lat: -40, lng }, methods: ['trail'], zones: [{ name: 'Fern gully', habitat: 'wet-forest-gully', targets }], ...extra });
const wide = {
  subareas: [{ id: 'sa', name: 'Nowhere hills' }],
  access: [{ id: 'far-park', name: 'Blue Mountains National Park' }],
  species: [frog('green', 'Green Test Frog'), frog('leaf', 'Leaf Test Frog'), frog('rare', 'Rare Test Frog', { threatened: true }), frog('blue', "Lesueur's Blue Frog", { scientificName: 'Testus victoriana' })],
  spots: [
    at('far', 'Zed Track', 160, [target('green', 'likely')]),
    at('near', 'Joes Mountain and Blue Gully', 151, [target('leaf', 'possible')]),
    at('vic', 'Victoria Falls Track', 152, [target('leaf', 'occasional'), target('rare', 'possible')]),
    at('south', 'Mt Nothing', 153, [target('blue', 'likely')], { state: 'VIC' })
  ]
};
const records = new Map([
  ['near', { id: 'near', radiusKm: 2, herpTotal: 9, species: [{ id: 'green', allTime: 7, last90: 0 }, { id: 'rare', allTime: 2, last90: 0 }] }]
]);
const index = buildSpotIndex(wide, { records });
const find = (q) => findSpots(index, q, (s) => s.location.lng - 150);
const names = (q) => find(q).map((h) => h.spot.id);

test('an animal brings up the spots that suit it, then those with only a record, and says which', () => {
  const hits = find('green test frog');
  assert.deepEqual(hits.map((h) => h.spot.id), ['far', 'near']);
  assert.equal(animalLine(hits[0].animals[0]), 'habitat suits it (likely), no records yet');
  assert.equal(animalLine(hits[1].animals[0]), '7 records nearby');
});

test('a threatened animal is known from the wider area only: never a count', () => {
  const lines = find('rare').map((h) => [h.spot.id, animalLine(h.animals[0])]);
  assert.deepEqual(lines, [['vic', 'habitat suits it (possible), no records yet'], ['near', 'known from the wider area only']]);
});

test('the park list counts once it is here', () => {
  const park = { sources: [{ url: 'x', title: 'x' }], places: { 'south-park': { leaf: { source: 0 } } } };
  const hit = findSpots(buildSpotIndex(wide, { records, park }), 'leaf').find((h) => h.spot.id === 'south');
  assert.match(animalLine(hit.animals[0]), /on the park.s list/);
});

test('places: a park together beats a name with the words apart; states, Mt and joined-up words work', () => {
  assert.deepEqual(names('blue mountains'), ['far', 'near']);
  assert.deepEqual(names('mount nothing'), ['south']);
  assert.deepEqual(names('zedtrack'), ['far']);
  assert.deepEqual(names('lesueurs'), ['south']);
  assert.deepEqual(names('frogs in victoria')[0], 'south', 'the state, not Victoria Falls or an animal named after it');
  assert.equal(names('victoria')[0], 'vic');
});

test('an animal and a place, or two animals, mean both', () => {
  assert.deepEqual(names('leaf frog falls'), ['vic']);
  assert.deepEqual(names('green leaf'), ['near']);
});

test('every match is returned, the nearest first', () => {
  assert.deepEqual(names('track'), ['vic', 'far', 'near', 'south']);
});
