// Every walk and cruise must have passed the independent check in
// scripts/feasibility/check.py (see data/feasibility.json), on the route and
// parking pin as they are now. A new or edited spot fails here until it does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readJson } from './helpers.js';
import { buildSchema } from '../../src/data.js';
import { validate } from '../../src/validate.js';
import { problems, unsettled } from '../../src/feasibility.js';

const byId = (list) => new Map(list.map((x) => [x.id, x]));
const spots = readJson('data/spots.json').spots;
const routes = byId(readJson('data/routes.json').routes);
const file = readJson('data/feasibility.json');
const checks = byId(file.checks);

// Same as signature() in check.py.
const signature = (parking, route, o) => {
  const pin = o.parking || parking;
  const points = [[pin.lat, pin.lng], ...o.path, ...(o.accessLeg?.path || []), ...(route.afterGate?.path || [])];
  return createHash('sha1').update(points.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(';')).digest('hex').slice(0, 12);
};

test('feasibility.json matches its schema', () => {
  const schema = buildSchema(readJson('schemas/feasibility.schema.json'), readJson('schemas/common.json'));
  for (const c of file.checks) assert.deepEqual(validate(c, schema.$defs.record, schema), [], c.id);
});

test('every spot has a route that was checked as it is now', () => {
  for (const s of spots) {
    const route = routes.get(s.id);
    const check = checks.get(s.id);
    const run = `run: python3 -I scripts/feasibility/check.py ${s.id}`;
    assert.ok(route?.options.length, `${s.id} has no route, so nobody can say the walk works`);
    assert.ok(check, `${s.id} was never checked, ${run}`);
    assert.deepEqual(check.options.map((o) => [o.id, o.sig]), route.options.map((o) => [o.id, signature(s.parking, route, o)]),
      `${s.id}: the route or parking changed since its check, ${run}`);
  }
});

test('no walk or cruise breaks a limit without a written reason', () => {
  const bad = spots.flatMap((s) => {
    const check = checks.get(s.id);
    return check ? unsettled(problems(s, routes.get(s.id), check), check.reviewed, s.cautions).map((p) => `${s.id} ${p.option || ''}: ${p.text}`) : [];
  });
  assert.deepEqual(bad, []);
});

test('a made-up walk along a main road, behind houses, with a bad pin, is caught', () => {
  const spot = { route: { name: 'Test Track' }, difficulty: { distanceKm: 2 } };
  const route = { options: [{ id: 'a', pick: 'main', lengthKm: 5 }] };
  const good = { parkingToRoadM: 5, options: [{ id: 'a', mode: 'walk', oneWayM: 1000, trackM: 1000, footpathM: 0, streetM: 0, busyM: 0, unmappedM: 0, parkingToStartM: 5, endToBusyRoadM: 100, onNamedTrackPct: 100, housesPct: 10, bushStartM: 40, noEntryM: 0, aboriginalPlace: 'clear', roads: {} }] };
  const near = { ...spot, difficulty: { distanceKm: 5 } };
  assert.deepEqual(problems(near, route, good), []);
  const bad = { parkingToRoadM: 90, afterGateBusyM: 400, options: [{ ...good.options[0], busyM: 700, streetM: 300, unmappedM: 200, parkingToStartM: 160, endToBusyRoadM: 5, onNamedTrackPct: 0, housesPct: 61, bushStartM: 950, accessBusyM: 300, roads: { 'Main Rd': 700 } }] };
  const found = problems(spot, route, bad);
  assert.deepEqual(new Set(found.map((p) => p.issue)), new Set(['parking', 'access-road', 'busy-road', 'streets', 'unmapped', 'start-gap', 'ends-on-road', 'wrong-track', 'houses', 'late-bush', 'length']));
  const { housesPct, ...unmeasured } = good.options[0];
  assert.deepEqual(problems(near, route, { ...good, options: [unmeasured] }).map((p) => p.issue), ['houses']);
  assert.ok(unsettled(found, [{ issue: 'parking' }]).every((p) => p.issue !== 'parking'));
});

test('land no open map shows as public needs a written reason, on the walk, the parking or the drive in', () => {
  const spot = { route: { name: 'Test Track' }, difficulty: {} };
  const route = { options: [{ id: 'a', pick: 'main' }] };
  const walk = { id: 'a', mode: 'walk', oneWayM: 1000, trackM: 1000, footpathM: 0, streetM: 0, busyM: 0, unmappedM: 0, parkingToStartM: 5, endToBusyRoadM: 100, housesPct: 0, bushStartM: 0, noEntryM: 0, aboriginalPlace: 'clear' };
  const check = (more, line = {}) => problems(spot, route, { parkingToRoadM: 5, ...more, options: [{ ...walk, ...line }] }).map((p) => `${p.issue} ${p.option || ''}`.trim());
  assert.deepEqual(check({ parkingUnproven: false, driveUnprovenM: 40 }, { unprovenM: 20 }), []);
  assert.deepEqual(check({ parkingUnproven: null, driveUnprovenM: null }), [], 'not known is not a fault');
  assert.deepEqual(check({ driveUnprovenM: 1179, driveLots: ['1//DP1'] }), ['land']);
  assert.deepEqual(check({ parkingUnproven: true }), ['land']);
  assert.deepEqual(check({}, { unprovenM: 900, unprovenLots: ['1//DP1'] }), ['land a']);
  assert.deepEqual(check({}, { stockReserveM: 300 }), ['stock-reserve a'], 'open to the public by day only');
  assert.deepEqual(unsettled([{ issue: 'stock-reserve' }], [], [{ kind: 'stock-reserve' }]), [], 'settled once the page says so');
});

test('a catchment stops a walk and a cruise; a declared Aboriginal Place needs the land manager page that invites visitors, and passing near one is fine', () => {
  const spot = { route: { name: 'Test Track' }, difficulty: {} };
  const route = { options: [{ id: 'a', pick: 'main' }] };
  const schema = readJson('schemas/feasibility.schema.json');
  const canReview = schema.$defs.record.properties.reviewed.items.properties.issue.enum;
  const walk = { id: 'a', mode: 'walk', oneWayM: 1000, trackM: 1000, footpathM: 0, streetM: 0, busyM: 0, unmappedM: 0, parkingToStartM: 5, endToBusyRoadM: 100, housesPct: 0, bushStartM: 0 };
  const cruise = { id: 'a', mode: 'cruise', oneWayM: 1000, gatesOnRoad: 0, publicCarParks: 1 };
  for (const o of [walk, cruise]) {
    const issues = (more) => problems(spot, route, { parkingToRoadM: 0, options: [{ ...o, ...more }] }).map((p) => p.issue);
    assert.deepEqual(issues({ noEntryM: 0, aboriginalPlace: 'clear' }), []);
    assert.deepEqual(issues({ noEntryM: 1, aboriginalPlace: 'inside' }), ['no-entry', 'aboriginal-inside']);
    assert.deepEqual(issues({ noEntryM: 0, aboriginalPlace: 'near' }), []);
    assert.deepEqual(issues({}), ['no-entry', 'aboriginal-untested']);
  }
  assert.ok(canReview.includes('aboriginal-inside'));
  for (const c of readJson('data/feasibility.json').checks) {
    for (const r of (c.reviewed || []).filter((x) => x.issue === 'aboriginal-inside')) assert.match(r.reason, /https:\/\/\S+/, `${c.id}: link the page that invites visitors`);
  }
  for (const never of ['no-entry', 'aboriginal-untested']) assert.ok(!canReview.includes(never), never);
});
