// Gates that can lock the car in or out overnight, and what the spot page says.
// Every spot has to say so in parking.nightGate, and the mapped gates between
// the car and the main road (scripts/feasibility/gates.py) must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { accessLine, gateUnknown, gateWarning } from '../../src/spot-detail.js';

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

test('every gate that locks is a warning on the spot page, and every unknown one is said there', () => {
  const access = new Map(readJson('data/access.json').access.map((a) => [a.id, a]));
  const bad = [];
  for (const s of spots) {
    const { status, why } = s.parking.nightGate;
    const summer = gateWarning(s, access.get(s.accessId), new Date('2027-01-10T08:00:00Z'));
    const winter = gateWarning(s, access.get(s.accessId), new Date('2027-07-10T08:00:00Z'));
    if (status === 'locks') for (const g of [summer, winter]) if (!g || !/\d ?[ap]m|sunset|business hours|locked day and night/.test(`${g.title} ${g.text}`)) bad.push(`${s.id}: the page does not say when the gate locks`);
    if (status === 'unknown' && !gateUnknown(s)?.includes(why)) bad.push(`${s.id}: the page does not say the gate is unknown`);
    if (status !== 'none' && /No closing time/.test(accessLine(s, access.get(s.accessId)))) bad.push(`${s.id}: says there is no closing time`);
    if (status !== 'unknown' && gateUnknown(s)) bad.push(`${s.id}: says unknown but it is ${status}`);
  }
  assert.deepEqual(bad, []);
});
