// Adds what the map needs zoomed out to a finished map (README.md here):
//   node scripts/own-map/far.mjs <work-dir> <out-dir>
// - hill shape at zooms 8 to 11, from <work-dir>/shade (far-hills.py)
// - bush tracks and creeks at zoom 10 (kind t), from the map's own zoom 12
// Can be run again on the same map: what it added before is replaced.
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readIndex, readSlice, readTile, writeLines } from '../../src/own-map-tile.js';
import { partsWriter } from './bundle.mjs';

const GRID = 2048; // about 16 m on the ground, less than a dot at these zooms
const LEAN = 1.2; // of that grid: how far a line may be from the real one
const WANTED = { road: ['track', 'path'], stream: ['creek'] };

/** Fewer points, none further than `off` from the line (Douglas and Peucker). */
export function simpler(line, off) {
  const n = line.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const todo = [[0, n - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const [x, y, dx, dy] = [line[a * 2], line[a * 2 + 1], line[b * 2] - line[a * 2], line[b * 2 + 1] - line[a * 2 + 1]];
    const long = Math.hypot(dx, dy);
    let [far, at] = [off, 0];
    for (let i = a + 1; i < b; i++) {
      const [px, py] = [line[i * 2] - x, line[i * 2 + 1] - y];
      const d = long ? Math.abs(px * dy - py * dx) / long : Math.hypot(px, py);
      if (d > far) [far, at] = [d, i];
    }
    if (at) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(Math.round(line[i * 2]), Math.round(line[i * 2 + 1]));
  return out;
}

/** The tracks and creeks of zoom 12 tiles as one zoom 10 tile. @param {[number, number, Uint8Array][]} tiles  x and y inside it (0 to 3), bytes */
export function farTracks(tiles) {
  const by = new Map(Object.entries(WANTED).flatMap(([layer, kinds]) => kinds.map((k) => [`${layer}.${k}`, []])));
  for (const [name, x, y, layer] of tiles.flatMap(([tx, ty, bytes]) => Object.entries(readTile(bytes)).map(([n, l]) => [n, tx, ty, l]))) {
    const k = GRID / 4 / layer.extent;
    for (const { type, props, rings } of layer.features) {
      const lines = by.get(`${name}.${props.k}`);
      if (type !== 2 || !lines || props.a || props.i) continue; // private tracks and dry creeks start closer in
      for (const r of rings) {
        const line = simpler(r.map((v, i) => (v * k) + ((i % 2 ? y : x) * GRID) / 4), LEAN);
        if (line.length > 4 || Math.hypot(line[2] - line[0], line[3] - line[1]) > 3) lines.push(line);
      }
    }
  }
  const out = Object.entries(WANTED).flatMap(([name, kinds]) => {
    const lines = kinds.map((k) => ({ props: { k }, rings: by.get(`${name}.${k}`) })).filter((l) => l.rings.length);
    return lines.length ? [writeLines(name, GRID, lines)] : [];
  });
  return out.length ? Buffer.concat(out) : null; // two tiles end to end are one with the layers of both
}

function main(work, out) {
  const file = join(out, 'index.json');
  const list = JSON.parse(readFileSync(file));
  list.parts = list.parts.filter(([name]) => name[0] !== 't' && (name[0] !== 's' || name === 's12'));
  const temp = mkdtempSync(join(work, 'far-'));
  const { add, saveAll, finish } = partsWriter(temp, list.bounds);

  const index = readIndex(list);
  const tracks = new Map();
  for (const [name, X, Y, , , , places] of list.parts) {
    if (name !== 'm12') continue;
    for (let i = 0; i < places.length; i += 2) {
      const n = places[i];
      const [sx, sy] = [(X << 2) + (n & 3), (Y << 2) + (n >> 2)]; // a slice of 4 by 4 tiles is one tile at zoom 10
      const at = index.get('m', 12, sx, sy);
      const body = readFileSync(join(out, `${at.hash}.bin`)).subarray(at.start, at.start + at.length);
      const tile = farTracks([...readSlice(new Uint8Array(gunzipSync(body)))].map(([key, bytes]) => { const [x, y] = key.split('_').map(Number); return [x & 3, y & 3, bytes]; }));
      if (tile) add(tracks, 10, sx, sy, tile);
    }
  }
  saveAll('t', 10, tracks);

  const shaded = new Map([8, 9, 10, 11].map((z) => [z, new Map()]));
  for (const f of readdirSync(join(work, 'shade'))) {
    const [z, x, y] = f.split(/[_.]/).map(Number);
    if (shaded.has(z)) add(shaded.get(z), z, x, y, readFileSync(join(work, 'shade', f)));
  }
  for (const [z, groups] of shaded) saveAll('s', z, groups);

  const more = finish().parts;
  const total = {};
  for (const [k, , , , size] of more) total[k] = (total[k] || 0) + size;
  if (!total.t10 || !total.s8 || !total.s11) throw new Error('no hill shape or tracks for further out');
  for (const [k, n] of Object.entries(total)) console.log(`${k}: ${(n / 1e6).toFixed(1)} MB in ${more.filter((p) => p[0] === k).length} parts`);
  for (const [, , , hash] of more) if (!existsSync(join(out, `${hash}.bin`))) renameSync(join(temp, `${hash}.bin`), join(out, `${hash}.bin`));
  rmSync(temp, { recursive: true });
  writeFileSync(file, JSON.stringify({ ...list, parts: [...list.parts, ...more] }));
}

if (process.argv[1]?.endsWith('far.mjs')) main(...process.argv.slice(2));
