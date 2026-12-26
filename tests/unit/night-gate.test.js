// The Late night filter: only spots where no gate can lock the car in or out.
// Every spot has to say so in parking.nightGate, and the mapped gates between
// the car and the main road (scripts/feasibility/gates.py) must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { candidates, staysOpen, whenOf, whenPatch, DEFAULT_FILTER } from '../../src/spot-filter.js';

const spots = readJson('data/spots.json').spots;
const checks = new Map(readJson('data/feasibility.json').checks.map((c) => [c.id, c]));

test('every spot says whether a gate can lock the car in or out', () => {
  const bad = [];
  for (const s of spots) {
    const g = s.parking.nightGate;
    const gates = checks.get(s.id)?.gatesOnDrive;
    if (!g) { bad.push(`${s.id}: parking.nightGate is missing (see CLAUDE.md)`); continue; }
    if ((s.parking.insideGate || s.openHoursOnly) && g.status !== 'locks') bad.push(`${s.id}: behind a gate that locks, so nightGate must be locks`);
    if (g.status !== 'none' && !g.why) bad.push(`${s.id}: say why nightGate is ${g.status}`);
    if (gates === undefined) bad.push(`${s.id}: gates never measured, run python3 -I scripts/feasibility/gates.py ${s.id} --save`);
    else if (g.status === 'none' && !g.why && (gates === null || gates.length)) bad.push(`${s.id}: ${gates ? 'a gate is mapped on the road in' : 'no road out is mapped'}, so say why it cannot shut the car in`);
  }
  assert.deepEqual(bad, []);
});

test('Late night keeps only spots known to stay open, and other choices are unchanged', () => {
  const spot = (id, parking = {}, more = {}) => ({
    id, methods: ['trail'], difficulty: { level: 'easy' }, location: { lat: -33.87, lng: 151.21 }, parking,
    zones: [{ targets: [{ speciesId: 'a', group: 'frogs', likelihood: 'likely' }, { speciesId: 'b', group: 'dusk', likelihood: 'likely' }] }], ...more
  });
  const none = { nightGate: { status: 'none' } };
  const all = [spot('open', none), spot('locks', { nightGate: { status: 'locks' } }), spot('unknown', { nightGate: { status: 'unknown' } }), spot('unsaid'),
    spot('inside', { ...none, insideGate: true }), spot('road', none, { openHoursOnly: { reason: 'x' } })];
  const ids = (patch) => candidates(all, { ...DEFAULT_FILTER, ...patch }).map((s) => s.id);
  assert.deepEqual(ids(whenPatch('late')), ['open']);
  assert.deepEqual(ids(whenPatch('night')), ['open', 'locks', 'unknown', 'unsaid', 'inside']);
  assert.equal(ids(whenPatch('all')).length, 6);
  // A day animal picked while on Late night is looked for by day, everywhere.
  assert.equal(ids({ ...whenPatch('late'), time: 'day' }).length, 6);
  assert.equal(staysOpen(all[3]), false);
  for (const v of ['all', 'day', 'night', 'late']) assert.equal(whenOf({ ...DEFAULT_FILTER, late: true, ...whenPatch(v) }), v);
});
