// Pulling down to refresh reloads the whole app, so everything is fetched
// again. This brings back where you were (Lucas, 26 Dec): kept for the open
// window only, and used only after a refresh, so a fresh start opens the map.
//
// A phone short of memory also drops an app while another one is in front, and
// it loads again on coming back. To the person that is the same app, so that
// brings the place back too (Lucas, 28 Dec), for as long as src/away.js counts
// as a quick look. Closing the app yourself is still a fresh start.
import { LONG_AWAY_MS } from './away.js';

const KEY = 'hf-place';
/** For the Android app to leave when Android dropped it, not the person. It does not yet: its half is in commit 692770da and failed in the emulator. */
const DROPPED = 'hf-back';

/** 'refresh', 'dropped' or null for a fresh start. */
export function howOpened({ perf = globalThis.performance, doc = globalThis.document } = {}) {
  if (doc?.cookie?.includes(`${DROPPED}=1`)) {
    doc.cookie = `${DROPPED}=; Max-Age=0; path=/`;
    return 'dropped';
  }
  if (doc?.wasDiscarded) return 'dropped';
  return perf?.getEntriesByType?.('navigation')[0]?.type === 'reload' ? 'refresh' : null;
}
/**
 * @param {() => object} read  what to keep, asked when the page goes away
 * @param {Storage[]} stores  the window's own, and the phone's for a dropped app, which loses its window
 */
export function keepPlace(read, stores = [globalThis.sessionStorage, globalThis.localStorage], now = Date.now) {
  const keep = () => {
    const place = JSON.stringify({ ...read(), at: now() });
    for (const s of stores) { try { s.setItem(KEY, place); } catch { /* private mode, or full */ } }
  };
  addEventListener('pagehide', keep);
  // A dropped page gets no pagehide.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') keep(); });
}
/** The place kept before this refresh, or {}. */
export function lastPlace(how = howOpened(), { store = globalThis.sessionStorage, phone = globalThis.localStorage, now = Date.now() } = {}) {
  try {
    const p = JSON.parse(store.getItem(KEY) ?? (how === 'dropped' ? phone.getItem(KEY) : null));
    store.removeItem(KEY);
    phone.removeItem(KEY);
    if (!how || !p || typeof p !== 'object') return {};
    return how === 'dropped' && !(now - p.at < LONG_AWAY_MS) ? {} : p;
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
