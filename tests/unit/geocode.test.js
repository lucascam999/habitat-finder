import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces } from '../../src/geocode.js';

const place = (name, admin1, country_code, latitude, longitude) => ({ name, admin1, country_code, latitude, longitude });
const spots = [{ location: { lat: -33.6, lng: 151.2 } }];
const world = [place('Testville', 'Tennessee', 'US', 35, -89), place('Testville', 'Victoria', 'AU', -37.8, 144.9), place('Testville', 'New South Wales', 'AU', -33.7, 151.1), place('Testville Park', 'New South Wales', 'AU', -33.6, 151.2), place('Farville', 'Ohio', 'US', 40, -82)];
const answer = async (url) => {
  const q = new URL(url).searchParams;
  return { ok: true, json: async () => ({ results: world.filter((r) => r.name.startsWith(q.get('name')) && (!q.get('countryCode') || r.country_code === q.get('countryCode'))) }) };
};

test('a suburb name gives the one nearest our spots first, never one overseas', async () => {
  const found = await searchPlaces('Testville', { spots, fetcher: answer });
  assert.deepEqual(found.map((p) => p.name), ['Testville, New South Wales', 'Testville, Victoria', 'Testville Park, New South Wales']);
});

test('a place only found overseas still comes up, with its country', async () => {
  assert.deepEqual((await searchPlaces('Farville', { spots, fetcher: answer })).map((p) => p.name), ['Farville, Ohio, US']);
});

test('a search that fails says so', async () => {
  await assert.rejects(searchPlaces('Testville', { fetcher: async () => ({ ok: false, status: 503 }) }), /503/);
});
