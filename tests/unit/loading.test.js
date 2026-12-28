import test from 'node:test';
import assert from 'node:assert/strict';
import { crept, trackLoading } from '../../src/loading.js';

/** A page with its own clock, whose requests are answered by hand. */
function page() {
  let now = 0;
  let id = 0;
  const timers = new Map();
  const heard = {};
  const open = [];
  const classes = new Set();
  const fill = { style: {}, offsetWidth: 0 };
  const line = { dataset: {}, querySelector: () => fill, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
  const win = {
    performance: { now: () => now },
    setTimeout: (run, ms, ...args) => { timers.set(++id, { at: now + ms, run: () => run(...args) }); return id; },
    clearTimeout: (n) => timers.delete(n),
    addEventListener: (kind, run) => { heard[kind] = run; },
    fetch: () => new Promise((done) => { open.push(done); })
  };
  const seen = [];
  const pass = async (ms) => {
    for (const until = now + ms; now < until;) {
      now += 10;
      for (const [n, t] of [...timers]) if (t.at <= now) { timers.delete(n); t.run(); }
      await null; await null; await null;
      if (classes.has('on')) seen.push(parseFloat(fill.style.width));
    }
  };
  return { win, line, seen, pass, tap: () => heard.click(), answer: () => open.shift()({}), shown: () => classes.has('on') };
}
const onlyForward = (list) => list.every((v, i) => !i || v >= list[i - 1]);

test('while the app opens the line creeps forward and never goes back, however many requests follow each other', async () => {
  const p = page();
  let ready = false;
  trackLoading(p.line, p.win, () => ready);
  for (let i = 0; i < 6; i++) {
    p.win.fetch(`data/a${i}.json`);
    p.win.fetch(`data/b${i}.json`);
    await p.pass(600);
    p.answer(); p.answer();
    await p.pass(500); // working something out, nothing asked for
  }
  assert.equal(p.shown(), true);
  ready = true;
  await p.pass(320);
  assert.equal(p.seen.at(-1), 100);
  assert.ok(onlyForward(p.seen), p.seen.join(' '));
  await p.pass(500);
  assert.equal(p.shown(), false);
});

test('work in the background never shows the line, and what a tap asks for does', async () => {
  const p = page();
  trackLoading(p.line, p.win, () => true);
  p.win.fetch('data/areas/hunter.json');
  await p.pass(3000);
  assert.equal(p.shown(), false);
  p.tap();
  p.win.fetch('https://example.test/data/habitat/overview/1_2.json.gz'); // the map's own pieces
  await p.pass(1000);
  assert.equal(p.shown(), false);
  p.tap();
  p.win.fetch('records/routes/a.json');
  await p.pass(1000);
  assert.equal(p.shown(), true);
  p.win.fetch('data/later.json'); // nothing to do with the tap: it does not hold the line up
  p.answer(); p.answer(); p.answer();
  await p.pass(1000);
  assert.equal(p.shown(), false);
});

test('the line slows down and never says it is done before it is', () => {
  assert.ok(crept(1000) < crept(5000) && crept(5000) < crept(20000) && crept(1e6) <= 95);
});
