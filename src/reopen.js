// Pulling down to refresh reloads the whole app, so everything is fetched
// again. This brings back where you were (Lucas, 26 Dec): kept for the open
// window only, and used only after a refresh, so a fresh start opens the map.
const KEY = 'hf-place';

export function wasRefreshed(perf = globalThis.performance) {
  return perf?.getEntriesByType?.('navigation')[0]?.type === 'reload';
}
/** @param {() => object} read  what to keep, asked when the page goes away */
export function keepPlace(read, store = globalThis.sessionStorage) {
  addEventListener('pagehide', () => { try { store.setItem(KEY, JSON.stringify(read())); } catch { /* private mode */ } });
}
/** The place kept before this refresh, or {}. */
export function lastPlace(refreshed = wasRefreshed(), store = globalThis.sessionStorage) {
  try {
    const p = JSON.parse(store.getItem(KEY));
    store.removeItem(KEY);
    return refreshed && p && typeof p === 'object' ? p : {};
  } catch { return {}; }
}

/** Lists fill in as scores arrive, so keep trying until the page is long enough or someone touches it. */
export function restoreScroll(box, top, { wait = 10000 } = {}) {
  if (!box || !(top > 0)) return;
  const until = Date.now() + wait;
  let on = true;
  const stop = () => { on = false; };
  for (const e of ['pointerdown', 'wheel', 'keydown']) addEventListener(e, stop, { once: true, passive: true, capture: true });
  const go = () => {
    if (!on) return;
    if (Math.abs(box.scrollTop - top) > 2) box.scrollTop = top;
    if (Date.now() < until) setTimeout(go, 150);
  };
  go();
}
