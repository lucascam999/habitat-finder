// Who this phone belongs to, as far as the app needs to know: where trips
// start from, and whether it was already in use before the app asked. Home is
// personal: it is saved with the account and cleared on log out.
import { LOGS_KEY } from './log-core.js';
import { START } from './spot-filter.js';
import { DEFAULT_TARGETS, saveTargets } from './targets.js';

export const HOME_KEY = 'hf.home.v1';
export const PHONE_KEY = 'hf.phone.v1';
// The first version always started here. Only a phone with walks or a username
// from then gets it as its own home, so nobody else ever sees it.
const FIRST_HOME = { lat: -33.7177, lng: 151.1153, name: 'Home, Wahroonga' };
function keepFirstHome(store) {
  let walks = [];
  try { walks = JSON.parse(store.getItem(LOGS_KEY)) || []; } catch { /* unreadable */ }
  if (!savedHome(store) && (walks.length || store.getItem('hf.inatUser.v1'))) store.setItem(HOME_KEY, JSON.stringify(FIRST_HOME));
}

/**
 * Run once before anything else touches storage. A phone that already has
 * anything of ours keeps its targets, and its start point becomes home. A new
 * phone starts with no targets and gets asked where trips start from.
 * @returns {boolean} true while the welcome has not been answered
 */
export function setUpPhone(store = globalThis.localStorage) {
  try {
    const known = store.getItem(PHONE_KEY);
    if (known === 'before') { keepFirstHome(store); store.setItem(PHONE_KEY, 'new'); }
    if (known) return known === 'ask';
    // The theme alone says nothing: it is not a sign of earlier use.
    const used = Array.from({ length: store.length }, (_, i) => store.key(i)).some((k) => /^hf[.-]/.test(k) && k !== 'hf.theme.v1');
    if (!used) saveTargets([], store);
    else if (store.getItem('hf-targets') === null) saveTargets(DEFAULT_TARGETS, store);
    if (used) keepFirstHome(store);
    store.setItem(PHONE_KEY, used ? 'new' : 'ask');
    return !used;
  } catch { return false; /* private mode: nothing would be remembered, so do not ask */ }
}

/** The welcome was answered or skipped: do not ask again. */
export function welcomeDone(store = globalThis.localStorage) {
  try { store.setItem(PHONE_KEY, 'new'); } catch { /* private mode */ }
}

/** The home someone has set, or null. */
export function savedHome(store = globalThis.localStorage) {
  try {
    const h = JSON.parse(store.getItem(HOME_KEY));
    return Number.isFinite(h?.lat) && Number.isFinite(h?.lng) && typeof h.name === 'string' ? { lat: h.lat, lng: h.lng, name: h.name } : null;
  } catch { return null; }
}

/** Where trips start from: home, or the middle of Sydney until one is set. */
export const home = (store = globalThis.localStorage) => savedHome(store) || START;

/** Save a place as home. A searched place keeps its short name, GPS is just "Home". */
export function saveHome(place, store = globalThis.localStorage) {
  const short = place.name.split(',')[0].trim();
  const h = { lat: place.lat, lng: place.lng, name: !short || short === 'My location' ? 'Home' : `Home, ${short}` };
  try { store.setItem(HOME_KEY, JSON.stringify(h)); } catch { /* private mode: until the app closes */ }
  return h;
}
export function clearHome(store = globalThis.localStorage) {
  try { store.removeItem(HOME_KEY); } catch { /* private mode */ }
}
