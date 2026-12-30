// Faults found going through every screen (31 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteRank } from '../../src/scoring/site.js';
import { planDays } from '../../src/planner.js';
import { gateWarning } from '../../src/spot-detail.js';
import { STATES } from '../../src/states.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('a list of spots runs in the order of the scores it shows', () => {
  const sites = [{ ten: 5.6, value: 0.9 }, { ten: 5.9, value: 0.2 }, { ten: 5.6, value: 0.95 }];
  assert.deepEqual([...sites].sort((a, b) => siteRank(b) - siteRank(a)), [sites[1], sites[2], sites[0]]);
  const rows = sites.map((site, i) => ({ date: '2026-12-31', spot: { id: `s${i}` }, score: { groups: {}, vetoes: [] }, site }));
  const [day] = planDays(rows, ['2026-12-31'], 'night', (r) => ({ ...r.site, part: 'night' }), () => null, 'night');
  assert.deepEqual(day.ranked.map((x) => x.row.spot.id), ['s1', 's2', 's0']);
});

test('a gate the walk never meets gives no warning', () => {
  const hours = { daylightSaving: { open: '06:00', close: '20:30' }, standard: { open: '06:00', close: '18:00' } };
  const gate = { closure: 'vehicle-gate', hours };
  const at = new Date('2027-01-10T08:00:00Z');
  const walk = { methods: ['trail'], route: { kind: 'walking-track' }, parking: { nightGate: { status: 'none' } } };
  assert.equal(gateWarning(walk, gate, at), null);
  assert.ok(gateWarning({ ...walk, parking: { ...walk.parking, insideGate: true } }, gate, at), 'parked inside it');
  assert.ok(gateWarning({ ...walk, parking: { nightGate: { status: 'unknown' } } }, gate, at), 'nobody knows');
  assert.ok(gateWarning({ ...walk, route: { kind: 'public-road' } }, gate, at), 'the walk is the road behind it');
});

test('no species page shows a source by its file name', () => {
  const codes = JSON.parse(read('data/species-profiles.json'));
  const list = Array.isArray(codes) ? codes : Object.values(codes).find(Array.isArray);
  const bad = list.filter((p) => /\(evidence:|\([a-z]+(-[a-z]+)*-\d{4}\)/.test(p.triggers?.text ?? '')).map((p) => p.id);
  assert.deepEqual(bad, []);
});

test('the welcome and help pages name every state with spots', () => {
  for (const [id, s] of Object.entries(STATES)) {
    if (!s.filled) continue;
    for (const page of ['src/welcome.js', 'src/help.js']) assert.ok(read(page).includes(s.name), `${page} leaves out ${id}`);
  }
});
