// What on this phone belongs to a person, and how it is put away and brought
// back, so two people can use the app on one phone without mixing. No network
// and no DOM, so Node tests can run it.
//
// Whoever is using the app has their things under the normal keys. Anyone
// else's sit under "hf.of.<who>|<key>", where <who> is an account id or
// "guest" for things made with no login.
import { ACTIVE_KEY, LOGS_KEY } from './log-core.js';
import { FROGID_KEY } from './frogid.js';
import { FROGID_CHECK_KEY, FROGID_USER_KEY } from './frogid-profile.js';
import { mergeStores } from './recce-core.js';
import { MY_STOPS_KEY, mergeMyStops } from './my-stops.js';

export const GUEST = 'guest';
export const ACCOUNT_KEY = 'hf.backup.account.v1';
export const STATE_KEY = 'hf.backup.state.v1';
export const TARGETS_KEY = 'hf-targets';
const PREFIX = 'hf.of.';
const FILTER_KEY = 'hf.mapFilter.v1';

/** Belongs to the phone, whoever is logged in. Any key not listed counts as personal. */
const PHONE = new Set(['hf.theme.v1', 'hf.tipTicks.v1', 'hf.phone.v1', 'hf-place', 'hf-kept', 'hf-offline', 'hf-offline-mode', 'hf-offline-v1', 'hf-pack', 'hf-pack-net', 'hf.forecast.v2',
  'hf.inatLocalCounts.v1', 'hf-tonight-sort', 'hf.areas.v1', 'hf.walkMap.v1', 'hf.spotEdits.v1', FILTER_KEY, ACCOUNT_KEY]);
/** Personal, but not worth a warning: fetched again, or only the last places searched. */
const REFETCHED = new Set(['hf.inatLife.v1', 'hf.inatFinds.v1', 'hf.findWeather.v1', 'hf.inatWalks.v1', 'hf.walkWeather.v1', 'hf-tonight-saved', 'hf.startPlaces.v1', 'hf.joinedWalks.v1', 'hf.sharing.v1', FROGID_CHECK_KEY, STATE_KEY, 'hf.quizSeen.v1', 'hf.quizSetup.v1']);
/** Personal settings saved online with the account, beside the walks. */
export const PROFILE_KEYS = ['hf.home.v1', 'hf.inatUser.v1', TARGETS_KEY, 'hf.savedSpots.v1', 'hf.inatWalkOf.v1', 'hf.inatWalkPicks.v1', 'hf.inatSpotOf.v1', 'hf.recce.v1', MY_STOPS_KEY, 'hf.walkLearning.v1', 'hf.shareName.v1', FROGID_USER_KEY, FROGID_KEY, 'hf.herpQuiz.v1'];

const keysOf = (store) => Array.from({ length: store.length }, (_, i) => store.key(i));
const personal = (store) => keysOf(store).filter((k) => /^hf[.-]/.test(k) && !PHONE.has(k) && !k.startsWith(PREFIX));

/** Anything personal that no online copy covers, e.g. a half-drawn recce road. */
export const looseKeys = (store) => personal(store).filter((k) => k !== LOGS_KEY && !REFETCHED.has(k) && !PROFILE_KEYS.includes(k));
export const walkRunning = (store) => { const v = store.getItem(ACTIVE_KEY); return Boolean(v && v !== 'null'); };

/** Move keys, all or none. The old copy goes first, so a full phone still has room. */
function move(store, pairs) {
  const done = [];
  try {
    for (const [from, to] of pairs) {
      const v = store.getItem(from);
      store.removeItem(from);
      try { store.setItem(to, v); } catch (err) { store.setItem(from, v); throw err; }
      done.push([from, to]);
    }
  } catch (err) {
    for (const [from, to] of done.reverse()) { const v = store.getItem(to); store.removeItem(to); store.setItem(from, v); }
    throw err;
  }
}
const asideKeys = (store, who) => keysOf(store).filter((k) => k.startsWith(`${PREFIX}${who}|`));
export const hasAside = (store, who) => asideKeys(store, who).length > 0;

/** Put the current person's things away under their name. Throws, with nothing moved, if it cannot. */
export function putAside(store, who) {
  move(store, personal(store).map((k) => [k, `${PREFIX}${who}|${k}`]));
}
/** Bring someone's things back, or start them empty with no targets. */
export function bringBack(store, who) {
  move(store, asideKeys(store, who).map((k) => [k, k.slice(PREFIX.length + who.length + 1)]));
  if (store.getItem(TARGETS_KEY) === null) store.setItem(TARGETS_KEY, '[]');
  resetFilter(store);
}
/** Clear the current person's things off the phone. Only after checking they are all online. */
export function clearPersonal(store) {
  for (const k of personal(store)) store.removeItem(k);
}
/** Keep the radius, drop the start point and the filters that depend on the person. */
function resetFilter(store) {
  try {
    const f = JSON.parse(store.getItem(FILTER_KEY));
    if (f?.filter) store.setItem(FILTER_KEY, JSON.stringify({ ...f, filter: { ...f.filter, origin: null, newOnly: false, unseen: false, targetsOnly: false, speciesId: null } }));
  } catch { /* unreadable: the app falls back to defaults */ }
}

// ---- Settings saved with the account ----

export const readProfile = (store) => Object.fromEntries(PROFILE_KEYS.map((k) => [k, store.getItem(k)]));
export const sameProfile = (a = {}, b = {}) => PROFILE_KEYS.every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));

const parse = (t) => { try { return JSON.parse(t); } catch { return undefined; } };
/** Both sides changed: keep everything from both, the phone's where they clash. */
function both(key, mine, theirs) {
  const [a, b] = [parse(mine), parse(theirs)];
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify([...new Set([...a, ...b])]);
  if (key === 'hf.recce.v1' && a && b) return JSON.stringify(mergeStores(a, b));
  if (key === MY_STOPS_KEY && a && b) return JSON.stringify(mergeMyStops(a, b));
  if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify({ ...b, ...a });
  return mine || theirs;
}
/** base is what both sides held at the last sync, if there was one. */
export function mergeProfile(base, mine, theirs) {
  return Object.fromEntries(PROFILE_KEYS.map((k) => {
    const [m, t] = [mine[k] ?? null, theirs?.[k] ?? null];
    if (m === t || !theirs || t === null) return [k, m];
    if (m === null) return [k, base && (base[k] ?? null) === t ? null : t];
    if (base && (base[k] ?? null) === m) return [k, t];
    if (base && (base[k] ?? null) === t) return [k, m];
    return [k, both(k, m, t)];
  }));
}
export function writeProfile(store, p) {
  for (const k of PROFILE_KEYS) {
    if ((p[k] ?? null) === null) store.removeItem(k); else store.setItem(k, p[k]);
  }
}
