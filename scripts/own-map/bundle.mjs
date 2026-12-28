// Turns the built tiles into the files the app reads (layout: src/own-map-tile.js).
//   node scripts/own-map/bundle.mjs <work-dir> <out-dir>
// Reads base.mbtiles, world.mbtiles, lines.mbtiles and shade/ from the work folder. Writes
// index.json and one file per part, named by its contents: a part with
// nothing new keeps its name, so a phone that has it does not fetch it again.
// The parts double as the parts of a downloaded state (scripts/packs/).
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { FORMAT, LEVELS, insideMap, partOf, readTile, sliceOf, slicePath, writeLines, writeSlice } from '../../src/own-map-tile.js';
import { makePart } from '../packs/format.mjs';

/** What the detailed map covers: Australia and the sea around it, west, south, east and north. */
export const BOUNDS = [112.8, -44.2, 155.2, -9];
/** Zoom 4 holds the coast of the whole world and zoom 6 of this much, so there is no edge to pan or zoom past. */
const NEARBY = [100, -52, 170, 2];
const GRID = 1024; // height lines are kept to about 8 m: the heights are 30 m apart

/** Height lines on a coarser grid, all of one height together. About half the size. */
export function slimLines(bytes) {
  const layer = readTile(bytes).contour;
  if (!layer) return null;
  const by = new Map();
  for (const f of layer.features) {
    for (const r of f.rings) {
      const line = [];
      for (let i = 0; i < r.length; i += 2) {
        const [x, y] = [Math.round((r[i] * GRID) / layer.extent), Math.round((r[i + 1] * GRID) / layer.extent)];
        if (x !== line.at(-2) || y !== line.at(-1)) line.push(x, y);
      }
      if (line.length > 4) by.set(f.props.h, [...(by.get(f.props.h) || []), line]);
    }
  }
  return by.size ? writeLines('contour', GRID, [...by].sort((a, b) => a[0] - b[0]).map(([h, rings]) => ({ props: { h }, rings }))) : null;
}

/**
 * Collects tiles and writes them as parts.
 * @param {string} out
 * @param {number[]} bounds  What the map covers in full, for the app (insideMap in src/own-map-tile.js).
 * @returns {{ add, saveAll, finish }} add(groups, level, x, y, body) puts a tile in a Map of parts, saveAll(kind, level,
 *   groups) writes them, finish() writes the list. Parts of one kind and zoom must not be split between two saveAlls.
 */
export function partsWriter(out, bounds = BOUNDS) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const parts = [];
  /** One part: its slices, each up to 16 tiles, as files of their own so a phone can read one by itself. */
  function save(kind, level, X, Y, slices) {
    const sorted = [...slices].sort((a, b) => a[0] - b[0]);
    const files = sorted.map(([, { sx, sy, tiles }]) => {
      const body = Buffer.from(writeSlice(tiles.sort((a, b) => a[1] - b[1] || a[0] - b[0])));
      return { path: slicePath(kind, level, sx, sy), body: kind === 's' ? body : gzipSync(body, { level: 9 }), how: 'raw' };
    });
    const { hash, bytes } = makePart(files);
    writeFileSync(join(out, `${hash}.bin`), bytes);
    const places = sorted.flatMap(([n], i) => [n, files[i].body.length]);
    parts.push([`${kind}${level}`, X, Y, hash, bytes.length, bytes.length - files.reduce((n, f) => n + f.body.length, 0), places]);
  }
  return {
    add(groups, level, x, y, body) {
      const [sx, sy] = sliceOf(level, x, y);
      const [X, Y, n] = partOf(level, sx, sy);
      const key = `${X}_${Y}`;
      if (!groups.has(key)) groups.set(key, new Map());
      const g = groups.get(key);
      if (!g.has(n)) g.set(n, { sx, sy, tiles: [] });
      g.get(n).tiles.push([x, y, body]);
    },
    saveAll(kind, level, groups) { for (const [key, slices] of [...groups].sort()) save(kind, level, ...key.split('_').map(Number), slices); },
    finish() {
      const list = { format: FORMAT, built: new Date().toISOString().slice(0, 10), bounds, parts };
      writeFileSync(join(out, 'index.json'), JSON.stringify(list));
      return list;
    }
  };
}

function bundle(work, out) {
  const { add, saveAll, finish } = partsWriter(out);
  // The far zooms: the sea of the whole world, joined to what the detailed map has there.
  const far = new DatabaseSync(join(work, 'world.mbtiles'), { readOnly: true });
  const near = new DatabaseSync(join(work, 'base.mbtiles'), { readOnly: true });
  for (const level of LEVELS.filter((l) => l <= 6)) {
    const groups = new Map();
    const read = (db) => new Map(db.prepare('SELECT tile_column AS x, tile_row AS r, tile_data AS d FROM tiles WHERE zoom_level = ?').all(level).map(({ x, r, d }) => [`${x}_${2 ** level - 1 - r}`, gunzipSync(d)]));
    const [sea, land] = [read(far), read(near)];
    for (let x = 0; x < 2 ** level; x++) {
      for (let y = 0; y < 2 ** level; y++) {
        const key = `${x}_${y}`;
        if (level > 4 && !land.has(key) && !insideMap(NEARBY, level, x, y)) continue;
        add(groups, level, x, y, Buffer.concat([sea.get(key), land.get(key)].filter(Boolean))); // two tiles end to end are one with the layers of both
      }
    }
    saveAll('m', level, groups);
  }
  far.close();
  near.close();
  for (const [kind, file, levels] of [['m', 'base', LEVELS.filter((l) => l > 6)], ['c', 'lines', [12]]]) {
    const db = new DatabaseSync(join(work, `${file}.mbtiles`), { readOnly: true });
    for (const level of levels) {
      // One column of parts at a time, so the whole country is never in memory.
      const columns = db.prepare('SELECT DISTINCT tile_column >> 4 AS c FROM tiles WHERE zoom_level = ? ORDER BY c').all(level);
      const get = db.prepare('SELECT tile_column AS x, tile_row AS r, tile_data AS d FROM tiles WHERE zoom_level = ? AND tile_column BETWEEN ? AND ?');
      for (const { c } of columns) {
        const groups = new Map();
        for (const { x, r, d } of get.iterate(level, c << 4, ((c + 1) << 4) - 1)) {
          const y = 2 ** level - 1 - r;
          if (kind === 'm' && !insideMap(BOUNDS, level, x, y)) continue; // cut off halfway: the far zooms have it whole
          const raw = gunzipSync(d);
          const body = kind === 'c' ? slimLines(new Uint8Array(raw)) : raw;
          if (body) add(groups, level, x, y, body);
        }
        saveAll(kind, level, groups);
      }
    }
    db.close();
  }
  const shaded = new Map();
  for (const f of readdirSync(join(work, 'shade'))) {
    const [z, x, y] = f.split(/[_.]/).map(Number);
    if (z === 12) add(shaded, z, x, y, readFileSync(join(work, 'shade', f))); // the zooms further out: far.mjs
  }
  saveAll('s', 12, shaded);

  const { parts } = finish();
  const total = {};
  for (const [k, , , , size] of parts) total[k] = (total[k] || 0) + size;
  for (const [k, n] of Object.entries(total)) console.log(`${k}: ${(n / 1e6).toFixed(1)} MB in ${parts.filter((p) => p[0] === k).length} parts`);
  // A map with most of it missing must never replace a good one.
  if ((total.m12 || 0) < 60e6 || !total.m4 || !total.s12 || !total.c12) throw new Error('the map came out too small: something was not read');
}

if (process.argv[1]?.endsWith('bundle.mjs')) bundle(...process.argv.slice(2));
