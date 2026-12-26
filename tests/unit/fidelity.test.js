// Repeat records near a walk lift species that stay put (26 Dec 2026). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterVisits, defaultFidelity, visitLift, VISIT_LIFT } from '../../src/scoring/fidelity.js';
import { countVisits, nearWalk } from '../../src/scoring/local.js';

const spot = { id: 'test-walk', location: { lat: -33.5, lng: 151.0 } };
const route = { id: 'test-walk', options: [{ id: 'main', path: [[-33.5, 151.0], [-33.5, 151.01]] }] };
const species = [
  { id: 'test-frog', group: 'frogs', family: 'Myobatrachidae', scientificName: 'Testus ranus', inatTaxonId: 1 },
  { id: 'test-snake', group: 'snakes', family: 'Elapidae', scientificName: 'Testus anguis', inatTaxonId: 2 },
  { id: 'test-big-skink', group: 'dusk', family: 'Scincidae', scientificName: 'Tiliqua testus', inatTaxonId: 3 },
  { id: 'test-small-skink', group: 'dusk', family: 'Scincidae', scientificName: 'Lampropholis testus', inatTaxonId: 4 },
];
const obs = (taxon, user, day, location = '-33.5005,151.005', extra = {}) => ({ taxon: { id: taxon, ancestor_ids: [] }, user: { id: user }, observed_on: day, location, positional_accuracy: 20, obscured: false, ...extra });

test('visits count different days or people near the walk, once each', () => {
  const v = countVisits([
    obs(1, 'a', '2025-01-01'), obs(1, 'a', '2025-01-01'), obs(1, 'a', '2025-01-01'), // one night's photos
    obs(1, 'b', '2025-01-01'), obs(1, 'a', '2025-02-01'),
    obs(1, 'c', '2025-03-01', '-33.52,151.005'), // 2 km off the walk
    obs(1, 'd', '2025-03-02', '-33.5005,151.005', { obscured: true }), // hidden position
    obs(1, 'e', '2025-03-03', '-33.5005,151.005', { positional_accuracy: 2000 }),
    obs(2, 'a', '2025-01-01'),
  ], species, spot, route);
  assert.deepEqual(v, { 'test-frog': 3, 'test-snake': 1 });
  assert.ok(nearWalk(-33.5005, 151.005, spot, route));
  assert.ok(!nearWalk(-33.52, 151.005, spot, route));
});

test('species that stay put are lifted most; none means unchanged', () => {
  assert.equal(defaultFidelity(species[0]), 'high');
  assert.equal(defaultFidelity(species[1]), 'low');
  assert.equal(defaultFidelity(species[2]), 'medium');
  assert.equal(defaultFidelity(species[3]), 'high');
  const lift = visitLift(species, [{ id: 'test-snake', movement: { fidelity: 'high' } }]);
  assert.equal(lift('test-snake'), VISIT_LIFT.high, 'a sourced value wins over the default');
  assert.equal(afterVisits(0.35, 0, 0.4), 0.35, 'no visits: never marked down');
  assert.ok(Math.abs(afterVisits(0.35, 3, VISIT_LIFT.high) - 0.8596) < 1e-4);
  assert.ok(afterVisits(0.35, 3, VISIT_LIFT.high) > afterVisits(0.35, 3, VISIT_LIFT.low));
});
