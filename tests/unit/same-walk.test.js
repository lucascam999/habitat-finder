import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOGS_KEY, readStore } from '../../src/log-core.js';
import { MY_STOPS_KEY, createMyStops } from '../../src/my-stops.js';
import { SAME_WALK, loadSaved, spotNow } from '../../src/saved.js';

const storage = (o) => { const m = new Map(Object.entries(o)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const [old, now] = Object.entries(SAME_WALK)[0];

test('every joined spot points at one that is still listed, and is gone itself', () => {
  const ids = new Set(JSON.parse(readFileSync('data/spots.json', 'utf8')).spots.map((s) => s.id));
  for (const [from, to] of Object.entries(SAME_WALK)) { assert.ok(ids.has(to), to); assert.ok(!ids.has(from), from); }
});

test('a star on a joined spot moves to the one kept, once', () => {
  assert.deepEqual(loadSaved(storage({ 'hf.savedSpots.v1': JSON.stringify([old, 'another-spot', now]) })), [now, 'another-spot']);
});

test('a walk logged at a joined spot moves with its own id unchanged', () => {
  const logs = readStore(storage({ [LOGS_KEY]: JSON.stringify([{ id: `2026-12-31-${old}`, spotId: old }]) }), LOGS_KEY, []);
  assert.deepEqual(logs, [{ id: `2026-12-31-${old}`, spotId: now }]);
});

test('own stops move too, and links to the old spot open the one kept', () => {
  const stop = { spotId: old, type: 'trees', name: 'Made up', lat: -33, lng: 151, seenOn: '2026-12-31', at: 1 };
  assert.equal(createMyStops({ storage: storage({ [MY_STOPS_KEY]: JSON.stringify({ a: stop }) }) }).forSpot(now).length, 1);
  assert.equal(spotNow(old), now);
  assert.equal(spotNow('another-spot'), 'another-spot');
});
