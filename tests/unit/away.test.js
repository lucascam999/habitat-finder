// Coming back to the app (src/away.js) and the place it opens at (src/reopen.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LONG_AWAY_MS, onReturn } from '../../src/away.js';
import { howOpened, lastPlace } from '../../src/reopen.js';
import { follow, PULL_PX } from '../../src/pull.js';

test('only an hour or more out of sight counts as a long time away', () => {
  let tell; let at = 0;
  const doc = { visibilityState: 'visible', addEventListener: (_, f) => { tell = f; } };
  const got = [];
  onReturn((long) => got.push(long), { doc, now: () => at });
  const away = (ms) => { doc.visibilityState = 'hidden'; tell(); at += ms; doc.visibilityState = 'visible'; tell(); };
  at += 5 * LONG_AWAY_MS; // open on screen all day is not away
  away(1000);
  away(LONG_AWAY_MS - 1);
  away(LONG_AWAY_MS);
  away(1000);
  assert.deepEqual(got, [false, false, true, false]);
});

const box = (v) => { const m = new Map(v ? [['hf-place', JSON.stringify(v)]] : []); return { getItem: (k) => m.get(k) ?? null, removeItem: (k) => m.delete(k) }; };
test('a refresh or a dropped app goes back to its place, a fresh start does not', () => {
  const p = { view: 'plan', at: 1000 };
  assert.deepEqual(lastPlace('refresh', { store: box(p), phone: box(), now: 1e9 }), p);
  assert.deepEqual(lastPlace('dropped', { store: box(), phone: box(p), now: 2000 }), p);
  assert.deepEqual(lastPlace('dropped', { store: box(), phone: box(p), now: 1e9 }), {});
  assert.deepEqual(lastPlace(null, { store: box(), phone: box(p), now: 2000 }), {});
});

test('tells a dropped app from a refresh and a fresh start', () => {
  const perf = (type) => ({ getEntriesByType: () => [{ type }] });
  assert.equal(howOpened({ perf: perf('navigate'), doc: { cookie: '' } }), null);
  assert.equal(howOpened({ perf: perf('reload'), doc: { cookie: '' } }), 'refresh');
  assert.equal(howOpened({ perf: perf('navigate'), doc: { cookie: '', wasDiscarded: true } }), 'dropped');
  const doc = { cookie: 'a=2; hf-back=1' };
  assert.equal(howOpened({ perf: perf('navigate'), doc }), 'dropped');
  assert.match(doc.cookie, /Max-Age=0/);
});

test('a pull has to be a real one', () => {
  assert.equal(follow(-50), 0);
  assert.ok(follow(100) < PULL_PX && follow(200) >= PULL_PX && follow(900) < PULL_PX * 1.5);
});
