// Spots outside NSW: the state on each record, and the wording that changes with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readJson } from './helpers.js';
import { STATES, clockNote, stateOf } from '../../src/states.js';
import { pollutionView } from '../../src/spot-habitat.js';

const borders = readJson('scripts/states/borders.json').states;
const inRing = (x, y, ring) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
};
const within = (x, y, g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(([outer, ...holes]) => inRing(x, y, outer) && !holes.some((h) => inRing(x, y, h)));
const stateAt = (lat, lng) => Object.keys(borders).find((s) => within(lng, lat, borders[s]));

test('state borders: towns on either side of each border', () => {
  for (const [lat, lng, want] of [[-35.28, 149.13, 'ACT'], [-35.353, 149.234, 'NSW'], [-28.178, 153.537, 'NSW'], [-28.17, 153.52, 'QLD'], [-36.13, 146.89, 'VIC'], [-36.07, 146.91, 'NSW'], [-28.348, 152.965, 'NSW'], [-16.92, 145.77, 'QLD']]) assert.equal(stateAt(lat, lng), want, `${lat}, ${lng}`);
});

test('every spot names its state, by where the car is parked', () => {
  const bad = [];
  for (const s of readJson('data/spots.json').spots) {
    const at = stateAt(s.parking.lat, s.parking.lng);
    // The borders here are simplified, so a car within 30 m of the line may be on either side.
    const says = s.state ?? 'NSW';
    const onLine = [[0.00027, 0], [-0.00027, 0], [0, 0.00033], [0, -0.00033]].some(([y, x]) => stateAt(s.parking.lat + y, s.parking.lng + x) === says);
    if (at && at !== says && !onLine) bad.push(`${s.id}: parked in ${at}, says ${s.state ?? 'NSW (no state)'}`);
  }
  assert.deepEqual(bad, []);
});

test('every state with maps set up has its own wording and credits', () => {
  for (const state of Object.keys(STATES)) {
    const f = `scripts/states/${state.toLowerCase()}.py`;
    if (!existsSync(f)) continue;
    const text = readFileSync(f, 'utf8');
    // Its own function, or one it takes from osm.py or national.py.
    for (const name of ['roads', 'contours', 'creeks', 'water_areas', 'falls', 'estuary', 'salt_marsh', 'estate', 'zoning', 'lots', 'geology', 'fires', 'no_entry', 'aboriginal_places', 'pollution_sources', 'locality', 'ground', 'SOURCES', 'CREDITS']) assert.match(text, new RegExp(`^(def ${name}\\(|[\\w, ]*\\b${name}\\b[\\w, ]* = )`, 'm'), `${f} has no "${name}"`);
  }
});

test('the scripts read every state file', () => {
  const out = execFileSync('python3', ['-I', '-c', `
import ast, pathlib
for f in pathlib.Path('scripts/states').glob('*.py'): ast.parse(f.read_text())
print('ok')`], { encoding: 'utf8' });
  assert.equal(out.trim(), 'ok');
});

test('clock note: only where the local clock differs from Sydney that night', () => {
  assert.equal(clockNote({}, '2026-12-27'), null);
  assert.equal(clockNote({ state: 'VIC' }, '2026-12-27'), null);
  assert.match(clockNote({ state: 'QLD' }, '2026-12-27'), /Clocks in Queensland are an hour behind/);
  assert.match(clockNote({ state: 'WA' }, '2026-12-27'), /Times here are local. Clocks in Western Australia are 3 hours behind Sydney/);
  assert.match(clockNote({ state: 'SA' }, '2026-12-27'), /South Australia are 30 minutes behind the times shown here/);
  assert.equal(clockNote({ state: 'QLD' }, '2026-07-01'), null, 'no daylight saving in winter');
});

test('pollution outside NSW: its own words, and no list is never read as none', () => {
  const view = (pollution, state) => pollutionView({ id: 's', options: [{ id: 'a', pollution }] }, 'a', [], stateOf({ state }));
  const qld = view({ sources: [], smallHit: 0 }, 'QLD');
  assert.doesNotMatch(qld.note, /EPA/);
  assert.match(qld.note, /no public map of contaminated or PFAS sites/);
  assert.match(view({ sources: [], smallHit: 0, unknown: true }, 'ACT').note, /unknown/);
});

test('a plain carpet python is a Diamond Python in East Gippsland and the inland one in the Mallee', async () => {
  const { isInland } = await import('../../src/scoring/local.js');
  assert.equal(isInland(-37.68, 148.55), false);
  assert.equal(isInland(-36.65, 144.22), true);
  assert.equal(isInland(-36.4, 148.4), true, 'north of 37.2 S the old line holds');
  assert.equal(isInland(-25.06, 148.23), false, 'Carnarvon Gorge has the coastal one');
  assert.equal(isInland(-23.34, 150.58), false, 'so does Rockhampton');
  assert.equal(isInland(-29.5, 147), true);
});

test("White's Skink: an old southern name east of Cape Conran means the northern animal", async () => {
  const { taxonMap } = await import('../../src/scoring/local.js');
  const both = [{ id: 'north', inatTaxonId: 1677839 }, { id: 'south', inatTaxonId: 38592 }];
  assert.equal(taxonMap(both, -37.53, 149.74).get(38592), 'north');
  assert.equal(taxonMap(both, -37.8, 148.74).get(38592), 'south');
  assert.equal(taxonMap(both, -37.2, 142.4).get(38592), 'south');
  assert.equal(taxonMap(both).get(38592), 'south', 'with no place, a record keeps its own name');
});
