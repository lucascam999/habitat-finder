// How long was the app out of sight? Flipping to another app and back must not
// fetch or redraw anything (Lucas, 28 Dec 2026). Only a fresh open, a pull down
// (src/pull.js) or coming back after a long time away does.

/** Away this long counts as properly inactive. A judgement call, not from him. */
export const LONG_AWAY_MS = 3600 * 1000;

/**
 * Calls back(long) each time the app comes back on screen.
 * @param {(long: boolean) => void} back  long: away for an hour or more
 */
export function onReturn(back, { doc = document, now = () => Date.now() } = {}) {
  let left = null;
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') { left ??= now(); return; }
    const long = left !== null && now() - left >= LONG_AWAY_MS;
    left = null;
    back(long);
  });
}
