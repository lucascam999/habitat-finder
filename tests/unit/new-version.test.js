// An app left open notices a newer version (src/new-version.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markTried, newerVersion, versionIn } from '../../src/new-version.js';

const page = (v) => async () => ({ ok: true, text: async () => `<script type="module" src="src/main.js?v=${v}"></script>` });
const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('reads the version stamped on main.js', () => {
  assert.equal(versionIn('https://x.test/app/src/main.js?v=948fd605'), '948fd605');
  assert.equal(versionIn('http://127.0.0.1/src/main.js'), null);
});

test('offers a newer version once, and never when unsure', async () => {
  const store = box();
  assert.equal(await newerVersion('a1', { get: page('a1'), store }), null);
  assert.equal(await newerVersion('a1', { get: page('b2'), store }), 'b2');
  markTried('b2', store);
  assert.equal(await newerVersion('a1', { get: page('b2'), store }), null);
  assert.equal(await newerVersion(null, { get: page('b2'), store: box() }), null);
  assert.equal(await newerVersion('a1', { get: async () => { throw new Error('no signal'); }, store: box() }), null);
  assert.equal(await newerVersion('a1', { get: async () => ({ ok: false }), store: box() }), null);
});
