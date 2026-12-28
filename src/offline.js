// Offline mode, option B (Lucas, 20 Dec 2026; mockups in project files
// mockups/field-features/offline-options.png): whenever the app is open with
// signal, keep tonight's top spots saved on the phone. What is saved: the app
// itself, its data, tonight's spots' routes and habitat tiles, and our own
// background map around each spot (src/own-map-store.js). sw.js serves the
// files when there is no signal, and the map reads its own.
//
// Map tiles from anyone else's server are never saved: OpenStreetMap's may not
// be (OSMF tile usage policy).

import { kmBetween } from './data.js';
import { detailBlob } from './habitat-detail.js';
import { inApp } from './native.js';
import { optionBounds } from './route-lines.js';

export const SAVED = 'hf-offline-v1';
// Each save fills its own cache, named SAVED plus a time. DONE is put in last,
// so a cancelled or cut-off save is never mistaken for a finished one. sw.js
// reads the same marker. A cache named plain SAVED is a copy from before this.
export const DONE = 'https://saved.invalid/done';
export const META_KEY = 'hf-offline';
export const MODE_KEY = 'hf-offline-mode';
export const MODES = [['always', 'Wi-Fi and mobile'], ['wifi', 'Wi-Fi only'], ['off', 'Off']];

const SQUARE_ZOOM = 12; // habitat and background map come in squares of this zoom
const PAD_KM = 0.4; // map around each route
// Judgement call: habitat for this many squares is about 10 MB, so a save stays quick on mobile data.
export const MAX_SQUARES = 100;
// Re-save when the spots change, or every 3 hours so data stays fresh.
const STALE_MS = 3 * 3600 * 1000;

export function tileXY(lat, lng, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/** Bounding box of a spot, its parking and every route option, padded. */
export function spotBox(spot, route) {
  const pts = [[spot.location.lat, spot.location.lng]];
  if (spot.parking?.lat != null) pts.push([spot.parking.lat, spot.parking.lng]);
  for (const o of route?.options || []) pts.push(...(optionBounds(o) || []));
  const lats = pts.map((p) => p[0]);
  const lngs = pts.map((p) => p[1]);
  const dLat = PAD_KM / 111;
  const dLng = PAD_KM / (111 * Math.cos((lats[0] * Math.PI) / 180));
  return { s: Math.min(...lats) - dLat, n: Math.max(...lats) + dLat, w: Math.min(...lngs) - dLng, e: Math.max(...lngs) + dLng };
}

function tilesIn(box, z) {
  const [x0, y0] = tileXY(box.n, box.w, z);
  const [x1, y1] = tileXY(box.s, box.e, z);
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  return out;
}

/**
 * The habitat squares to save for these spots. Pure, tested in Node.
 * @returns {string[]}  zone keys, "x_y"
 */
export function offlinePlan(spots, routesById, zoneKeys = [], zoneZoom = SQUARE_ZOOM) {
  const known = new Set(zoneKeys);
  return [...new Set(spots.flatMap((s) => tilesIn(spotBox(s, routesById.get(s.id)), zoneZoom).map(([, x, y]) => `${x}_${y}`)))].filter((k) => !known.size || known.has(k));
}

const NEAR_KM = 20;
/**
 * Which spots to save, the same rule for any start point: tonight's picks,
 * then his starred spots wherever they are, then the nearest others, as many as fit.
 */
export function spotsToSave(picks, all, origin, routesById, starred = []) {
  const out = [...picks];
  const tiles = new Set();
  const own = (s) => tilesIn(spotBox(s, routesById.get(s.id)), SQUARE_ZOOM).map((t) => t.join('/'));
  for (const s of picks) for (const t of own(s)) tiles.add(t);
  const add = (s) => {
    const more = own(s).filter((t) => !tiles.has(t));
    if (tiles.size + more.length > MAX_SQUARES) return false;
    for (const t of more) tiles.add(t);
    out.push(s);
    return true;
  };
  for (const s of starred) if (!out.includes(s)) add(s);
  const near = all.filter((s) => !out.includes(s)).map((s) => [kmBetween(origin, s.location), s]).filter(([km]) => km <= NEAR_KM).sort((a, b) => a[0] - b[0]);
  for (const [, s] of near) if (!add(s)) break;
  return out;
}

export function readMeta() {
  try { return JSON.parse(localStorage.getItem(META_KEY)) || null; } catch { return null; }
}

// Off until switched on (Lucas, 21 Dec). A phone that already holds a saved
// copy from before the switch stays on, so its data is not dropped.
export function readMode() {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (MODES.some(([k]) => k === v)) return v;
    return readMeta()?.at ? 'always' : 'off';
  } catch { return 'off'; }
}

const copies = async () => (await caches.keys()).filter((k) => k.startsWith(SAVED)).sort().reverse();

/** Name of the newest finished copy, or null. */
async function finishedCopy() {
  const names = await copies();
  for (const k of names) if (k !== SAVED && await (await caches.open(k)).match(DONE)) return k;
  return names.includes(SAVED) ? SAVED : null;
}

/** A file from the finished copy as JSON, or null. */
export async function savedJson(path) {
  if (typeof caches === 'undefined') return null;
  const name = await finishedCopy();
  const hit = name && await (await caches.open(name)).match(new URL(path, location.href).href);
  return hit ? hit.json() : null;
}

/** Something kept in the finished copy, as a Blob, or null. */
export async function fromSavedCopy(key) {
  if (typeof caches === 'undefined') return null;
  const name = await finishedCopy();
  return await (name && await (await caches.open(name)).match(key))?.blob() ?? null;
}

/** Delete every copy, finished or not, except the ones named. */
async function clearCopies(keep = []) {
  for (const k of await copies()) if (!keep.includes(k)) await caches.delete(k);
}

/** Save again at the next chance, e.g. when files the copy relied on have gone. */
export function forgetSave() {
  try { localStorage.removeItem(META_KEY); } catch { /* private mode */ }
}

/** Turn offline saving off and delete the saved copy. */
export async function removeOffline() {
  saveMode('off');
  forgetSave();
  try { await clearCopies(); } catch { /* no cache API */ }
}

/** Ask the browser not to clear saved data when the phone runs low on space. */
export async function keepStored() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

export function saveMode(v) {
  try { localStorage.setItem(MODE_KEY, v); } catch { /* private mode */ }
}

/** Is this connection one to update over by itself? Pure. */
export function netOk(mode, conn = {}) {
  if (conn.online === false) return false;
  return !(mode === 'wifi' && conn.type && conn.type !== 'wifi' && conn.type !== 'ethernet');
}

/** Should an automatic save run now? Pure apart from its arguments. */
export function needsSave(meta, spotIds, now, mode, conn = {}) {
  if (mode === 'off' || !spotIds.length) return false;
  if (!netOk(mode, conn)) return false;
  if (!meta?.at) return true;
  const same = meta.spotIds?.length === spotIds.length && spotIds.every((id) => meta.spotIds.includes(id));
  return !same || now - meta.at > STALE_MS;
}

export function serviceWorkerOk() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof caches !== 'undefined' && window.isSecureContext;
}

export function register() {
  if (!serviceWorkerOk()) return;
  navigator.serviceWorker.register(inApp() ? 'sw.js?app' : 'sw.js').catch((err) => console.info('[habitat-finder] offline: no service worker', err.message));
}

/**
 * Save the app and tonight's spots. Fresh copy each time: the old saved set is
 * dropped only after the new one is complete, so a failed or cancelled save
 * leaves the earlier copy working. Rejects with an AbortError if o.signal aborts.
 * `files` are app files the page may not have loaded, but the copy is no good without.
 * `map` is our background map around the spots, in pieces: each has the name it is kept under and how to get it.
 * `have` says which files a downloaded state already holds, so they are not kept twice.
 * @param {{ spots: object[], routesById: Map, zoneKeys: string[], zoneIndex?: object, habitatDir: string, files?: string[], map?: { key: string, get: (signal) => Promise<Blob> }[], have?: (url: string) => boolean, signal?: AbortSignal, onProgress?: (done, total) => void }} o
 */
export async function saveOffline(o) {
  const zones = offlinePlan(o.spots, o.routesById, o.zoneKeys, o.zoneZoom);
  const here = new URL('./', location.href);
  // The app itself: every same-origin file this page has loaded (scripts,
  // styles, schemas, data, fonts, icons), with their cache-stamps.
  const app = new Set([here.href, new URL('index.html', here).href]);
  for (const e of performance.getEntriesByType('resource')) {
    const u = new URL(e.name);
    // Single route files are left out: `files` brings every route in one. Downloads too:
    // `map` has what is needed of them. So are parts of downloads: `map` has what it needs of them.
    if (u.origin === location.origin && !/\/sw\.js$|\/records\/routes\/|\/packs\//.test(u.pathname)) app.add(u.href);
  }
  const needed = (o.files || []).map((f) => new URL(f, here).href);
  for (const u of needed) app.add(u);
  // Kept under the name a tile has as a file of its own, wherever its bytes come from.
  const tiles = new Map(zones.map((k) => [new URL(`${o.habitatDir}/zones/${k}.${o.zoneIndex?.gz ? 'json.gz' : 'json'}`, here).href, k]));
  for (const u of tiles.keys()) app.add(u);
  const mapPieces = new Map((o.map || []).map((m) => [m.key, m.get]));
  const urls = [...[...app].filter((u) => !o.have?.(u)), ...mapPieces.keys()];
  const { signal } = o;
  signal?.throwIfAborted();
  const oldName = await finishedCopy();
  await clearCopies([oldName]); // leftovers of a save cut off when the app closed
  const old = oldName && await caches.open(oldName);
  const name = `${SAVED}-${Date.now()}`;
  const cache = await caches.open(name);
  let done = 0;
  let failed = 0;
  let short = false; // a needed file is missing
  const missed = (url) => { failed++; if (needed.includes(url)) short = true; };
  let next = 0;
  const worker = async () => {
    while (next < urls.length && !signal?.aborted) {
      const url = urls[next++];
      try {
        const get = mapPieces.get(url);
        // A piece of the map is named by its contents: one already saved is never fetched again.
        const kept = get && await old?.match(url);
        if (kept) { await cache.put(url, kept); done++; o.onProgress?.(done, urls.length); continue; }
        const res = get ? new Response(await get(signal)) : tiles.has(url) ? new Response(await detailBlob(o.habitatDir, 'zones', tiles.get(url), o.zoneIndex, signal)) : await fetch(url, { cache: 'no-cache', signal });
        if (res.ok) await cache.put(url, res);
        else missed(url);
      } catch {
        missed(url);
      }
      done++;
      if (!signal?.aborted) o.onProgress?.(done, urls.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (signal?.aborted) {
    await caches.delete(name);
    signal.throwIfAborted();
  }
  // Too much missing (lost signal half way): keep the previous save.
  if (short || failed > urls.length * 0.2) {
    await caches.delete(name);
    throw new Error(`${failed} of ${urls.length} files failed`);
  }
  // The marker makes it the saved copy.
  await cache.put(DONE, new Response('ok'));
  if (signal?.aborted) {
    await caches.delete(name);
    signal.throwIfAborted();
  }
  const meta = { at: Date.now(), spotIds: o.spots.map((s) => s.id), names: o.spots.map((s) => s.name), files: urls.length - failed, map: mapPieces.size };
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch { /* private mode */ }
  await clearCopies([name]);
  return meta;
}
