// Spot names (Lucas, 26 Dec): short enough for one line on a phone, with the
// suburb in its own field shown small under the name, and no "dusk" label on
// walks that can be walked after dark. Ids never change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

const spots = readJson('data/spots.json').spots;
export const NAME_MAX = 32;
// Names that can't be cut further. Add one only with a reason.
const LONG_OK = new Map([]);
// Walks or cruises that really are dusk only: the car is parked behind the
// West Head gate, which locks at 8:30pm in daylight saving.
const DUSK_OK = new Set(['america-bay-track-dusk', 'bairne-track-dusk', 'topham-track-dusk', 'waratah-track-dusk', 'willunga-trig-dusk', 'west-head-rd-dusk-cruise']);

test(`every spot name fits on one line (${NAME_MAX} characters or fewer)`, () => {
  const bad = spots.filter((s) => s.name.length > NAME_MAX && !LONG_OK.has(s.id)).map((s) => `${s.id}: "${s.name}" is ${s.name.length} characters; move the park or suburb out (the suburb field shows it)`);
  assert.deepEqual(bad, []);
});

test('spot names are unique', () => {
  const seen = new Map();
  const bad = [];
  for (const s of spots) {
    const k = s.name.toLowerCase();
    if (seen.has(k)) bad.push(`${s.id} and ${seen.get(k)} are both "${s.name}"`);
    seen.set(k, s.id);
  }
  assert.deepEqual(bad, []);
});

test('every spot has a suburb, kept out of the name', () => {
  const bad = [];
  for (const s of spots) {
    if (!s.suburb) bad.push(`${s.id}: no suburb`);
  }
  assert.deepEqual(bad, []);
});

test('no "dusk" label on a walk that can be walked after dark', () => {
  const bad = spots.filter((s) => /dusk/i.test(s.name) && !DUSK_OK.has(s.id)).map((s) => `${s.id}: "${s.name}"`);
  const text = spots.filter((s) => !DUSK_OK.has(s.id)).flatMap((s) => [...(s.howTo || []), ...(s.hazards || [])].filter((t) => /dusk walk/i.test(t)).map((t) => `${s.id}: "${t}"`));
  assert.deepEqual([...bad, ...text], []);
});
