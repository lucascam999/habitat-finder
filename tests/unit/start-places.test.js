import test from 'node:test';
import assert from 'node:assert/strict';
import { matchAreas, nextDayStart, ownAreas, recentPlaces, rememberPlace, shortName } from '../../src/start-places.js';

const data = { subareas: [{ id: 'a', name: 'Made Up Ridge (Test Park)' }, { id: 'b', name: 'No spots yet' }],
  spots: [{ subareaId: 'a', location: { lat: -30, lng: 150 } }, { subareaId: 'a', location: { lat: -30.2, lng: 150.4 } }] };
const HOME = { lat: -33.7, lng: 151.1, name: 'Home, Somewhere' };

test('areas sit in the middle of their spots and match on word starts', () => {
  const areas = ownAreas(data);
  assert.deepEqual(areas, [{ name: 'Made Up Ridge (Test Park)', lat: -30.1, lng: 150.2 }]);
  assert.equal(matchAreas(areas, 'made ri').length, 1);
  assert.equal(matchAreas(areas, 'idge').length, 0);
  assert.equal(matchAreas(areas, 'm').length, 0);
  assert.equal(shortName(areas[0].name), 'Made Up Ridge');
});

test('the last three places are kept, newest first, never the GPS position', () => {
  const m = new Map();
  const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  for (const name of ['One', 'Two', 'My location', 'Three', 'One, NSW', 'Four']) rememberPlace({ lat: -30, lng: 150, name }, store);
  assert.deepEqual(recentPlaces(store).map((p) => p.name), ['Four', 'One, NSW', 'Three']);
});

test('a picked place stays the next day; home and GPS start from home', () => {
  const far = { lat: -30, lng: 150, name: 'Homebush-like place' };
  assert.equal(nextDayStart(far, HOME), far);
  assert.equal(nextDayStart({ ...far, name: 'My location' }, HOME), HOME);
  assert.equal(nextDayStart({ ...far, name: 'Home, Old place' }, HOME), HOME);
  assert.equal(nextDayStart(undefined, HOME), HOME);
  // Start points the app itself used before anyone set a home.
  for (const name of ['Sydney', 'Wahroonga']) assert.equal(nextDayStart({ ...far, name }, HOME), HOME);
  const searched = { ...far, name: 'Wahroonga, New South Wales, AU' };
  assert.equal(nextDayStart(searched, HOME), searched);
});
