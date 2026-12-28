// Where our own map's slices come from (layout: src/own-map-tile.js): a downloaded
// state on this phone, the copy saved near the start point, or the live site.
import { siteFetch } from './easy-does-it.js';
import { LEVELS, readIndex, readSlice, sliceOf, slicePath } from './own-map-tile.js';
import { INSTALLED, PACK_CACHE, PART, heldParts } from './packs.js';
import { fromSavedCopy, spotBox, tileXY } from './offline.js';

export const INDEX = 'data/map/index.json';
const SITE = new URL('../', import.meta.url).href; // a worker counts its paths from its own file
const KEEP = 64; // slices held ready: a few screens' worth
const STUCK_MS = 15000; // a request that hangs is given up, and asked for again
/** What a slice is called in the copy saved near the start point. */
export const savedKey = (at) => `https://saved.invalid/map/${at.hash}/${at.start}`;

async function unzip(buf) {
  const [a, b] = new Uint8Array(buf, 0, 2);
  return a === 0x1f && b === 0x8b ? new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : buf;
}

/** A slice from the live site: only its own bytes of the part, when the server can do that. */
export async function fetchSlice(at, signal) {
  const res = await siteFetch(`${SITE}packs/${at.hash}.bin`, { headers: { Range: `bytes=${at.start}-${at.start + at.length - 1}` }, signal });
  if (!res.ok) throw new Error(`map part ${at.hash}: HTTP ${res.status}`);
  let blob = await res.blob();
  // A server that zips on the way counts the bytes of the zipped file, which is no use: take the whole part.
  if (res.status === 206 && (res.headers.get('content-encoding') || blob.size !== at.length)) blob = await (await fetch(`${SITE}packs/${at.hash}.bin`, { signal })).blob();
  return blob.size === at.length ? blob : blob.slice(at.start, at.start + at.length);
}

const packCache = async () => (typeof caches !== 'undefined' && await caches.has(PACK_CACHE) ? caches.open(PACK_CACHE) : null);

/** The slice from an older download, when a newer map is out but not on this phone yet. */
async function older(cache, path) {
  const { where = {} } = await (await cache?.match(INSTALLED))?.json() ?? {};
  const hit = where[path] && await cache.match(PART + where[path]);
  if (!hit) return null;
  const blob = await hit.blob();
  const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true);
  let at = 4 + size;
  for (const [name, , length] of JSON.parse(await blob.slice(4, at).text())) {
    if (name === path) return blob.slice(at, at + length);
    at += length;
  }
  return null;
}

/**
 * Rejects when there is no map list to be had.
 * @param {object} [list]  The map list, where it has been read already (the worker is handed it).
 * @returns {Promise<{ list: object, empty: boolean, bounds: number[] | null, has: (level, sx, sy) => boolean, slice: (kind, level, sx, sy) => Promise<Map<string, Uint8Array> | null> }>}
 */
export async function openStore(list) {
  if (!list) {
    const res = await fetch(SITE + INDEX);
    if (!res.ok) throw new Error(`${INDEX}: HTTP ${res.status}`);
    list = await res.json();
  }
  const index = readIndex(list);
  const held = new Map(); // name -> Promise, the latest used last

  async function load(kind, level, sx, sy) {
    const at = index.get(kind, level, sx, sy);
    if (!at) return null;
    const cache = await packCache();
    const mine = await cache?.match(PART + at.hash);
    const blob = mine ? (await mine.blob()).slice(at.start, at.start + at.length)
      : await fromSavedCopy(savedKey(at)) ?? await fetchSlice(at, AbortSignal.timeout?.(STUCK_MS)).catch(async (err) => {
        const old = await older(cache, slicePath(kind, level, sx, sy));
        if (!old) throw err;
        return old;
      });
    return readSlice(new Uint8Array(await unzip(await blob.arrayBuffer())));
  }

  return {
    list,
    empty: index.empty,
    bounds: index.bounds,
    /** Hill shape and tracks for further out: a map made before 28 Dec 2026 has none. */
    far: Boolean(list.parts?.some(([name]) => name === 't10')),
    at: index.get,
    has: (level, sx, sy) => Boolean(index.get('m', level, sx, sy)),
    slice(kind, level, sx, sy) {
      const name = slicePath(kind, level, sx, sy);
      const got = held.get(name) ?? load(kind, level, sx, sy);
      held.delete(name);
      held.set(name, got);
      got.catch(() => { if (held.get(name) === got) held.delete(name); }); // so the next look tries again
      if (held.size > KEEP) held.delete(held.keys().next().value);
      return got;
    }
  };
}

/** The map around some spots, for src/offline.js to save: what no downloaded state holds. */
export async function mapNear(spots, routesById, { shade, lines }) {
  const [store, held] = await Promise.all([openStore(), heldParts()]);
  const found = new Map();
  for (const spot of spots) {
    const box = spotBox(spot, routesById.get(spot.id));
    for (const level of [...LEVELS, 9, 11]) {
      const [x0, y0] = sliceOf(level, ...tileXY(box.n, box.w, level));
      const [x1, y1] = sliceOf(level, ...tileXY(box.s, box.e, level));
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          for (const kind of ['m', 't', shade && 's', lines && 'c'].filter(Boolean)) {
            const at = store.at(kind, level, x, y);
            if (at && !held.has(at.hash)) found.set(savedKey(at), (signal) => fetchSlice(at, signal));
          }
        }
      }
    }
  }
  return [...found].map(([key, get]) => ({ key, get }));
}
