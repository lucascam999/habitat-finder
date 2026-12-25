// Walk photos, kept on this phone in IndexedDB (too big for localStorage).
// Each photo is shrunk to at most 1280 px on its long side before saving.

const DB = 'habitat-finder';
const STORE = 'photos';
const MAX_SIDE = 1280;

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) { reject(new Error('IndexedDB not available')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }).createIndex('logId', 'logId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(result?.result ?? result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}

/** Shrink an image file to a JPEG blob. */
export async function shrink(file, maxSide = MAX_SIDE, quality = 0.82) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode photo'))), 'image/jpeg', quality));
}

/** Save photos for a log (or for the walk in progress, logId 'active'). Returns their ids. */
export async function addPhotos(logId, files) {
  const ids = [];
  for (const file of files) {
    const blob = await shrink(file);
    const id = `${logId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    await tx('readwrite', (s) => s.put({ id, logId, blob, added: new Date().toISOString() }));
    ids.push(id);
  }
  return ids;
}

export function photosFor(logId) {
  return tx('readonly', (s) => s.index('logId').getAll(logId)).then((r) => r || []);
}

/** Move the walk-in-progress photos onto the saved log. */
export async function reassign(fromLogId, toLogId) {
  const list = await photosFor(fromLogId);
  await tx('readwrite', (s) => { for (const p of list) s.put({ ...p, logId: toLogId }); });
  return list.length;
}

export async function removePhotos(logId) {
  const list = await photosFor(logId);
  await tx('readwrite', (s) => { for (const p of list) s.delete(p.id); });
}

export function removePhoto(id) {
  return tx('readwrite', (s) => s.delete(id));
}

// ---- For the online backup (src/backup.js) ----

export function allPhotos() {
  return tx('readonly', (s) => s.getAll()).then((r) => r || []);
}

export function putPhoto(photo) {
  return tx('readwrite', (s) => s.put(photo));
}

/**
 * Put these walks' photos away under a name (see account-data.js), or bring
 * them back. Away, their walk id starts with "<who>|", so nothing finds them.
 */
export async function setAside(logIds, who) {
  const ids = new Set(logIds);
  const list = (await allPhotos()).filter((p) => ids.has(p.logId));
  if (list.length) await tx('readwrite', (s) => { for (const p of list) s.put({ ...p, logId: `${who}|${p.logId}` }); });
}
export async function bringBack(who) {
  const list = (await allPhotos()).filter((p) => p.logId.startsWith(`${who}|`));
  if (list.length) await tx('readwrite', (s) => { for (const p of list) s.put({ ...p, logId: p.logId.slice(who.length + 1) }); });
  return list.length;
}

/** A photo as base64, squeezed further only if it is over maxBytes. */
export async function toBase64(blob, maxBytes) {
  let b = blob;
  for (const [side, quality] of [[MAX_SIDE, 0.7], [MAX_SIDE, 0.5], [900, 0.5]]) {
    if (b.size <= maxBytes) break;
    b = await shrink(blob, side, quality);
  }
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

export function fromBase64(text, type) {
  return new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type });
}
