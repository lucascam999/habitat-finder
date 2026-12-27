// A file opened with Herp Finder from another app, such as the zip FrogID emails
// (Lucas, 28 Dec 2026). In the Android and iPhone app it comes from the phone's
// "Open with" and Share (src/native.js). On a website added to an Android home
// screen it comes from Share: sw.js keeps the file for this page to pick up.
// An iPhone gives a website neither, so there the file is picked in Me.
// The file is read on the phone and sent nowhere.
import { appOpenedFile } from './native.js';

// The same names are in sw.js.
export const OPENED = 'hf-opened-v1';
export const OPENED_KEY = 'https://saved.invalid/opened';
const HASH = '#opened';

/** The shared file sw.js kept, once. */
async function takeShared() {
  const cache = await caches.open(OPENED);
  const res = await cache.match(OPENED_KEY);
  if (!res) return null;
  await cache.delete(OPENED_KEY);
  return res.blob();
}

/** Calls back with each file opened with the app, also one from before this page was ready. */
export function onOpenedFile(callback) {
  appOpenedFile(callback);
  const look = async () => {
    if (location.hash !== HASH) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    try {
      const file = await takeShared();
      if (file) callback(file);
    } catch (err) { console.warn('[habitat-finder] could not read the shared file', err?.message); }
  };
  window.addEventListener('hashchange', look);
  look();
}
