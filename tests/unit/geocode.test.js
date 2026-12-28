import test from 'node:test';
import assert from 'node:assert/strict';
import { placeLabel, searchPlaces } from '../../src/geocode.js';

const place = (name, admin1, country_code, latitude, longitude) => ({ name, admin1, country_code, latitude, longitude });
const spots = [{ location: { lat: -33.6, lng: 151.2 } }];
const world = [place('Testville', 'Tennessee', 'US', 35, -89), place('Testville', 'Norfolk Island', 'AU', -29.0, 167.9), place('Testville', 'New South Wales', 'AU', -33.7, 151.1), place('Testville Park', 'New South Wales', 'AU', -33.6, 151.2), place('Farville', 'Ohio', 'US', 40, -82)];
const answer = async (url) => {
  const q = new URL(url).searchParams;
  return { ok: true, json: async () => ({ results: world.filter((r) => r.name.toLowerCase().startsWith(q.get('name').toLowerCase()) && (!q.get('countryCode') || r.country_code === q.get('countryCode'))) }) };
};

test('a suburb name gives the one nearest our spots first, never one overseas or out of reach', async () => {
  const { places: found } = await searchPlaces('Testville', { spots, fetcher: answer });
  assert.deepEqual(found.map((p) => p.name), ['Testville, New South Wales', 'Testville Park, New South Wales']);
});

const search = (text, own = spots) => searchPlaces(text, { spots: own, fetcher: answer });

test('a place only found overseas never comes up', async () => {
  assert.deepEqual(await search('Farville'), { places: [], note: 'No place with that name in the areas covered so far.' });
});

test('a town with no spot in reach says so, until a spot opens near it', async () => {
  world.push(place('Awayville', 'Western Australia', 'AU', -30, 118));
  assert.deepEqual(await search('Awayville'), { places: [], note: 'No spots near Awayville, Western Australia yet.' });
  const grown = await search('Awayville', [...spots, { state: 'WA', location: { lat: -30.1, lng: 118.1 } }]);
  assert.deepEqual([grown.places.map((p) => p.name), grown.note], [['Awayville, Western Australia'], null]);
});

test('any town in NSW comes up, and says how far the nearest spot is when none is in reach', async () => {
  world.push(place('Farwest', 'New South Wales', 'AU', -32, 141.5));
  const { places, note } = await search('Farwest');
  assert.equal(note, null);
  assert.match(placeLabel(places[0]), /^Farwest, New South Wales \(nearest spot 9\d\d km away\)$/);
  assert.equal(placeLabel((await search('Testville')).places[0]), 'Testville, New South Wales');
});

test('a state name asks for a town, or says there are no spots there yet', async () => {
  for (const text of ['nsw', 'NSW', 'N.S.W.', 'new south wales', 'New South Wales, Australia', 'new south wa']) {
    assert.deepEqual(await search(text), { places: [], note: 'Type a town or suburb in NSW.' }, text);
  }
  assert.equal((await search('Victoria')).note, 'No spots in Victoria yet.');
  assert.equal((await search('western australia')).note, 'No spots in Western Australia yet.');
  assert.equal((await search('Victoria', [{ state: 'VIC', location: spots[0].location }])).note, 'Type a town or suburb in Victoria.');
});

test('a state on the end of a name narrows it, unless it is part of the name', async () => {
  assert.deepEqual((await search('Testville, NSW')).places.map((p) => p.name), ['Testville, New South Wales', 'Testville Park, New South Wales']);
  world.push(place('Mount Victoria', 'New South Wales', 'AU', -33.59, 150.9));
  assert.deepEqual((await search('Mount Victoria')).places.map((p) => p.name), ['Mount Victoria, New South Wales']);
});

test('a search that fails says so', async () => {
  await assert.rejects(searchPlaces('Testville', { fetcher: async () => ({ ok: false, status: 503 }) }), /503/);
});
