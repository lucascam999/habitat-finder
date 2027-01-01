// Saved spots (starred), kept on this phone only. Lucas (21 Dec): star spots
// to check out next and keep an eye on their scores in the Me tab.

const KEY = 'hf.savedSpots.v1';

/** Spots that turned out to be the same walk as another: old id -> the one kept. Stars, logged walks, own stops and links follow. */
export const SAME_WALK = { 'okeefe-rd-track-annangrove': 'okeefe-rd-track' };
export const spotNow = (id) => (Object.hasOwn(SAME_WALK, id) ? SAME_WALK[id] : id);
/** The same for anything kept as JSON text. Only a whole id in quotes changes, so a walk keeps its own id, which has the spot's in it. */
export const spotsNow = (text) => Object.entries(SAME_WALK).reduce((t, [old, now]) => t.replaceAll(`"${old}"`, `"${now}"`), text);

/** Saved spot ids, newest first. */
export function loadSaved(store = globalThis.localStorage) {
  try {
    const v = JSON.parse(spotsNow(store?.getItem(KEY) || '[]'));
    return Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string'))] : [];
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
