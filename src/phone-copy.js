// In the Android app only: a second copy of the walks and settings, in the
// phone's own files (KeptPlugin.java). What a page saves can take a minute to
// reach the disk there, and Android can close the app sooner: a walk just
// finished, or a find just logged, would be gone.
//
// Each save has a number, kept on both sides. After a loss the phone's number is
// the higher one, and its copy goes back in before the app reads anything.
import { ACCOUNT_KEY, PROFILE_KEYS, STATE_KEY } from './account-data.js';
import { ACTIVE_KEY, LOGS_KEY } from './log-core.js';
import { phoneFiles } from './native.js';
import { PLACE_KEY } from './reopen.js';

const COUNT_KEY = 'hf-kept';
const KEYS = new Set([LOGS_KEY, ACTIVE_KEY, STATE_KEY, ACCOUNT_KEY, PLACE_KEY, ...PROFILE_KEYS]);
const WAIT_MS = 1000;

const who = (text) => { try { return JSON.parse(text)?.uid ?? null; } catch { return null; } };

/**
 * Put back what was lost, then keep the copy up to date. Never stops the app from starting.
 * @returns {Promise<boolean>}  did Android drop the app since it was last on screen
 */
export async function startPhoneCopy({ files = phoneFiles(), store = globalThis.localStorage, doc = globalThis.document, wait = WAIT_MS } = {}) {
  if (!files) return false;
  let count = Number(store.getItem(COUNT_KEY)) || 0;
  let dropped = false;
  try {
    const kept = await files.read(count);
    dropped = Boolean(kept.dropped);
    const newer = kept.count > count;
    count = Math.max(count, kept.count);
    // Someone else logged in or out in between: their things must not mix, and are online.
    if (newer && who(kept.values[ACCOUNT_KEY]) === who(store.getItem(ACCOUNT_KEY))) {
      for (const k of KEYS) {
        if (typeof kept.values[k] === 'string') store.setItem(k, kept.values[k]); else store.removeItem(k);
      }
      store.setItem(COUNT_KEY, String(count));
    }
  } catch (err) {
    console.warn('[habitat-finder] phone copy', err?.message);
    return dropped; // unreadable: leave it as it is
  }

  const changed = new Set(KEYS); // the first save is of everything
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = null;
    if (!changed.size) return;
    const values = Object.fromEntries([...changed].map((k) => [k, store.getItem(k)]));
    changed.clear();
    count += 1;
    try { store.setItem(COUNT_KEY, String(count)); } catch { /* full: the phone's copy is then the only newest one */ }
    files.keep(count, values).catch((err) => {
      for (const k of Object.keys(values)) changed.add(k); // again with the next one
      console.warn('[habitat-finder] phone copy', err?.message);
    });
  };
  const touched = (k) => {
    if (!KEYS.has(k)) return;
    changed.add(k);
    if (doc.visibilityState !== 'visible') save(); else timer ??= setTimeout(save, wait);
  };
  for (const name of ['setItem', 'removeItem']) {
    const proto = Object.getPrototypeOf(store);
    const real = proto[name];
    proto[name] = function (k, ...rest) {
      real.call(this, k, ...rest);
      if (this === store) touched(String(k));
    };
  }
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState !== 'visible') save(); });
  save();
  return dropped;
}
