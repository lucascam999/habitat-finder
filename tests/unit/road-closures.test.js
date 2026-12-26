import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSchema } from '../../src/data.js';
import { validate } from '../../src/validate.js';
import { readJson } from './helpers.js';

// Every spot must be reachable today: the whole drive in has to be open.
// data/road-closures.json lists closures that cut country off, each with
// boxes [west, south, east, north]. No spot may park or start inside one.

const closures = readJson('data/road-closures.json');
const schema = buildSchema(readJson('schemas/road-closures.schema.json'), readJson('schemas/common.json'));
const spots = readJson('data/spots.json').spots;
const routes = readJson('data/routes.json').routes;

const inside = ([w, s, e, n], lat, lng) => lng >= w && lng <= e && lat >= s && lat <= n;

test('road closures match their schema', () => {
  for (const c of closures.closures) {
    const errors = validate(c, { ...schema.$defs.record, $defs: schema.$defs });
    assert.deepEqual(errors, [], `${c.id}: ${JSON.stringify(errors)}`);
    for (const [w, s, e, n] of c.cutsOff) assert.ok(w < e && s < n, `${c.id}: box must be west, south, east, north`);
  }
});

test('no spot parks or starts inside country a road closure cuts off', () => {
  const bad = [];
  const startOf = new Map(routes.map((r) => [r.id, r.options?.[0]?.path?.[0]]));
  for (const s of spots) {
    const points = [[s.parking.lat, s.parking.lng, 'parking'], [s.location.lat, s.location.lng, 'location']];
    const start = startOf.get(s.id);
    if (start) points.push([start[0], start[1], 'route start']);
    for (const c of closures.closures) {
      for (const box of c.cutsOff) {
        for (const [lat, lng, what] of points) {
          if (inside(box, lat, lng)) bad.push(`${s.id}: ${what} is cut off by ${c.id} (${c.road})`);
        }
      }
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});
