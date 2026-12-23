// One GPS watcher for a live walk. A web page cannot record with the screen
// locked, so it asks the phone to keep the screen on, and marks the place where
// GPS went quiet instead of drawing a made-up line.
import { addTrackFix } from './walk-core.js';

/**
 * @param {object} o { geo, get() -> active walk or null, set(walk) -> saved?, onUpdate() }
 */
export function createTracker({ geo, get, set, onUpdate = () => {} }) {
  let id = null;
  let lock = null;
  let last = null; // last usable fix: { lat, lng, accuracy, heading, at }
  let error = '';

  async function keepAwake() {
    if (lock || id === null) return;
    try {
      const got = await navigator.wakeLock?.request('screen');
      if (!got) return;
      if (id === null) { got.release().catch(() => {}); return; }
      lock = got;
      got.addEventListener?.('release', () => { lock = null; onUpdate(); });
      onUpdate();
    } catch { /* battery saver or not supported: the panel says to keep it open */ }
  }
  globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

  function start() {
    if (!geo || id !== null) return;
    error = '';
    id = geo.watchPosition((pos) => {
      const w = get();
      if (!w?.gps) { stop(); return; }
      const c = pos.coords;
      const at = new Date().toISOString();
      error = c.accuracy <= 50 ? '' : `Weak GPS, only good to ${Math.round(c.accuracy)} m`;
      if (c.accuracy <= 50) {
        w.track = w.track || [];
        const kept = addTrackFix(w.track, { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy }, at, last?.at, w.method === 'cruise' ? 25 : 10);
        last = { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, heading: Number.isFinite(c.heading) && c.speed > 0.5 ? c.heading : null, at };
        if (kept && set(w) === false) error = 'This phone is out of storage, so the track is no longer being saved.';
      }
      onUpdate();
    }, (err) => {
      error = err.code === 1 ? 'Location blocked. Allow it in your browser settings.' : 'No GPS fix yet. It needs a clear view of the sky.';
      onUpdate();
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    keepAwake();
  }
  function stop() {
    if (id !== null) geo.clearWatch(id);
    id = null;
    last = null;
    error = '';
    lock?.release().catch(() => {});
    lock = null;
  }
  return {
    available: Boolean(geo), start, stop,
    state: () => ({ on: id !== null, awake: Boolean(lock), fix: last, error }),
    /** Where the phone is now, if a good fix came in the last minute. */
    here: () => (last && Date.now() - Date.parse(last.at) < 60000 ? last : null)
  };
}
