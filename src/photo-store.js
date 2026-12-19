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
export async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode photo'))), 'image/jpeg', 0.82));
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
