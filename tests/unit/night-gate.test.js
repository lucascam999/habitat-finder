// Gates that can lock the car in or out overnight, and what the spot page says.
// Every spot has to say so in parking.nightGate, and the mapped gates between
// the car and the main road (scripts/feasibility/gates.py) must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { candidates, DEFAULT_FILTER } from '../../src/spot-filter.js';
import { packSpot, unpackSpots, numbered } from '../../src/spot-index.js';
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

test('Late night keeps only spots known to stay open, at night only', () => {
  const spot = (id, parking = {}, more = {}) => ({
    id, methods: ['trail'], difficulty: { level: 'easy' }, location: { lat: -33.87, lng: 151.21 }, parking,
    zones: [{ targets: [{ speciesId: 'a', group: 'frogs', likelihood: 'likely' }, { speciesId: 'b', group: 'dusk', likelihood: 'likely' }] }], ...more
  });
  const none = { nightGate: { status: 'none' } };
  const all = [spot('open', none), spot('locks', { nightGate: { status: 'locks' } }), spot('unknown', { nightGate: { status: 'unknown' } }), spot('unsaid'),
    spot('inside', { ...none, insideGate: true }), spot('road', none, { openHoursOnly: { reason: 'x' } })];
  const ids = (patch) => candidates(all, { ...DEFAULT_FILTER, ...patch }).map((s) => s.id);
  assert.equal(DEFAULT_FILTER.late, false);
  assert.deepEqual(ids({ late: true }), ['open']);
  assert.deepEqual(ids({}), ['open', 'locks', 'unknown', 'unsaid', 'inside']);
  assert.equal(ids({ late: true, time: 'day' }).length, 6);
});

test('Late night is the same for a spot that has not loaded yet', () => {
  const names = { species: numbered(), access: numbered(), subareas: numbered(), areas: numbered() };
  const packed = spots.map((s) => packSpot(s, { names, area: 'x' }));
  const light = unpackSpots({ spots: packed, species: names.species.all(), access: names.access.all().map((x) => [x]), subareas: names.subareas.all().map((x) => [x]), areas: names.areas.all() });
  const late = { ...DEFAULT_FILTER, late: true, radiusKm: Infinity };
  assert.deepEqual(candidates(light, late).map((s) => s.id), candidates(spots, late).map((s) => s.id));
});

test('West Head: parked past the gate is locked in, and the Centre Trail pull-off is not', () => {
  // West Head Road north of its gate at McCarrs Creek, up to the lookout.
  const past = spots.filter(({ parking: p }) => p.lat > -33.65 && p.lat < -33.565 && p.lng > 151.25 && p.lng < 151.315);
  assert.ok(past.length >= 15);
  assert.deepEqual(past.filter((s) => s.parking.nightGate.status !== 'locks' || s.accessId !== 'kcnp-west-head').map((s) => s.id), []);
  assert.equal(spots.find((s) => s.id === 'west-head-rd-night-walk').parking.nightGate.status, 'none');
});

test('two walks from the same car park give the same answer', () => {
  const walks = spots.filter((s) => !s.methods.includes('road-cruise'));
  const bad = [];
  const cells = new Map();
  for (const s of walks) {
    const [y, x] = [Math.floor(s.parking.lat * 2000), Math.floor(s.parking.lng * 2000)];
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) for (const o of cells.get(`${y + dy},${x + dx}`) || []) {
      const m = Math.hypot((s.parking.lat - o.parking.lat) * 111000, (s.parking.lng - o.parking.lng) * 92000);
      if (m < 30 && s.parking.nightGate.status !== o.parking.nightGate.status) bad.push(`${s.id} ${s.parking.nightGate.status}, ${o.id} ${o.parking.nightGate.status}`);
    }
    cells.set(`${y},${x}`, [...(cells.get(`${y},${x}`) || []), s]);
  }
  assert.deepEqual(bad, []);
});
