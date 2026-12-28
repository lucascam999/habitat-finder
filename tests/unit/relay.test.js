// The FrogID relay (relay/worker.js), with a made-up FrogID behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { RELAY } from '../../src/frogid-relay.js';

const SITE = 'https://lucascam999.github.io';
const real = globalThis.fetch;
let copy = 0;
/** A fresh copy of the relay: { post(body, origin), asked } */
async function relay(captures, names = [{ id: 41, latin_name: 'Crinia signifera' }, { id: 2, latin_name: 'Aus bus' }]) {
  const { default: worker } = await import(`../../relay/worker.js?${++copy}`);
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); const r = url.includes('/captures/') ? captures : names; if (r instanceof Error) throw r; return r instanceof Response ? r.clone() : Response.json(r); };
  return { asked, worker, post: (body, origin = SITE) => worker.fetch(new Request('https://relay.example', { method: 'POST', body, headers: { origin, 'content-type': 'text/plain' } })) };
}
test.afterEach(() => { globalThis.fetch = real; });

test('relay: one number in, that person\u2019s recordings and the names of their frogs out', async () => {
  const list = [{ id: 1, user_id: 7, validated_frog_ids: [41] }, { id: 2, user_id: 7, validated_frog_ids: [] }];
  const r = await relay(list);
  const res = await r.post('7');
  assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  assert.deepEqual(await res.json(), { captures: list, frogs: { 41: 'Crinia signifera' } });
  assert.equal(r.asked[0], 'https://www.frogid.net.au/api/user/captures/embed/user/7');
  assert.equal(r.asked.length, 2);
});

test('relay: reads the list of names still zipped', async () => {
  const r = await relay([{ id: 1, user_id: 7, validated_frog_ids: [2] }], new Response(gzipSync('[{"id":2,"latin_name":"Aus bus"}]')));
  assert.deepEqual((await (await r.post('7')).json()).frogs, { 2: 'Aus bus' });
});

test('relay: answers only our site, and only a user number', async () => {
  const r = await relay([]);
  assert.equal((await r.post('7', 'https://example.org')).status, 403);
  assert.equal((await r.worker.fetch(new Request('https://relay.example', { method: 'PUT', headers: { origin: SITE } }))).status, 403);
  for (const bad of ['', 'x', '7/../8', '../login', '7?x=1', '12345678901', '7 8']) assert.equal((await r.post(bad)).status, 400, bad);
  assert.deepEqual(r.asked, []);
  assert.match(await (await r.worker.fetch(new Request('https://relay.example/'))).text(), /This works/);
});

test('relay: asked too often it says wait, and FrogID is left alone', async () => {
  const r = await relay([]);
  const codes = [];
  for (let i = 0; i < 8; i++) codes.push((await r.post('7')).status);
  assert.ok(codes.includes(429));
  assert.ok(r.asked.length <= 7); // 6, or a minute turned over in the middle
  let n = 0;
  for (let i = 0; i < 200; i++) if ((await r.post(String(i + 100))).status === 200) n += 1;
  assert.ok(n <= 120);
});

test('relay: a private profile, a changed page and FrogID being down are told apart', async () => {
  assert.equal((await (await relay(new Response('', { status: 404 }))).post('7')).status, 404);
  assert.equal((await (await relay({ results: [] })).post('7')).status, 502);
  assert.equal((await (await relay(new Error('down'))).post('7')).status, 502);
  assert.equal((await (await relay([{ validated_frog_ids: [2] }], new Response('', { status: 500 }))).post('7')).status, 502);
});

test('relay: keeps no logs, and the site points at nothing else', () => {
  assert.match(readFileSync('relay/wrangler.jsonc', 'utf8'), /"observability": \{ "enabled": false \}/);
  assert.doesNotMatch(readFileSync('relay/worker.js', 'utf8'), /console\./);
  assert.match(RELAY, /^(https:\/\/[a-z0-9.-]+\.workers\.dev)?$/);
});
