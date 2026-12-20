import test from 'node:test';
import assert from 'node:assert/strict';
import { cruiseRoads, planLoop, directionsLink, MAX_WAYPOINTS, hm } from '../../src/cruise.js';

// Made-up roads near a made-up start point.
const origin = { lat: -33.7, lng: 151.1 };
const road = (id, path, ret, opts = {}) => ({
  spot: { id, name: `${id} night cruise`, methods: ['road-cruise'], accessId: opts.access || 'open', parking: opts.parking || { name: `${id} car park`, lat: path[0][0], lng: path[0][1] }, zones: [{ targets: [{ speciesId: 'x', group: opts.group || 'snakes' }] }] },
  route: { options: [{ mode: 'cruise', return: ret, lengthKm: opts.km || 5, path, stops: [{ kind: 'road-crossing', title: `${id} creek`, at: path[1] }] }] }
});
const A = road('a', [[-33.71, 151.11], [-33.72, 151.12], [-33.73, 151.13]], 'one-way');
const B = road('b', [[-33.65, 151.2], [-33.64, 151.21], [-33.63, 151.22]], 'same-way');
const GATED = road('gated', [[-33.68, 151.15], [-33.67, 151.16]], 'same-way', { access: 'gate' });
const DUSK = road('dusk', [[-33.69, 151.12], [-33.68, 151.13]], 'same-way', { group: 'dusk' });
const access = { open: { roadCruiseLegal: true, closure: 'none' }, gate: { roadCruiseLegal: true, closure: 'vehicle-gate' } };
const all = [A, B, GATED, DUSK];
const roads = (value = () => 0.5) => cruiseRoads(all.map((r) => r.spot), (s) => all.find((r) => r.spot.id === s.id).route, (s) => access[s.accessId], value, (t) => t.group !== 'dusk');

test('only legal night roads outside vehicle gates, with a chance tonight', () => {
  assert.deepEqual(roads().map((r) => r.spot.id).sort(), ['a', 'b']);
  assert.deepEqual(roads((s) => (s.id === 'a' ? 0 : 0.5)).map((r) => r.spot.id), ['b']);
});

test('loop starts at the nearer road, drives out-and-back roads both ways, comes home', () => {
  const loop = planLoop(origin, roads());
  assert.deepEqual(loop.run.map((r) => r.spot.id), ['a', 'b']);
  const cruise = loop.legs.filter((l) => l.kind === 'cruise');
  assert.equal(cruise[1].km, 10); // same-way: 5 km out and back
  assert.equal(loop.legs.at(-1).kind, 'link');
  assert.ok(loop.minutes > 0 && loop.km > 15);
  assert.deepEqual(loop.stops.filter((s) => s.kind === 'search').map((s) => s.title), ['a car park', 'b car park']);
  assert.equal(loop.stops.filter((s) => s.kind === 'slow').length, 2);
});

test('directions link stays within the phone browser waypoint limit', () => {
  const loop = planLoop(origin, roads());
  const url = new URL(directionsLink(origin, loop.waypoints));
  assert.equal(url.hostname, 'www.google.com');
  assert.ok(url.searchParams.get('waypoints').split('|').length <= MAX_WAYPOINTS);
  assert.equal(url.searchParams.get('origin'), url.searchParams.get('destination'));
});

test('hm rounds to 5 minutes', () => {
  assert.equal(hm(131), '2 h 10 min');
  assert.equal(hm(42), '40 min');
  assert.equal(hm(120), '2 h');
});

test('no roads, no loop', () => {
  assert.equal(planLoop(origin, []), null);
});
