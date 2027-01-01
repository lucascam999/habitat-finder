// A person's own stops to check: a rock wall, a wet spot, a good pile of logs
// (Lucas, 29 Dec 2026). They are private. They are saved with the person's own
// account settings (PROFILE_KEYS in src/account-data.js) under a key of their
// own, so they never go near the edits that are sent to be shared
// (src/spot-edits.js). No DOM or network, so Node tests can run it.
import { kmBetween } from './data.js';
import { spotsNow } from './saved.js';
import { animalsUsing } from './stops.js';

export const MY_STOPS_KEY = 'hf.myStops.v1';
/** What a stop can be. places: which animals to name there (src/stops.js). None for a pile to flip: the app never suggests flipping. */
export const MY_KINDS = {
  rock: { label: 'Rock wall or ledge', places: ['rock'] },
  creek: { label: 'Creek', places: ['creek'] },
  waterfall: { label: 'Waterfall', places: ['waterfall', 'creek'] },
  pond: { label: 'Pond or dam', places: ['still-water'] },
  swamp: { label: 'Swamp or soak', places: ['still-water', 'soak'] },
  litter: { label: 'Deep leaf litter', places: ['leaf-litter'] },
  trees: { label: 'Good trees or hollows', places: ['trees'] },
  shrubs: { label: 'Low shrubs or heath', places: ['shrubs'] },
  ground: { label: 'Bare or sandy ground', places: ['open-ground'] },
  flip: { label: 'Logs or rocks to flip', places: [] },
  other: { label: 'Something else', places: [] }
};
const MAX_KM = 15; // as for spot edits: catches a map dragged far away
const r5 = (n) => Math.round(n * 1e5) / 1e5;
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const good = (s) => s && typeof s === 'object' && typeof s.spotId === 'string' && Object.hasOwn(MY_KINDS, s.type) && num(s.lat) && num(s.lng) && typeof s.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.seenOn);

/** Two phones changed them: keep all of both, the first one's words where they clash. Removed on either is removed. */
export function mergeMyStops(mine, theirs) {
  const all = { ...theirs, ...mine };
  for (const [id, s] of Object.entries(theirs)) if (s?.gone) all[id] = s;
  return all;
}

/** A, B, C and on to Z, then AA. Numbers belong to the app's own stops. */
export const letterOf = (i) => (i >= 26 ? letterOf(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** Up to four animals to look for there: ones on the spot's list whose record says they use such a place. */
export const looksAt = (stop, spot, o) => animalsUsing(spot, MY_KINDS[stop.type].places, o).slice(0, 4);

/** @param {{ storage?: Storage, changed?: () => void }} o  changed() asks for the account to be saved soon */
export function createMyStops({ storage = globalThis.localStorage, changed = () => {} } = {}) {
  /** All of them by id, read fresh: another account may have logged in. A removed one stays as `gone`, so another phone does not bring it back. */
  const read = () => { try { const d = JSON.parse(spotsNow(storage.getItem(MY_STOPS_KEY) || '{}')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; } };
  function write(all) {
    try { storage.setItem(MY_STOPS_KEY, JSON.stringify(all)); } catch { return false; }
    changed();
    return true;
  }
  return {
    /** A spot's stops, oldest first, each with its letter. */
    forSpot: (spotId) => Object.entries(read()).filter(([, s]) => good(s) && s.spotId === spotId)
      .sort(([a, x], [b, y]) => (x.at || 0) - (y.at || 0) || a.localeCompare(b)).map(([id, s], i) => ({ ...s, id, letter: letterOf(i) })),
    /** Returns what is wrong in words, or null when it is saved. */
    save({ id = null, spot, type, name, at, via, seenOn }) {
      const km = kmBetween(at, spot.location);
      if (!(km <= MAX_KM)) return `this is ${km.toFixed(1)} km from the spot (limit ${MAX_KM} km)`;
      const all = read();
      const now = Date.now();
      const key = id || `stop-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const stop = { spotId: spot.id, type, name: name.replace(/\s+/g, ' ').trim().slice(0, 80), lat: r5(at.lat), lng: r5(at.lng), via: via === 'gps' ? 'gps' : 'map', seenOn, at: all[key]?.at || now };
      return write({ ...all, [key]: stop }) ? null : 'this phone is out of storage or blocks it';
    },
    remove: (id) => write({ ...read(), [id]: { gone: true } })
  };
}
