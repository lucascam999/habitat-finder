// Saved spots (starred), kept on this phone only. Lucas (21 Dec): star spots
// to check out next and keep an eye on their scores in the Me tab.

const KEY = 'hf.savedSpots.v1';

/** Saved spot ids, newest first. */
export function loadSaved(store = globalThis.localStorage) {
  try {
    const v = JSON.parse(store?.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}

export function saveSaved(ids, store = globalThis.localStorage) {
  try { store?.setItem(KEY, JSON.stringify([...new Set(ids)])); globalThis.dispatchEvent?.(new Event('hf-logs-changed')); } catch { /* storage full */ }
}

/** Star or unstar a spot. Returns true when it is now saved. */
export function toggleSaved(id, store = globalThis.localStorage) {
  const ids = loadSaved(store);
  const on = !ids.includes(id);
  saveSaved(on ? [id, ...ids] : ids.filter((x) => x !== id), store);
  return on;
}
