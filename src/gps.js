// The GPS track of a live walk. A web page cannot record with the screen locked,
// so it asks the phone to keep the screen on, and marks the place where GPS went
// quiet instead of drawing a made-up line. In the Android and iPhone app the
// phone itself records (src/native.js), and this reads what it kept.
import { addTrackFix, GOOD_M, ROUGH_M } from './walk-core.js';

/**
 * @param {object} o { geo, recorder (walkRecorder() in native.js) or null, get() -> active walk or null, set(walk) -> saved?, onUpdate() }
 */
export function createTracker({ geo, recorder = null, get, set, onUpdate = () => {} }) {
  let id = null; // the web page's GPS watch, or 'app' while the phone records
  let lock = null;
  let last = null; // last usable fix: { lat, lng, accuracy, heading, at }
  let error = '';

  async function keepAwake() {
    if (recorder || lock || id === null) return;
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

  /** Fixes in time order: one from a web page, or everything the phone kept while the app was closed. */
  function take(fixes) {
    const w = get();
    if (!w?.gps) { stop(); return; }
    w.track = w.track || [];
    let kept = false;
    for (const f of fixes) {
      const at = new Date(f.time).toISOString();
      if (last && at <= last.at) continue; // read twice
      error = f.accuracy <= GOOD_M ? '' : `Weak GPS, only good to ${Math.round(f.accuracy)} m`;
      if (!(f.accuracy <= ROUGH_M)) continue;
      kept = addTrackFix(w.track, f, at, last?.at, w.method === 'cruise' ? 25 : 10) || kept;
      last = { lat: f.lat, lng: f.lng, accuracy: f.accuracy, heading: Number.isFinite(f.heading) && f.speed > 0.5 ? f.heading : null, at };
    }
    if (kept && set(w) === false) error = 'This phone is out of storage, so the track is no longer being saved.';
    onUpdate();
  }
  const NO_FIX = 'No GPS fix yet. It needs a clear view of the sky, and longer with no signal.';

  function start() {
    if ((!geo && !recorder) || id !== null) return;
    error = '';
    if (recorder) {
      id = 'app';
      const w = get();
      // Carry on from the last point this walk has: the phone may have more.
      const since = Date.parse(w?.track?.at(-1)?.[2] ?? w?.startedAt) || Date.now();
      recorder.start({ since, title: w?.title, onFixes: take, onError: (why) => {
        error = { denied: 'Location blocked. Allow precise location for Herp Finder in the phone settings.', off: 'Location is switched off on this phone.' }[why] || 'The phone could not start recording. Pause GPS and start it again.';
        onUpdate();
      } });
      return;
    }
    id = geo.watchPosition(({ coords: c }) => take([{ lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, heading: c.heading, speed: c.speed, time: Date.now() }]), (err) => {
      error = err.code === 1 ? 'Location blocked. Allow it in your browser settings.' : NO_FIX;
      onUpdate();
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    keepAwake();
  }
  function stop() {
    if (id !== null && !recorder) geo.clearWatch(id);
    recorder?.stop(); // also ends a recording left over from a walk that is gone
    id = null;
    last = null;
    error = '';
    lock?.release().catch(() => {});
    lock = null;
  }
  return {
    available: Boolean(geo || recorder), start, stop,
    /** What to tell the person when the phone records by itself, else ''. */
    background: recorder?.note || '',
    state: () => ({ on: id !== null, awake: Boolean(lock), fix: last, error }),
    /** Where the phone is now, if a good fix came in the last minute. */
    here: () => (last && last.accuracy <= GOOD_M && Date.now() - Date.parse(last.at) < 60000 ? last : null)
  };
}
