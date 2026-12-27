// The phone's back button. On Android, back with a panel, the help page or a
// live walk on screen used to leave the app, and leaving stops a walk's GPS.
// Now it closes what is on top first. Pages with an address (a spot, a species,
// a region) already come back through the browser's own history.
//
// Uses CloseWatcher, which Chrome gives the back button to and which leaves the
// history alone. Where a browser has none, back works as it always did.

/**
 * @param {Array<{ open: () => boolean, close: () => void }>} layers  top one first
 * @param {{ Watcher?: any, doc?: Document, later?: typeof setTimeout }} o
 * @returns {{ closeTop: () => boolean, check: () => void }}  closeTop: false when there was nothing to close
 */
export function watchBack(layers, { Watcher = globalThis.CloseWatcher, doc = document, later = setTimeout } = {}) {
  let watcher = null;
  const top = () => layers.find((l) => l.open());
  function closeTop() {
    const layer = top();
    layer?.close();
    later(check);
    return Boolean(layer);
  }
  function check() {
    if (!Watcher) return;
    if (!top()) { watcher?.destroy(); watcher = null; return; }
    if (watcher) return;
    watcher = new Watcher();
    watcher.onclose = () => { watcher = null; closeTop(); };
  }
  // Everything here opens and closes with a tap, so look again after each one.
  doc.addEventListener('click', () => later(check));
  doc.addEventListener('visibilitychange', () => later(check));
  globalThis.addEventListener?.('popstate', () => later(check));
  check();
  return { closeTop, check };
}

/** A walk being recorded: the first back says so, a second within a few seconds leaves. */
export function walkGuard(recording, say, { ms = 4000, now = Date.now } = {}) {
  let until = 0;
  return {
    open: () => recording() && now() >= until,
    close: () => { until = now() + ms; say(ms); }
  };
}
