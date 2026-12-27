// Short clips of frog calls he added on a walk (src/frog-panel.js), kept on
// this phone only: never backed up, shared with a walk or put online. They go
// to iNaturalist only when he sends one himself from the phone's share sheet.
//
// The Android iNaturalist app takes a shared sound but not its time or place
// (github.com/inaturalist/iNaturalistAndroid, ObservationEditor.importSounds,
// read 27 Dec 2026), so the app says what to set there.

const DB = 'habitat-finder-calls';
const STORE = 'calls';
export const UPLOAD_URL = 'https://www.inaturalist.org/observations/upload';

function tx(mode, fn) {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) { reject(new Error('IndexedDB not available')); return; }
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: ['logId', 'speciesId'] }).createIndex('logId', 'logId');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => { db.close(); resolve(req?.result); };
      t.onerror = () => { db.close(); reject(t.error); };
    };
  });
}

/** 16 bit mono WAV, which iNaturalist takes. A quiet call is turned up, at most 20 times. */
export function toWav(samples, rate) {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const gain = Math.min(20, 0.9 / Math.max(peak, 1e-6));
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  text(36, 'data'); out.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => out.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v * gain)) * 32767), true));
  return out.buffer;
}

export const saveCall = (logId, speciesId, { samples, rate, at }) => tx('readwrite', (s) => s.put({ logId, speciesId, at, wav: toWav(samples, rate) }));
export const callFor = (logId, speciesId) => tx('readonly', (s) => s.get([logId, speciesId])).then((r) => r || null);
export const removeCall = (logId, speciesId) => tx('readwrite', (s) => s.delete([logId, speciesId]));
const callsFor = (logId) => tx('readonly', (s) => s.index('logId').getAll(logId)).then((r) => r || []);

/** Move the walk-in-progress calls onto the saved walk. */
export async function reassignCalls(from, to) {
  const list = await callsFor(from);
  if (list.length) await tx('readwrite', (s) => { for (const c of list) { s.delete([from, c.speciesId]); s.put({ ...c, logId: to }); } });
}
export async function removeCalls(logId) {
  const list = await callsFor(logId);
  if (list.length) await tx('readwrite', (s) => { for (const c of list) s.delete([logId, c.speciesId]); });
}

export const callFile = (call) => new File([call.wav], `${call.speciesId}.wav`, { type: 'audio/wav' });
export const canSend = (file) => Boolean(globalThis.navigator?.canShare?.({ files: [file] }));

/** Open the phone's share sheet. Nothing leaves the phone until he picks an app there. Resolves to false when it did not open. */
export async function sendCall(call) {
  try { await navigator.share({ files: [callFile(call)] }); return true; } catch (err) { return err.name === 'AbortError'; }
}
