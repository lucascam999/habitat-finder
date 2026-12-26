// The kept forecast, in IndexedDB. It holds hourly weather for every spot, so
// it outgrew localStorage (about 5 MB, shared with walks and settings): at
// about 100 spots it filled it, and saving a walk could then fail.
// Same calls as localStorage, but each returns a promise.

const DB = 'habitat-finder-forecast';
const STORE = 'kept';
const WAIT_MS = 2000; // a stuck database must never hold up the scores

function run(mode, fn) {
  const work = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction(STORE, mode);
      const asked = fn(t.objectStore(STORE));
      t.oncomplete = () => { db.close(); resolve(asked.result); };
      t.onerror = t.onabort = () => { db.close(); reject(t.error); };
    };
  });
  const late = new Promise((_, reject) => { setTimeout(() => reject(new Error('forecast store timed out')), WAIT_MS); });
  return Promise.race([work, late]);
}

export const forecastStore = {
  later: true, // scores don't wait for a forecast to be kept
  async getItem(key) {
    // Older versions kept it in localStorage: clear that copy to free the space.
    try { globalThis.localStorage?.removeItem(key); } catch { /* private mode */ }
    return (await run('readonly', (s) => s.get(key))) ?? null;
  },
  setItem: (key, value) => run('readwrite', (s) => s.put(value, key)),
  removeItem: (key) => run('readwrite', (s) => s.delete(key))
};
