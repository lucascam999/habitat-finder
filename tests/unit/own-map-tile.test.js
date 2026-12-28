import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { FORMAT, LEVELS, levelFor, partOf, readIndex, readSlice, readTile, sliceOf, slicePath, writeLines, writeSlice } from '../../src/own-map-tile.js';
import { makePart } from '../../scripts/packs/format.mjs';

const lines = [{ props: { h: 20 }, rings: [[0, 0, 5, -7, 300, 1024], [9, 9, 8, 8]] }, { props: { h: 1300 }, rings: [[1000, 3, 2, 900]] }];

test('height lines come back as they were written', () => {
  const { contour } = readTile(writeLines('contour', 1024, lines));
  assert.equal(contour.extent, 1024);
  assert.deepEqual(contour.features, lines.map((l) => ({ type: 2, ...l })));
  assert.deepEqual(readTile(new Uint8Array()), {}); // empty country
});

test('a slice is found inside its part, at every zoom', () => {
  for (const level of LEVELS) {
    const n = 2 ** level;
    const [x, y] = [Math.floor(n * 0.92), Math.floor(n * 0.6)]; // about Sydney
    const [sx, sy] = sliceOf(level, x, y);
    const [X, Y, place] = partOf(level, sx, sy);
    const body = gzipSync(writeSlice([[x, y, Uint8Array.of(1, 2, 3)], [x + 1, y, new Uint8Array()]]));
    const other = Buffer.from('another slice');
    const files = [{ path: 'before', body: other, how: 'raw' }, { path: slicePath('m', level, sx, sy), body, how: 'raw' }];
    const { hash, bytes } = makePart(files);
    const from = bytes.length - other.length - body.length;
    const places = place ? [place - 1, other.length, place, body.length] : [place, body.length];
    const index = readIndex({ format: FORMAT, parts: [[`m${level}`, X, Y, hash, bytes.length, place ? from : from + other.length, places]] });
    const at = index.get('m', level, sx, sy);
    assert.deepEqual(bytes.subarray(at.start, at.start + at.length), body);
    assert.equal(index.get('s', level, sx, sy), null);
  }
  const back = readSlice(writeSlice([[4, 5, Uint8Array.of(9)], [4, 6, new Uint8Array()]]));
  assert.deepEqual([...back].map(([k, b]) => [k, [...b]]), [['4_5', [9]], ['4_6', []]]);
  assert.equal(readIndex({ format: 99, parts: [] }).empty, true);
});

test('the map zoom picks a level that exists', () => {
  for (let z = 2; z <= 19; z += 0.25) assert.ok(LEVELS.includes(levelFor(z)));
  assert.equal(levelFor(15), 12);
});
