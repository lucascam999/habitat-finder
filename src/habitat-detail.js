// Detailed habitat tiles (zones, communities, private bush). Near walks they are
// inside the parts a downloaded state is made of (scripts/packs/build.mjs), and
// the live site holds them only there: `parts` in data/habitat/index.json names
// each part by square, with the size of its list. A tile is read out of its part
// without fetching the rest. Every other tile is a file of its own.
import { siteFetch } from './easy-does-it.js';
import { readTile } from './habitat-tile.js';
import { fetchSlice } from './own-map-store.js';
import { PACK_CACHE, PART, heldFile } from './packs.js';
import { unzipped } from './packed.js';

/** Zoom of the squares the parts go by, and how far that is from a tile's own. */
export const SQUARE_ZOOM = 9;
export const squareOf = (key, zoom = 12) => key.split('_').map((v) => v >> (zoom - SQUARE_ZOOM)).join('_');

const lists = new Map(); // part hash -> promise of path -> [start, bytes]

/** The kinds of tile that parts hold. The zoomed-out ones (bushland, overview) are always files of their own. */
const IN_PARTS = new Set(['zones', 'communities', 'private']);

/** What a part holds, read from the front of it. */
export function readList(bytes) {
  const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  const files = new Map();
  let at = 4 + size;
  for (const [path, , length] of JSON.parse(new TextDecoder().decode(bytes.subarray(4, at)))) { files.set(path, [at, length]); at += length; }
  return files;
}

async function fromPart(path, [hash, front], signal) {
  const mine = typeof caches !== 'undefined' && await caches.has(PACK_CACHE) ? await (await caches.open(PACK_CACHE)).match(PART + hash) : null;
  const whole = mine && await mine.blob();
  const older = whole ? null : await heldFile(path);
  if (older) return older;
  const read = (start, length) => (whole ? whole.slice(start, start + length) : fetchSlice({ hash, start, length }, signal));
  if (!lists.has(hash)) {
    const list = Promise.resolve(read(0, front)).then((b) => b.arrayBuffer()).then((b) => readList(new Uint8Array(b)));
    lists.set(hash, list);
    list.catch(() => lists.delete(hash));
  }
  const at = (await lists.get(hash)).get(path);
  return at ? read(...at) : null;
}

async function fromFile(url, gz, signal) {
  const res = await siteFetch(gz ? `${url}.gz` : url, { signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.blob();
}

/**
 * One tile's bytes, as they are kept.
 * @param {string} dir    data/habitat
 * @param {'zones'|'communities'|'private'|'bushland'|'overview'} kind
 * @param {string} key    "x_y"
 * @param {object} index  data/habitat/index.json. In a worker with `base`, the address `dir` is counted from. Its parts are brought up to date if a new version of the site took one away.
 */
export async function detailBlob(dir, kind, key, index, signal) {
  const path = `${dir}/${kind}/${key}.json`;
  const from = (p) => (index?.base ? new URL(p, index.base).href : p);
  const part = () => (IN_PARTS.has(kind) ? index?.parts?.[squareOf(key, index.tileZoom)] : undefined);
  let why = null;
  for (let again = 0; part() && again < 2; again++) {
    const tried = part()[0];
    try {
      const got = await fromPart(path, part(), signal);
      if (got) return got;
      break; // not in it: a file of its own
    } catch (err) {
      signal?.throwIfAborted();
      why = err;
      const now = await siteFetch(from(`${dir}/index.json`), { cache: 'no-cache', signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (now?.parts) Object.assign(index, { parts: now.parts, communities: now.communities }); // names go with their tiles
      if (part()?.[0] === tried) break;
    }
  }
  // With no signal the service worker answers this from what the phone has saved.
  return fromFile(from(path), index?.gz, signal).catch((err) => { throw why ?? err; });
}

/** One tile, read. */
export async function detailTile(dir, kind, key, index) {
  return readTile(new Uint8Array(await unzipped(await (await detailBlob(dir, kind, key, index)).arrayBuffer())));
}
