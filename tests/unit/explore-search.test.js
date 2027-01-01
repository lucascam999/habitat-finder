import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reachOf } from '../../src/explore-core.js';
import { buildRegionIndex, regionsNear, samePlace, searchRegions } from '../../src/explore-search.js';

// Made-up regions, towns and walks.
const region = (id, name, state, towns, speciesFound, more = {}) => ({ id, name, state, country: 'Australia', towns, speciesFound, summary: 'Quiet bush.', stay: 'A campground.', photos: [], centre: { lat: -30, lng: 150 }, radiusKm: 40, ...more });
const regions = [
  region('ranges', 'Made-up Ranges', 'QLD', ['Fernvale Springs'], ['green-frog', 'python'], { summary: 'Rainforest gullies above the plains.' }),
  region('coast', 'Example Coast', 'NSW', ['Orange Point'], ['green-snake', 'adder', 'ranges-frog'], { centre: { lat: -32, lng: 152 } }),
  region('desert', 'Sample Desert', 'VIC', ['Dry Creek'], ['green-frog', 'adder'], { centre: { lat: -35, lng: 142 } })
];
const animal = (id, commonName, taxon, family) => ({ id, commonName, scientificName: `Genus ${id === 'green-snake' ? 'victoriana' : id.replace('-', '')}`, taxon, family });
const data = {
  species: [animal('green-frog', 'Green Tree Frog', 'frog', 'Pelodryadidae'), animal('python', 'Carpet Python', 'snake', 'Pythonidae'), animal('green-snake', 'Green Tree Snake', 'snake', 'Colubridae'),
    animal('adder', 'Death Adder', 'snake', 'Elapidae'), animal('ranges-frog', 'Made-up Ranges Frog', 'frog', 'Myobatrachidae')],
  access: [{ id: 'park', name: 'Pretend National Park' }]
};
const found = new Map([['ranges', [{ name: 'Mount Test track', suburb: 'Testville', accessId: 'park', zones: [{ name: 'Wet gully' }] }]]]);
const index = buildRegionIndex(regions, found, data);
const ids = (q) => searchRegions(index, q).hits.sort((a, b) => a.rank - b.rank).map((h) => h.region.id);

test('a region is found by name, town, state, suburb, park, walk and words about it', () => {
  for (const q of ['made-up', 'fernvale', 'Queensland', 'qld', 'testville', 'pretend national', 'Mt Test', 'gullies', 'pythons', 'genus python']) assert.equal(ids(q)[0], 'ranges', q);
  // A plural never matches the start of a longer name: a search for "testvs" is not Testville, as "cairns" is not Cairncross.
  assert.deepEqual(ids('testvs'), []);
  assert.deepEqual(ids('zzz'), []);
  assert.deepEqual(ids('  '), []);
});

test('an animal means that animal, and says why the region came up', () => {
  assert.deepEqual(ids('green tree frog').sort(), ['desert', 'ranges']);
  assert.equal(searchRegions(index, 'python').hits[0].reason, 'Carpet Python');
  assert.equal(searchRegions(index, 'made-up ranges').hits.find((h) => h.region.id === 'ranges').reason, '');
});

test('a place and an animal together, in either order', () => {
  assert.deepEqual(ids('death adder nsw'), ['coast']);
  assert.deepEqual(ids('victoria adders'), ['desert']);
  assert.deepEqual(ids('snakes in victoria'), ['desert']);
  assert.deepEqual(ids('frogs near fernvale springs'), ['ranges']);
  assert.deepEqual(ids('made-up ranges python'), ['ranges']);
});

test('only a town we have no name for is worth looking up', () => {
  assert.equal(searchRegions(index, 'python').sure, true);
  assert.equal(searchRegions(index, 'somewhere else').sure, false);
  assert.equal(searchRegions(index, 'mount test').sure, false);
});

test('a town brings the region it is in, or the nearest ones', () => {
  assert.deepEqual(regionsNear(regions, { lat: -30.1, lng: 150.1 }).map((r) => r.id), ['ranges']);
  assert.deepEqual(regionsNear(regions, { lat: -31.2, lng: 151.2 }).map((r) => r.id), ['coast', 'ranges']);
  assert.deepEqual(regionsNear(regions, { lat: -20, lng: 120 }), []);
  assert.ok(samePlace({ name: 'Testville, New South Wales' }, 'testville nsw'));
  assert.ok(!samePlace({ name: 'Testville Oval, New South Wales' }, 'testville'));
});

test('how far: an easy drive, a long one, or a flight, and overseas is always a flight', () => {
  assert.deepEqual([10, 249, 250, 600, 601].map((km) => reachOf(regions[0], km)), ['near', 'near', 'drive', 'drive', 'fly']);
  assert.equal(reachOf({ country: 'Elsewhere' }, 100), 'fly');
});
