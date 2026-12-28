// The live site is zipped and trimmed as the last step of a build (scripts/slim.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readPacked } from '../../src/packed.js';
import { detailTile, squareOf } from '../../src/habitat-detail.js';
import { makePart } from '../../scripts/packs/format.mjs';
import { ZIPPED, slim } from '../../scripts/slim.mjs';

function site(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hf-slim-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  put('index.html', '<!doctype html>\n<html lang="en-AU">\n');
  for (const d of ZIPPED) put(`${d}/one.json`, `{"from":"${d}"}`);
  // One detailed tile inside a downloadable part, one not.
  const tile = (n) => JSON.stringify({ type: 'FeatureCollection', features: [], n });
  put('data/habitat/zones/800_800.json', tile(1));
  put('data/habitat/zones/801_800.json', tile(2));
  const { hash, bytes } = makePart([{ path: 'data/habitat/zones/800_800.json', body: Buffer.from(tile(1)), how: 'gz' }]);
  put(`packs/${hash}.bin`, bytes);
  put('packs/habitat.json', JSON.stringify({ tileZoom: 12, parts: { [squareOf('800_800')]: [hash, 4 + bytes.readUInt32LE(0)] } }));
  for (const f of ['spots', 'spot-index', 'species', 'routes']) put(`data/${f}.json`, '{}');
  return dir;
}
/** A page of the live site, for the time of a test. */
function onLiveSite(t) {
  globalThis.document = { documentElement: { dataset: { packed: 'gz' } } };
  t.after(() => { delete globalThis.document; });
}

test('small files are zipped, lists that come by area go, and the page says so once', async (t) => {
  const dir = site(t);
  const { removed } = await slim(dir);
  assert.deepEqual(removed, ['routes.json', 'spots.json']);
  for (const d of ZIPPED) assert.ok(existsSync(join(dir, `${d}/one.json.gz`)) && !existsSync(join(dir, `${d}/one.json`)), d);
  assert.match(readFileSync(join(dir, 'index.html'), 'utf8'), /<html data-packed="gz" lang="en-AU">/);
  await assert.rejects(slim(dir), /already slim/);
});

test('a zipped file reads the same whether or not something on the way unzipped it', async (t) => {
  onLiveSite(t);
  const asked = [];
  const answer = (body) => async (url) => { asked.push(url); return new Response(body); };
  const text = '{"a":[1,2]}';
  for (const body of [gzipSync(text), text]) assert.deepEqual(await readPacked('data/areas/x.json', {}, answer(body)), { a: [1, 2] });
  assert.deepEqual(asked, Array(2).fill('data/areas/x.json.gz'));
  await assert.rejects(readPacked('data/areas/x.json', {}, async () => new Response('', { status: 404 })), /HTTP 404/);
});

test('away from the live site the plain file is asked for', async () => {
  assert.deepEqual(await readPacked('data/areas/x.json', {}, async (url) => new Response(JSON.stringify(url))), 'data/areas/x.json');
});

test('a habitat tile is held once, and reads the same from inside a part or by itself', async (t) => {
  const dir = site(t);
  await slim(dir);
  assert.ok(!existsSync(join(dir, 'data/habitat/zones/800_800.json')) && existsSync(join(dir, 'data/habitat/zones/801_800.json')));
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const ranges = [];
  globalThis.fetch = async (url, { headers } = {}) => {
    const path = String(url).replace(/^file:.*?(?=packs\/)/, '');
    if (!existsSync(join(dir, path))) return new Response('', { status: 404 });
    const body = readFileSync(join(dir, path));
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(headers?.Range ?? '') ?? [];
    if (a) ranges.push(Number(b) - Number(a) + 1);
    return a ? new Response(body.subarray(Number(a), Number(b) + 1), { status: 206 }) : new Response(body);
  };
  const index = JSON.parse(readFileSync(join(dir, 'data/habitat/index.json'), 'utf8'));
  assert.equal((await detailTile('data/habitat', 'zones', '800_800', index)).n, 1);
  assert.equal(ranges.length, 2, 'the list, then only the tile');
  assert.equal((await detailTile('data/habitat', 'zones', '801_800', index)).n, 2);
  // A page left open while a new version went live has old names: it looks up the new ones.
  const old = structuredClone(index);
  old.parts[squareOf('800_800')] = ['gone', 50];
  assert.equal((await detailTile('data/habitat', 'zones', '800_800', old)).n, 1);
  await assert.rejects(detailTile('data/habitat', 'zones', '805_800', index), /HTTP 404/);
});
