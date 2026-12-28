// A person's own FrogID recordings, read from the public profile they link in
// Settings (Lucas, 28 Dec 2026), the way iNaturalist is read from a username.
// FrogID answers phone apps but not other websites, so only the phone app asks
// (phoneGet in src/native.js). Confirmed frogs are saved with the account
// (src/frogid.js), so they show on the website too. No password, nobody else's profile, and
// nothing before the person has accepted CONSENT.
import { mergeFrogid, readFrogid, writeFrogid } from './frogid.js';
import { phoneGet } from './native.js';

export const FROGID_USER_KEY = 'hf.frogidUser.v1';
export const FROGID_CHECK_KEY = 'hf.frogidCheck.v1';
const CAPTURES_URL = 'https://www.frogid.net.au/api/user/captures/embed/user/';
const FROGS_URL = 'https://d2pifd398unoeq.cloudfront.net/frogs.json.gz'; // the names FrogID's own profile page loads
const MAX_AGE_MS = 6 * 60 * 60 * 1000; // same as iNaturalist

/** Shown once, before the first link is saved. Keep it true: src/shared-core.js decides what sharing a walk shows. */
export const CONSENT = 'Herp Finder reads your own public FrogID profile: when and where you recorded, and which frogs FrogID has confirmed. The confirmed ones are kept with your account and go on your walks and life list. What you put in the app may be used to help other people using it, but nobody else using it can see your walks or exact places unless you share a walk with them.';

/** The user number in a pasted profile link, the end of one, or the number itself. Null when there is none. */
export function cleanFrogidUser(text) {
  let s = String(text || '').trim();
  if (/[/.]/.test(s)) {
    const m = s.match(/^(?:https?:\/\/)?(?:www\.)?frogid\.net\.au\/p\/([^/?#\s]+)/i);
    if (!m) return null;
    s = m[1];
  }
  return s.match(/^(?:\S*-)?(\d{1,10})$/)?.[1] ?? null;
}

const read = (store, key) => { try { return JSON.parse(store?.getItem(key) || 'null'); } catch { return null; } };
/** The linked FrogID user number, or ''. */
export const getFrogidUser = (store = globalThis.localStorage) => String(read(store, FROGID_USER_KEY)?.id ?? '');
/** Link (after the person has accepted CONSENT) or, with '', unlink. Frogs already loaded stay. */
export function setFrogidUser(id, store = globalThis.localStorage) {
  if (id) store.setItem(FROGID_USER_KEY, JSON.stringify({ id, accepted: new Date().toISOString() })); else store.removeItem(FROGID_USER_KEY);
  store.removeItem(FROGID_CHECK_KEY);
  globalThis.dispatchEvent?.(new Event('hf-logs-changed')); // backed up with the account
}
/** This phone's last check: { user, at, confirmed, waiting } or null. */
export function lastFrogidCheck(store = globalThis.localStorage) {
  const c = read(store, FROGID_CHECK_KEY);
  return c && c.user === getFrogidUser(store) ? c : null;
}

const confirmedIds = (c) => (c.validated_type === 'frogs' && c.validated_status !== 'pending' ? c.validated_frog_ids || [] : []);
const same = (a, b) => String([...a].sort()) === String([...b].sort());

/**
 * The recordings whose answer differs from the saved one, as mergeFrogid() takes them.
 * @param {object[]} list  the profile's recordings
 * @param {object} saved  readFrogid()
 * @param {Object<string, string>} names  FrogID's frog number to scientific name
 */
export function newAnswers(list, saved, names, now = new Date().toISOString()) {
  const out = [];
  for (const c of list) {
    const old = saved[c.id];
    const found = confirmedIds(c).map((id) => names[id]).filter(Boolean);
    const t = Date.parse(c.captured_at);
    if (Number.isNaN(t) || (old ? same(old.names, found) : !found.length)) continue;
    const num = (v) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    // A file loaded before says how accurate the place was. The profile does not.
    const { at, lat, lng, acc } = old || { at: new Date(t).toISOString(), lat: num(c.lat), lng: num(c.lng), acc: null };
    out.push({ id: String(c.id), at, lat, lng, acc, changed: now, names: found, ...(c.geoprivacy && c.geoprivacy !== 'open' ? { hidden: true } : {}) });
  }
  return out;
}

/** Can this phone ask FrogID? Not in a browser. */
export const canCheckFrogid = () => phoneGet() !== null;
/** One person's public recordings, and the names of the frogs in them. */
function askFrogid(get) {
  return async (user) => {
    const captures = await get(CAPTURES_URL + user);
    const used = new Set(Array.isArray(captures) ? captures.flatMap(confirmedIds) : []);
    const list = used.size ? await get(FROGS_URL) : [];
    return { captures, frogs: Object.fromEntries(list.filter((f) => used.has(f.id)).map((f) => [f.id, f.latin_name])) };
  };
}

let running = null;
/**
 * Look at the linked profile, at most every 6 hours unless forced.
 * @param {{ get?: ((user: string) => Promise<{ captures: object[], frogs: object }>)|null, store?: Storage, force?: boolean }} o
 * @returns {Promise<null | { error: 'offline'|'private'|'busy'|'full' } | { changed: boolean }>}  null when there was nothing to do
 */
export function syncFrogid(o = {}) {
  running ||= check(o).finally(() => { running = null; });
  return running;
}
async function check({ get = canCheckFrogid() ? askFrogid(phoneGet()) : null, store = globalThis.localStorage, force = false }) {
  const user = getFrogidUser(store);
  const last = lastFrogidCheck(store);
  if (!user || !get || (!force && last && Date.now() - last.at < MAX_AGE_MS)) return null;
  let list;
  let names;
  try {
    ({ captures: list, frogs: names } = await get(user));
    if (!Array.isArray(list) || list.some((c) => !c?.id || String(c.user_id) !== user)) return { error: 'private' };
    if (list.flatMap(confirmedIds).some((id) => !(id in names))) return { error: 'offline' };
  } catch (err) {
    console.info('[habitat-finder] FrogID check', err?.message);
    return { error: err?.status === 429 ? 'busy' : err?.status >= 400 && err.status < 500 ? 'private' : 'offline' };
  }
  if (getFrogidUser(store) !== user) return null; // unlinked, or someone else logged in, meanwhile
  const captures = newAnswers(list, readFrogid(store), names);
  try {
    if (captures.length) {
      writeFrogid(mergeFrogid(readFrogid(store), { user, captures }), store);
      globalThis.dispatchEvent?.(new Event('hf-logs-changed'));
    }
    store.setItem(FROGID_CHECK_KEY, JSON.stringify({ user, at: Date.now(), confirmed: list.filter((c) => confirmedIds(c).length).length, waiting: list.filter((c) => c.validated_status === 'pending').length }));
  } catch { return { error: 'full' }; }
  return { changed: captures.length > 0 };
}

export const FROGID_ERRORS = {
  offline: 'Could not reach FrogID. Your frogs are as they were.',
  private: 'FrogID did not show any recordings for that link. Check the link, and that your profile is set to public under Edit profile on frogid.net.au.',
  busy: 'FrogID has been asked a few times just now. Try again in a minute.',
  full: 'This phone is out of room, so the FrogID frogs were not saved.'
};
/** "14 confirmed, 10 still waiting", or on the website what has come from the app. */
export function frogidLine(store = globalThis.localStorage) {
  const c = lastFrogidCheck(store);
  if (c) return `FrogID: ${c.confirmed} confirmed, ${c.waiting} still waiting for an answer.`;
  if (canCheckFrogid()) return 'FrogID: not checked yet.';
  return `FrogID: ${Object.keys(readFrogid(store)).length} confirmed. The Herp Finder app on your phone checks for new ones, and they show here too.`;
}
