// Give the habitat map's running numbers names that stay put. combine.py counts zone
// shapes (g) and vegetation communities (c) from one end of the map to the other, so one
// new area anywhere moved every number after it: on 28 Dec 2026 two such runs made every
// phone with NSW fetch about 31 MB of habitat again, with not one shape changed.
//   g  the first tile a shape is in, and its place among the shapes there
//   c  from the community's name
// Usage: node scripts/habitat/steady.mjs <habitat-dir> <numbers.json>
// Changes index.json, and writes the numbers for pack-tiles.mjs. pack.sh runs it.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PAST_OLD = 1e6;

/** @param {Iterable<[string, string]>} tiles  "x_y" and the text of each zones tile, in order. */
export function shapeNumbers(tiles) {
  const out = {};
  for (const [key, text] of tiles) {
    const [x, y] = key.split('_').map(Number);
    // Counted with the shapes that began in an earlier tile, so a new tile beside this one moves nothing here.
    [...new Set([...text.matchAll(/"g":\s*(\d+)/g)].map((m) => m[1]))].forEach((g, n) => { out[g] ??= (x * 4096 + y) * 1e5 + n; });
  }
  return out;
}

/**
 * A number for each name that depends on nothing but the name, so a phone with older
 * tiles and a newer list, or the other way round, never shows the wrong name (Lucas saw
 * a wet forest named on heath, 29 Dec 2026). All are past any number combine.py gives,
 * so tiles from before this match no name at all.
 */
export function communityNumbers(names) {
  const taken = new Set();
  const by = new Map();
  for (const name of [...new Set(names)].sort()) {
    let n = PAST_OLD + createHash('sha256').update(name).digest().readUIntLE(0, 5);
    while (taken.has(n)) n++;
    taken.add(n);
    by.set(name, n);
  }
  return names.map((name) => by.get(name));
}

/** A tile's shapes with the steady numbers in place of the running ones. */
export function steady(fc, { g, c }) {
  for (const { properties: p } of fc.features) {
    if (p.g !== undefined) p.g = g[p.g];
    if (p.c !== undefined) p.c = c[p.c];
  }
  return fc;
}

function* zones(dir) {
  for (const f of readdirSync(join(dir, 'zones')).filter((n) => n.endsWith('.json')).sort()) yield [f.slice(0, -5), readFileSync(join(dir, 'zones', f), 'utf8')];
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [dir, out] = process.argv.slice(2);
  const file = join(dir, 'index.json');
  const index = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(index.communities)) throw new Error(`${file} has its steady numbers already`);
  const c = communityNumbers(index.communities);
  const named = (list) => Object.fromEntries(c.map((n, i) => [n, list[i]]));
  writeFileSync(out, JSON.stringify({ g: shapeNumbers(zones(dir)), c }));
  // Read by number either way (index.communities[c] in src/).
  if (index.formations) index.formations = named(index.formations);
  index.communities = named(index.communities);
  writeFileSync(file, JSON.stringify(index));
}
