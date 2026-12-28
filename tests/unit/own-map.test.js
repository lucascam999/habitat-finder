import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LAYERS, styleFor } from '../../src/own-map-style.js';
import { fetchSlice } from '../../src/own-map-store.js';

test('a slice is cut out right whatever the server does with a request for part of a file', async (t) => {
  const file = Buffer.from('0123456789');
  const was = globalThis.fetch;
  t.after(() => { globalThis.fetch = was; });
  const at = { hash: 'x', start: 3, length: 4 };
  const servers = {
    partOnly: (range) => (range ? new Response(file.subarray(3, 7), { status: 206 }) : new Response(file)),
    alwaysWhole: () => new Response(file),
    zippedFirst: (range) => (range ? new Response('zip!', { status: 206, headers: { 'content-encoding': 'gzip' } }) : new Response(file))
  };
  for (const [name, answer] of Object.entries(servers)) {
    globalThis.fetch = async (url, o) => answer(o?.headers?.Range);
    assert.equal(await (await fetchSlice(at)).text(), '3456', name);
  }
  globalThis.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(fetchSlice(at));
});

test('each switch takes its own things off the map, and every colour is in both themes', () => {
  const css = readFileSync('src/themes.css', 'utf8');
  const asked = new Set();
  const look = (off) => styleFor((name) => { asked.add(name); return name; }, Object.fromEntries(LAYERS.map(([n]) => [n, !off.includes(n)])));
  const drawn = (s) => JSON.stringify([[...s.detail, ...s.roads, ...s.trails].map((r) => r.keys), Object.keys(s.points), Object.keys(s.along), Boolean(s.shade), Boolean(s.lines), s.names]);
  const all = drawn(look([]));
  for (const [name] of LAYERS) assert.notEqual(drawn(look([name])), all, name);
  assert.ok(!drawn(look(['roads'])).includes('road.minor'));
  assert.ok(drawn(look(['roads'])).includes('road.track'));
  assert.ok(!drawn(look(['creeks'])).includes('stream'));
  for (const name of asked) assert.equal(css.split(`${name}:`).length - 1, 2, name);
});

test('every trail has the same line, and only the ones closed to the public differ', () => {
  const look = styleFor((name) => name, Object.fromEntries(LAYERS.map(([n]) => [n, true])));
  const rules = (key) => [...look.far, ...look.trails].filter((r) => r.keys.includes(key));
  assert.ok(rules('road.track').length > 1);
  assert.deepEqual(rules('road.track'), rules('road.path'));
  assert.deepEqual(look.along['road.track'], look.along['road.path']);
  assert.ok(rules('road.track.private').every((r) => r.alpha <= 0.5));
  assert.equal(LAYERS.find(([n]) => n === 'names')[1], 'Labels');
});
