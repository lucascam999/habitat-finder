// Downloaded states (Lucas, 27 Dec 2026): keep a whole state on the phone, so
// the app opens from the phone, works with no signal, and only fetches what
// changed. This file downloads, updates and removes them; sw-pack.js reads
// them back; scripts/packs/ makes them when the site is built.
//
// packs/index.json on the live site names every part by its contents. A part the
// phone holds under that name never needs downloading again, which is also
// why a download that was cut off carries on where it stopped.

import { kmBetween } from './data.js';
import { STATES } from './states.js';

export const PACK_CACHE = 'hf-pack-v1';
export const PACK_KEY = 'hf-pack';
export const NET_KEY = 'hf-pack-net';
export const FORMAT = 1;
export const INSTALLED = 'https://pack.invalid/installed';
export const PART = 'https://pack.invalid/part/';
const PHOTO = 'photo/';
const AT_ONCE = 5;
const PART_TRIES = 3;
// The website asks a phone to slow down (HTTP 429) after a lot of requests: a big
// state is several hundred (Lucas's update stopped on it, 29 Dec 2026). Then every
// request waits this long, more each time it is still refused, about 5 minutes in all.
const BUSY_MS = [5000, 10000, 20000, 40000, 60000, 60000, 60000];
const BUSY_MOST_MS = 120000; // the longest wait taken from the website's own answer
const GAP_MS = 250; // and from then on requests start at least this far apart,
const GAP_LEAST_MS = 100; // closer again after each 25 that arrive
// Judgement call: an update up to this size runs by itself on mobile data too.
// A rebuilt habitat map is bigger, so it waits for Wi-Fi or a tap.
export const SMALL_UPDATE = 8e6;
// The app by itself, with no state, must always get onto the phone, or it won't
// open with no signal. It is about 7 MB; this only stops a mistake in the build
// from using up someone's data.
export const APP_ALONE = 16e6;
// Of that, spots and their route lines: this much of the areas nearest to where
// the app is used, about 2,000 spots. Judgement call: they change daily, so more
// would use too much mobile data. A downloaded state brings all of its own.
export const AREAS_KEPT = 8e6;

/** What a state can come with, and whether it does to start with. Each is a list of parts beside `parts`. */
export const EXTRAS = { photos: true, shade: false, lines: false };
/** Only the switches out of a choice, missing ones as they start. */
export const extrasOf = (choice) => Object.fromEntries(Object.entries(EXTRAS).map(([k, on]) => [k, choice?.[k] ?? on]));

/** What is on this phone: { at, v, packs: ['NSW'], photos, shade, lines, bytes }, or null. With no state picked it is the app alone. */
export function readKept() {
  try {
    const got = JSON.parse(localStorage.getItem(PACK_KEY));
    if (!Array.isArray(got?.packs)) return null;
    // A phone that took the ACT by itself moves to the state it now comes with.
    return { ...got, packs: [...new Set(got.packs.map((k) => STATES[k]?.packWith ?? k))] };
  } catch { return null; }
}
/** The same, only when a state was downloaded. */
export const readPack = () => { const got = readKept(); return got?.packs.length ? got : null; };

const isBusy = (res) => res.status === 429 || res.status >= 500;
const refusal = (res) => Object.assign(new Error(`HTTP ${res.status}`), { gone: res.status === 404, busy: isBusy(res) });

/** Waits, unless the download is cancelled first. */
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => { clearTimeout(t); reject(signal.reason); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** Keeps every request of a download back together once the website asks it to slow down. */
function pacer({ signal, busyWait = BUSY_MS, onWait }) {
  let until = 0;
  let gap = 0;
  let refused = 0; // in a row
  let arrived = 0;
  let since = 0; // the latest refusal: answers to anything asked before it say nothing new
  return {
    async turn() {
      for (;;) {
        const wait = until - Date.now();
        if (wait <= 0) break;
        await pause(wait, signal);
      }
      if (gap) until = Date.now() + gap;
    },
    fine(asked) {
      if (gap && ++arrived % 25 === 0) gap = Math.min(gap, Math.max(GAP_LEAST_MS, gap / 2));
      if (refused && asked > since) { refused = 0; onWait?.(false); }
    },
    slow(res, asked) {
      if (refused && asked <= since) return;
      if (refused >= busyWait.length) throw refusal(res);
      const told = Number(res.headers.get('retry-after')) * 1000 || 0;
      since = Date.now();
      until = since + Math.max(busyWait[refused], Math.min(told, BUSY_MOST_MS));
      refused++;
      gap = Math.min(busyWait[0], (gap || GAP_MS / 2) * 2);
      onWait?.(true);
    }
  };
}

/** The live list of states and their parts. */
export async function fetchList(signal, tries = [2000, 6000]) {
  let res = await fetch('packs/index.json', { cache: 'no-cache', signal });
  for (const wait of tries) {
    if (!isBusy(res)) break;
    await pause(wait, signal);
    res = await fetch('packs/index.json', { cache: 'no-cache', signal });
  }
  if (!res.ok) throw refusal(res);
  const list = await res.json();
  if (list.format !== FORMAT) throw new Error('made for a newer version of the app');
  return list;
}

/**
 * The areas a phone keeps with no state downloaded: those in use, then the nearest
 * others, as many as fit. Pure.
 * @param {{ id: string, at: number[], parts: { hash: string, size: number }[] }[]} areas  From fetchList().
 * @param {{ first?: string[], from?: { lat: number, lng: number } }} [near]
 */
export function areasNear(areas, { first = [], from } = {}, room = AREAS_KEPT) {
  const wanted = new Set(first);
  const km = (a) => (from ? kmBetween(from, { lat: a.at[0], lng: a.at[1] }) : 0);
  const order = areas.map((a) => [wanted.has(a.id) ? 0 : 1, km(a), a]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , a]) => a);
  const out = [];
  for (const a of order) {
    room -= a.parts.reduce((n, p) => n + p.size, 0);
    if (room < 0) break;
    out.push(a);
  }
  return out;
}

/**
 * The parts a choice needs, and what of that is still to download. Pure.
 * @param {object} list   From fetchList().
 * @param {{ packs: string[], photos?: boolean, shade?: boolean, lines?: boolean, near?: object }} choice  `near` is for areasNear().
 * @param {Set<string>} [held]  From heldParts(): what is already on the phone.
 */
export function plan(list, choice, held = new Set()) {
  const own = choice.packs.map((k) => list.packs[k]).filter(Boolean);
  const all = new Map();
  for (const p of [...list.app, ...areasNear(list.areas ?? [], choice.near).flatMap((a) => a.parts), ...own.flatMap((x) => x.parts), ...Object.keys(EXTRAS).filter((k) => choice[k]).flatMap((k) => own.flatMap((x) => x[k] ?? []))]) all.set(p.hash, p.size);
  const missing = [...all].filter(([hash]) => !held.has(hash));
  // Photos change parts when an animal turns up in one more state. A part whose photos
  // are all here already is put together on the phone, so it is nothing to download.
  const [here, fetched] = [[], []];
  for (const p of missing) (list.photos?.[p[0]]?.every((id) => held.has(PHOTO + id)) ? here : fetched).push(p);
  const sum = (xs) => xs.reduce((n, [, size]) => n + size, 0);
  return { all, missing: fetched, here, bytes: sum(fetched), total: sum([...all]) };
}

/** Path -> name of the part it is in, for what the phone uses now. */
const partOf = async (cache) => (await (await cache.match(INSTALLED))?.json())?.where ?? {};

/** Names of the parts on this phone, finished download or not, and of the photos ("photo/123") in the ones it uses. */
export async function heldParts() {
  if (typeof caches === 'undefined' || !(await caches.has(PACK_CACHE))) return new Set();
  const cache = await caches.open(PACK_CACHE);
  const parts = (await cache.keys()).map((r) => r.url).filter((u) => u.startsWith(PART)).map((u) => u.slice(PART.length));
  const held = new Set(parts);
  for (const [path, hash] of Object.entries(await partOf(cache))) if (path.startsWith(PHOTO) && held.has(hash)) held.add(path);
  return held;
}

/** What a part holds, from the list at its front: [path, how it is stored, first byte, bytes]. */
async function listOf(blob) {
  let at = 4 + new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true);
  return JSON.parse(await blob.slice(4, at).text()).map(([path, how, bytes]) => { at += bytes; return [path, how, at - bytes, bytes]; });
}

/**
 * A part of photos put together from photos already on this phone, byte for byte as the
 * website would send it (makePart in scripts/packs/format.mjs). Null when it can't be, or
 * a photo has changed since: its name is worked out from the contents.
 */
async function photoPart(cache, hash, ids) {
  const where = await partOf(cache);
  const lists = new Map();
  const found = [];
  for (const id of ids) {
    const from = where[PHOTO + id];
    if (!lists.has(from)) {
      const blob = await (await cache.match(PART + from))?.blob();
      lists.set(from, blob && { blob, files: new Map((await listOf(blob)).map((f) => [f[0], f])) });
    }
    const [path, how, start, bytes] = lists.get(from)?.files.get(PHOTO + id) ?? [];
    if (how !== 'raw') return null;
    found.push({ path, bytes, body: lists.get(from).blob.slice(start, start + bytes) });
  }
  const named = new Blob([`format ${FORMAT}\n`, ...found.flatMap((f) => [`${f.path}\nraw\n${f.bytes}\n`, f.body])]);
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', await named.arrayBuffer()));
  if ([...sum].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, hash.length) !== hash) return null;
  const front = new TextEncoder().encode(JSON.stringify(found.map((f) => [f.path, 'raw', f.bytes])));
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, front.length, true);
  return new Blob([size, front, ...found.map((f) => f.body)]);
}

const tellWorker = () => navigator.serviceWorker?.controller?.postMessage('hf-pack-changed');

/** One part. A dropped connection is common, so it is tried again before the whole download stops. */
async function fetchPart(hash, size, signal, wait, pace) {
  for (let left = PART_TRIES; ;) {
    await pace.turn();
    const asked = Date.now();
    try {
      const res = await fetch(`packs/${hash}.bin`, { signal });
      if (isBusy(res)) { pace.slow(res, asked); continue; }
      if (!res.ok) throw refusal(res);
      const blob = await res.blob();
      if (blob.size !== size) throw new Error('a file arrived incomplete');
      pace.fine(asked);
      return blob;
    } catch (err) {
      if (err.gone || err.busy || signal?.aborted || --left < 1) throw err;
      await pause(wait, signal);
    }
  }
}

/**
 * Download what is missing, then switch to it in one step. Until that step the
 * phone keeps using what it had. Rejects with an AbortError if o.signal aborts.
 * @param {object} list
 * @param {{ packs: string[], photos?: boolean, shade?: boolean, lines?: boolean }} choice
 * @param {{ signal?: AbortSignal, onProgress?: (share: number) => void, onWait?: (waiting: boolean) => void, retryWait?: number, busyWait?: number[] }} [o]
 */
export async function download(list, choice, { signal, onProgress, onWait, retryWait = 2000, busyWait } = {}) {
  const want = plan(list, choice, await heldParts());
  const cache = await caches.open(PACK_CACHE);
  const queue = [...want.missing];
  for (const [hash, size] of want.here) {
    signal?.throwIfAborted();
    const made = await photoPart(cache, hash, list.photos[hash]).catch(() => null);
    if (made?.size === size) await cache.put(PART + hash, new Response(made)); else { queue.push([hash, size]); want.bytes += size; }
  }
  let got = 0;
  const pace = pacer({ signal, busyWait, onWait });
  const worker = async () => {
    while (queue.length) {
      signal?.throwIfAborted();
      const [hash, size] = queue.shift();
      await cache.put(PART + hash, new Response(await fetchPart(hash, size, signal, retryWait, pace)));
      got += size;
      onProgress?.(got / want.bytes);
    }
  };
  // One failing stops the rest, but what is already arriving is kept for next time.
  const ends = await Promise.allSettled(Array.from({ length: AT_ONCE }, () => worker().catch((err) => { queue.length = 0; throw err; })));
  const failed = ends.find((x) => x.status === 'rejected');
  if (failed) throw failed.reason;
  signal?.throwIfAborted();

  const where = {};
  for (const hash of want.all.keys()) {
    const hit = await cache.match(PART + hash);
    if (!hit) throw new Error('a file went missing'); // the phone cleared it, or another tab did
    for (const [path] of await listOf(await hit.blob())) where[path] = hash;
  }
  signal?.throwIfAborted();
  await cache.put(INSTALLED, new Response(JSON.stringify({ format: FORMAT, v: list.v, where })));
  const meta = { at: Date.now(), v: list.v, packs: choice.packs.filter((k) => list.packs[k]), ...extrasOf(choice), bytes: want.total };
  try { localStorage.setItem(PACK_KEY, JSON.stringify(meta)); } catch { /* private mode */ }
  tellWorker();
  for (const hash of await heldParts()) if (!hash.startsWith(PHOTO) && !want.all.has(hash)) await cache.delete(PART + hash);
  return meta;
}

/**
 * The same, but if a new version of the site goes live half way, which takes the
 * old parts away, ask for the new list and carry on with what is still missing.
 * @returns {Promise<object>} The list that was used in the end.
 */
export async function downloadLatest(list, choice, o = {}, { tries = 4, wait = 3000 } = {}) {
  for (let now = list, left = tries; ; left--) {
    try {
      await download(now, choice, o);
      return now;
    } catch (err) {
      if (!err.gone || left <= 1) throw err;
      await new Promise((r) => { setTimeout(r, wait); });
      now = await fetchList(o.signal);
    }
  }
}

/** Delete every downloaded state, or the parts of a first download that was stopped. */
export async function removePacks() {
  try { localStorage.removeItem(PACK_KEY); } catch { /* private mode */ }
  await caches.delete(PACK_CACHE);
  tellWorker();
}

/** Tells whether a file of the app is already in a downloaded state. */
export async function packHolds() {
  if (!readKept() || !(await caches.has(PACK_CACHE))) return () => false;
  const { where = {} } = await (await (await caches.open(PACK_CACHE)).match(INSTALLED))?.json() ?? {};
  const here = new URL('./', location.href).href.split(/[?#]/)[0];
  return (url) => url.startsWith(here) && Object.hasOwn(where, url.split(/[?#]/)[0].slice(here.length).replace(/\.json\.gz$/, '.json') || 'index.html');
}
