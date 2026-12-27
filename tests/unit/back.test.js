// The phone's back button: closes what is on top, and only then leaves the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walkGuard, watchBack } from '../../src/back.js';

const setup = (layers) => {
  const live = [];
  class Watcher { constructor() { live.push(this); } destroy() { live.splice(live.indexOf(this), 1); } }
  const taps = [];
  const doc = { addEventListener: (kind, fn) => { if (kind === 'click') taps.push(fn); } };
  const back = watchBack(layers, { Watcher, doc, later: (fn) => fn() });
  return { ...back, live, tap: () => taps.forEach((f) => f()), press: () => { const w = live.pop(); w?.onclose(); return Boolean(w); } };
};

test('back closes the top layer first, then the next, then leaves', () => {
  const open = { help: true, filter: true };
  const layer = (k) => ({ open: () => open[k], close: () => { open[k] = false; } });
  const b = setup([layer('help'), layer('filter')]);
  assert.equal(b.live.length, 1);
  assert.ok(b.press());
  assert.deepEqual(open, { help: false, filter: true });
  assert.ok(b.press());
  assert.deepEqual(open, { help: false, filter: false });
  assert.equal(b.press(), false, 'nothing left to close: the phone does what it always did');
});

test('a panel closed by hand no longer catches back', () => {
  let open = true;
  const b = setup([{ open: () => open, close: () => {} }]);
  open = false;
  b.tap();
  assert.equal(b.live.length, 0);
  assert.equal(b.closeTop(), false);
});

test('a walk being recorded: the first back warns, the second leaves, later it warns again', () => {
  let at = 0;
  const said = [];
  const guard = walkGuard(() => true, (ms) => said.push(ms), { ms: 4000, now: () => at });
  const b = setup([guard]);
  assert.ok(b.press());
  assert.deepEqual(said, [4000]);
  assert.equal(b.press(), false);
  at = 5000;
  b.check();
  assert.ok(b.press());
  assert.equal(said.length, 2);
});
