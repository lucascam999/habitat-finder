// A small made-up background map around Sydney, in the real file format: a town, a
// track, a creek and a road across every tile, height lines and shading.
import { gzipSync } from 'node:zlib';
import { LEVELS, writeLines } from '../../src/own-map-tile.js';
import { partsWriter } from '../../scripts/own-map/bundle.mjs';

const SHADE = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', 'base64');

/** Writes it to `dir`, the way scripts/own-map/bundle.mjs does. */
export function madeUpMap(dir) {
  const { add, saveAll, finish } = partsWriter(dir, [150, -34.5, 152, -33]);
  const line = (k, at, n) => ({ props: { k, n }, rings: [[0, at, 2000, at + 300, 4096, at]] });
  const base = Buffer.concat([writeLines('road', 4096, [line('track', 1000, 'Made Up Trail'), line('major', 3000, 'Made Up Road')]), writeLines('stream', 4096, [line('creek', 2000, 'Made Up Creek')])]);
  // The left half of every tile is built up.
  const withTown = Buffer.concat([writeLines('town', 4096, [{ props: { k: 'homes' }, rings: [[0, 0, 2048, 0, 2048, 4096, 0, 4096, 0, 0]] }]), base]);
  const heights = writeLines('contour', 1024, [{ props: { h: 100 }, rings: [[0, 100, 1024, 160]] }, { props: { h: 120 }, rings: [[0, 200, 1024, 260]] }]);
  for (const [kind, levels, body] of [['m', LEVELS, withTown], ['c', [12], heights], ['s', [8, 9, 10, 11, 12], SHADE], ['t', [10], base]]) {
    for (const level of levels) {
      const groups = new Map();
      const n = 2 ** level;
      const at = (lng, lat) => [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n)];
      const [[x0, y0], [x1, y1]] = [at(150, -33), at(152, -34.5)];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) add(groups, level, x, y, body);
      saveAll(kind, level, groups);
    }
  }
  return finish();
}
