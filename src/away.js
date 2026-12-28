// How long was the app out of sight? Flipping to another app and back must not
// fetch or redraw anything (Lucas, 28 Dec 2026). Only a fresh open, a pull down
// (src/pull.js) or coming back after a long time away does, and after a shorter
// one only when a new version of the app is out (Lucas, 29 Dec 2026).

/** Away this long counts as properly inactive. A judgement call, not from him. */
export const LONG_AWAY_MS = 3600 * 1000;
/** Away this long, a new version is picked up (Lucas, 29 Dec 2026). */
export const NEW_VERSION_MS = 5 * 60 * 1000;
const ANSWER_MS = 3000; // later than this the person is already using the app

/**
 * Calls back(long) each time the app comes back on screen.
 * @param {(long: boolean, ms: number) => void} back  long: away for an hour or more; ms: how long
 */
export function onReturn(back, { doc = document, now = () => Date.now() } = {}) {
  let left = null;
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') { left ??= now(); return; }
    const ms = left === null ? 0 : now() - left;
    left = null;
    back(ms >= LONG_AWAY_MS, ms);
  });
}

const TRIED = 'hf-tried-version';
/**
 * Is a newer version of the app live than the one that is open? The build puts its version on every address in the page
 * (scripts/build.sh). Each is said once only, so a phone that can't get the new one yet never reloads over and over.
 */
export async function newerVersion({ doc = document, fetcher = fetch, store = sessionStorage } = {}) {
  const open = /\?v=(\w+)/.exec(doc.querySelector('script[src*="?v="]')?.getAttribute('src') ?? '')?.[1];
  if (!open) return false;
  try {
    const res = await fetcher('version.json', { cache: 'no-store', signal: AbortSignal.timeout?.(ANSWER_MS) });
    const { v } = res.ok ? await res.json() : {};
    if (!v || v === open || store.getItem(TRIED) === v) return false;
    store.setItem(TRIED, v);
    return true;
  } catch { return false; } // no signal, or too slow
}
