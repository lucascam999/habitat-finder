// How a downloadable pack is written. sw-pack.js reads it back on the phone.
//
// A part is one file: 4 bytes with the length of the list, the list as JSON
// ([path, how it is stored, bytes] for each file), then the files one after
// another. Files are stored one of three ways:
//   raw  as they are (photos)
//   gz   gzipped
//   geo  a GeoJSON tile as whole-number steps between points, gzipped. About a
//        third of the size, and it unpacks to exactly the same numbers.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { loadReader } from './reader.mjs';

export const FORMAT = 1;
const { unpackGeo } = loadReader();

function writer() {
  const out = [];
  return {
    out,
    whole(n) { while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); },
    step(n) { this.whole(n < 0 ? -n * 2 - 1 : n * 2); }
  };
}

/** A FeatureCollection of polygons as bytes, or null when it would not come back exactly the same. */
export function packGeo(fc) {
  if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) return null;
  if (!fc.features.every((f) => /^(Multi)?Polygon$/.test(f.geometry?.type))) return null;
  next: for (const digits of [4, 5, 6]) {
    const q = 10 ** digits;
    const w = writer();
    let [px, py] = [0, 0];
    for (const { geometry: g } of fc.features) {
      const multi = g.type === 'MultiPolygon';
      const polygons = multi ? g.coordinates : [g.coordinates];
      w.whole(multi ? 1 : 0);
      w.whole(polygons.length);
      for (const rings of polygons) {
        w.whole(rings.length);
        for (const ring of rings) {
          w.whole(ring.length);
          for (const [x, y] of ring) {
            const [X, Y] = [Math.round(x * q), Math.round(y * q)];
            if (X / q !== x || Y / q !== y) continue next;
            w.step(X - px);
            w.step(Y - py);
            [px, py] = [X, Y];
          }
        }
      }
    }
    const head = Buffer.from(JSON.stringify({ q, props: fc.features.map((f) => f.properties) }));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(head.length);
    const bytes = Buffer.concat([size, head, Buffer.from(w.out)]);
    if (isDeepStrictEqual(unpackGeo(bytes), fc)) return bytes;
  }
  return null;
}

/**
 * One part from its files. The name comes from the contents before zipping, so
 * the same files always get the same name and a phone that has them skips them.
 * @param {{ path: string, body: Buffer, how: 'raw'|'gz'|'geo' }[]} files
 */
export function makePart(files) {
  const hash = createHash('sha256').update(`format ${FORMAT}\n`);
  const list = [];
  const bodies = [];
  for (const { path, body, how } of files) {
    hash.update(`${path}\n${how}\n${body.length}\n`).update(body);
    const stored = how === 'raw' ? body : gzipSync(body, { level: 9 });
    list.push([path, how, stored.length]);
    bodies.push(stored);
  }
  const head = Buffer.from(JSON.stringify(list));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return { hash: hash.digest('hex').slice(0, 20), bytes: Buffer.concat([size, head, ...bodies]) };
}
