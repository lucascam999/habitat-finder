// Every spot with a real stretch of dirt on the way in, or a road a normal car
// can't take, says so in parking.roadIn, and the app words each kind one way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { roadInNote } from '../../src/road-in.js';

const spots = readJson('data/spots.json').spots;
const checks = new Map(readJson('data/feasibility.json').checks.map((c) => [c.id, c]));

test('a spot with 1 km or more of dirt road in says so, with the measured length', () => {
  const bad = [];
  for (const s of spots) {
    const m = checks.get(s.id)?.dirtOnDriveM;
    const r = s.parking.roadIn;
    if (m === undefined) { bad.push(`${s.id}: dirt never measured, run python3 -I scripts/feasibility/dirt.py ${s.id} --save`); continue; }
    if (m >= 1000 && !r) bad.push(`${s.id}: ${m} m of dirt road in, so add parking.roadIn`);
    if (r && (r.level === 'unsealed') !== Boolean(r.normalCar)) bad.push(`${s.id}: normalCar goes with level unsealed, and only with it`);
    if (r?.normalCar === 'fine' && /MapServer/.test(r.source.url)) bad.push(`${s.id}: the state road map does not say a normal car is fine`);
    if (r && m >= 1000 && r.dirtKm !== Math.round(m / 1000)) bad.push(`${s.id}: dirtKm is ${r.dirtKm}, measured ${m} m`);
    if (r && !(m >= 1000) && r.dirtKm) bad.push(`${s.id}: dirtKm is set but only ${m} m was measured`);
  }
  assert.deepEqual(bad, []);
});

test('4WD advice about getting there is in parking.roadIn, not loose text', () => {
  const loose = /4WD only|(needs?|needed|recommend\w*|advised|suits)[^.]*(4WD|four-wheel drive)|(4WD|four-wheel drive)[^.]*(needed|recommended|advised|when wet)/i;
  const bad = spots.filter((s) => !s.parking.roadIn && [s.parking.note, s.difficulty.surface, ...s.hazards].some((t) => loose.test(t || ''))).map((s) => s.id);
  assert.deepEqual(bad, []);
});

test('the same kind of road gets the same words', () => {
  const at = (roadIn) => roadInNote({ parking: { roadIn: { source: { url: 'https://example.org' }, ...roadIn } } });
  assert.equal(roadInNote({ parking: {} }), null);
  assert.equal(at({ level: '4wd-only' }).title, '4WD only');
  assert.equal(at({ level: '4wd-advised', wet: '4wd' }).title, '4WD or AWD advised, needs a 4WD when wet');
  assert.equal(at({ level: 'unsealed', wet: 'dry-only' }).title, 'Unsealed road, dry weather only');
  assert.match(at({ level: 'unsealed', dirtKm: 12 }).text, /^About 12 km of dirt road before you park\. /);
  assert.match(at({ level: 'unsealed', normalCar: 'fine', wet: '4wd' }).text, /a normal car is fine when it's dry\.$/);
  assert.match(at({ level: 'unsealed', normalCar: 'not-confirmed' }).text, /not confirmed\.$/);
  assert.equal(at({ level: 'unsealed' }).strong, false);
  assert.equal(at({ level: 'unsealed', wet: 'can-close' }).strong, true);
});
