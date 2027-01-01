// Old army ranges: a walk or drive that enters ground the land manager maps as holding
// unexploded shells says so in red at the top of its page (scripts/feasibility/unexploded.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

const { areas } = readJson('scripts/feasibility/unexploded.json');
const inside = ([lat, lng], ring) => ring.reduce((odd, [a, b], i) => {
  const [c, d] = ring[(i + 1) % ring.length];
  return (a > lat) !== (c > lat) && lng < ((d - b) * (lat - a)) / (c - a) + b ? !odd : odd;
}, false);

test('every walk and drive inside an old army range carries the red warning with the official map', () => {
  const spots = new Map(readJson('data/spots.json').spots.map((s) => [s.id, s]));
  const bad = [];
  let found = 0;
  for (const r of readJson('data/routes.json').routes) for (const area of areas) {
    const hit = (ring) => ring && r.options.some((o) => (o.path ?? []).some((p) => inside(p, ring)));
    const spot = spots.get(r.id);
    if (!hit(area.slight) && !hit(area.high) && !(area.accessId && spot?.accessId === area.accessId)) continue;
    found += 1;
    const c = spot?.cautions?.find((x) => x.kind === 'unexploded');
    if (!c || c.source.url !== area.source.url) bad.push(`${r.id}: needs an unexploded caution`);
    else if (hit(area.high) && !/highly contaminated/.test(c.where)) bad.push(`${r.id}: enters the highly contaminated area and must say so`);
  }
  assert.ok(found, 'no walk found inside: has the shape of the routes changed?');
  assert.deepEqual(bad, []);
});
