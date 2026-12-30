// Life list entries from the phone owner's public iNaturalist observations
// (reptiles and amphibians only). The life list keeps only taxon and date. The
// time and public position go in a second list (inat-finds.js works out the
// weather and spot from it), which stays on this phone and is never shown as
// a place.
//
// Each phone keeps its own iNaturalist username (Intel > Personalise), so a
// friend who opens the app gets their own life list, not Lucas's.

export const OWNER_INAT_USER = 'lucascameron'; // Lucas's iNaturalist username (given 19 Dec 2026)
const KEY = 'hf.inatLife.v1';
const FINDS_KEY = 'hf.inatFinds.v1';
const USER_KEY = 'hf.inatUser.v1';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const LOGIN_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Tidy what someone typed: trims spaces, a leading @ and a pasted profile link. */
export function cleanInatLogin(text) {
  let s = String(text || '').trim();
  const m = s.match(/inaturalist\.org\/(?:people|observations)\/([^/?#\s]+)/i);
  if (m) s = m[1];
  s = s.replace(/^@/, '');
  return LOGIN_RE.test(s) ? s : null;
}

/**
 * The iNaturalist username saved on this phone, or '' when none is set.
 * A phone that already held Lucas's cached iNat list from before this
 * setting existed keeps his username, so his own phone carries on as it was.
 */
export function getInatUser(store = globalThis.localStorage) {
  try {
    const saved = store?.getItem(USER_KEY);
    if (saved !== null && saved !== undefined) return saved;
    const legacy = JSON.parse(store?.getItem(KEY) || 'null');
    if (legacy && Array.isArray(legacy.observations) && !legacy.user) {
      store.setItem(USER_KEY, OWNER_INAT_USER);
      return OWNER_INAT_USER;
    }
  } catch { /* no storage */ }
  return '';
}

/** Save (or clear with '') this phone's iNaturalist username and drop the old list. */
export function setInatUser(login, store = globalThis.localStorage) {
  try {
    store?.setItem(USER_KEY, login || '');
    store?.removeItem(KEY);
    store?.removeItem(FINDS_KEY);
    store?.removeItem('hf.findWeather.v1');
    globalThis.dispatchEvent?.(new Event('hf-logs-changed'));
  } catch { /* no storage */ }
}

/** True when the phone belongs to Lucas, whose repo walk logs count toward the life list. */
export const isOwner = (login) => String(login || '').toLowerCase() === OWNER_INAT_USER;

/**
 * Check a username with iNaturalist. Resolves to { ok: true, login, name }
 * with the canonical login, { ok: false, reason: 'missing' } when no such
 * user exists, or { ok: false, reason: 'offline' } when it cannot check.
 */
export async function lookupInatUser(login, { fetcher = fetch } = {}) {
  try {
    const res = await fetcher(`https://api.inaturalist.org/v1/users/${encodeURIComponent(login)}`);
    if (res.status === 404) return { ok: false, reason: 'missing' };
    if (!res.ok) return { ok: false, reason: 'offline' };
    const u = (await res.json())?.results?.[0];
    if (!u?.login) return { ok: false, reason: 'missing' };
    return { ok: true, login: u.login, name: u.name || '' };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

/**
 * Turn iNaturalist observations into life list rows, earliest first per taxon.
 * A subspecies counts towards its species when the species is in our list.
 * @param {object[]} observations  iNat API results
 * @param {Map<number, string>} speciesByTaxon  iNat taxon id -> our species id
 * @returns {{id: string|null, taxonId: number, name: string, commonName: string, first: string, count: number}[]}
 */
export function inatLifeRows(observations, speciesByTaxon) {
  const rows = new Map();
  for (const o of observations || []) {
    const t = o?.taxon;
    if (!t || !o.observed_on || !['species', 'subspecies', 'variety', 'hybrid'].includes(t.rank)) continue;
    if (o.sound && !o.agreed) continue; // a call counts once someone on iNaturalist agrees
    let ourId = speciesByTaxon.get(t.id) || null;
    let taxonId = t.id;
    if (!ourId) {
      for (const a of t.ancestor_ids || []) if (speciesByTaxon.has(a)) { ourId = speciesByTaxon.get(a); taxonId = a; }
    }
    if (!ourId && t.rank !== 'species' && t.min_species_taxon_id) taxonId = t.min_species_taxon_id;
    const key = ourId || `inat-${taxonId}`;
    const cur = rows.get(key);
    if (!cur) rows.set(key, { id: ourId, taxonId, name: t.name, commonName: t.preferred_common_name || t.name, first: o.observed_on, count: 1, ...(o.sound ? { heard: true } : {}) });
    else { cur.count += 1; if (!o.sound) delete cur.heard; if (o.observed_on < cur.first) cur.first = o.observed_on; }
  }
  return [...rows.values()];
}

/** Cached rows from the last fetch for this phone's username (may be stale or empty). */
export function cachedInatLife(store = globalThis.localStorage) {
  try {
    const user = getInatUser(store);
    if (!user) return null;
    const c = JSON.parse(store?.getItem(KEY) || 'null');
    const owner = c?.user || OWNER_INAT_USER; // caches from before usernames were saved were Lucas's
    if (owner.toLowerCase() !== user.toLowerCase()) return null;
    return c && Array.isArray(c.observations) ? c : null;
  } catch { return null; }
}

/** The parts of an observation needed to work out its weather and spot. Captive animals are left out. */
function slimFind(o) {
  const t = o.taxon;
  if (!t || o.captive) return null;
  const [lat, lng] = o.location ? o.location.split(',').map(Number) : [];
  const ok = Number.isFinite(lat) && Number.isFinite(lng);
  // Their own photo, for Your year in herping (src/year.js). `closed`: all rights kept, so it is on iNaturalist's other server.
  const [, host, photoId, ext] = /^https:\/\/(inaturalist-open-data\.s3\.amazonaws\.com|static\.inaturalist\.org)\/photos\/(\d+)\/\w+\.(\w+)/.exec(o.photos?.[0]?.url || '') || [];
  return { id: o.id, ...(photoId ? { photo: { photoId: Number(photoId), ext, ...(host.startsWith('static') ? { closed: true } : {}) } } : {}), on: o.observed_on, at: o.time_observed_at || null, lat: ok ? lat : null, lng: ok ? lng : null, acc: (o.obscured ? null : o.positional_accuracy) ?? null, hidden: Boolean(o.obscured), ...(o.sounds?.length && !o.photos?.length ? { sound: true, grade: o.quality_grade } : {}), taxon: { id: t.id, up: t.ancestor_ids || [] } };
}

/** Address of the person's own photo as slimFind() keeps it. */
export const ownPhotoUrl = (p, size = 'square') => `https://${p.closed ? 'static.inaturalist.org' : 'inaturalist-open-data.s3.amazonaws.com'}/photos/${p.photoId}/${size}.${p.ext}`;

/** This phone's user's sightings with times and positions, or an empty list. */
export function cachedFindObs(store = globalThis.localStorage) {
  try {
    const c = JSON.parse(store?.getItem(FINDS_KEY) || 'null');
    return c && c.user?.toLowerCase() === getInatUser(store).toLowerCase() && Array.isArray(c.obs) ? c.obs : [];
  } catch { return []; }
}
const hasFinds = (store) => { try { return Boolean(store?.getItem(FINDS_KEY)); } catch { return true; } };

/**
 * Fetch the user's herp observations (up to 1000) unless the cache is fresh.
 * Resolves to the cache object { fetchedAt, observations } or null offline.
 */
export async function refreshInatLife({ fetcher = fetch, store = globalThis.localStorage, force = false } = {}) {
  const user = getInatUser(store);
  if (!user) return null;
  const cached = cachedInatLife(store);
  if (!force && cached && hasFinds(store) && Date.now() - cached.fetchedAt < MAX_AGE_MS) return cached;
  const keep = [];
  const finds = [];
  try {
    for (let page = 1; page <= 5; page++) {
      const res = await fetcher(`https://api.inaturalist.org/v1/observations?user_login=${encodeURIComponent(user)}&iconic_taxa=Reptilia,Amphibia&per_page=200&page=${page}&order_by=observed_on&order=asc&verifiable=any${force ? '&ttl=-1' : ''}`);
      if (!res.ok) return cached;
      const body = await res.json();
      const results = body?.results || [];
      for (const o of results) {
        const t = o.taxon;
        const f = slimFind(o);
        if (f) finds.push(f);
        if (t) keep.push({ observed_on: o.observed_on, ...(o.sounds?.length && !o.photos?.length ? { sound: true, agreed: o.quality_grade === 'research' } : {}), taxon: { id: t.id, rank: t.rank, name: t.name, preferred_common_name: t.preferred_common_name, ancestor_ids: t.ancestor_ids, min_species_taxon_id: t.min_species_taxon_id } });
      }
      if (results.length < 200) break;
    }
  } catch {
    return cached;
  }
  if (getInatUser(store) !== user) return null; // username changed while loading
  const out = { fetchedAt: Date.now(), user, observations: keep };
  try { store?.setItem(KEY, JSON.stringify(out)); } catch { /* storage full: use in memory */ }
  try { store?.setItem(FINDS_KEY, JSON.stringify({ user, obs: finds })); } catch { /* full: no weather for finds */ }
  return out;
}

// Local record counts for the rarity sort: iNaturalist research-grade
// reptile and frog records within 50 km of Sydney. Cached for a day.
const COUNTS_KEY = 'hf.inatLocalCounts.v1';
export const LOCAL_COUNTS_SOURCE = 'iNaturalist research-grade records within 50 km of Sydney';

export function cachedLocalCounts(store = globalThis.localStorage) {
  try {
    const c = JSON.parse(store?.getItem(COUNTS_KEY) || 'null');
    return c && c.counts ? c : null;
  } catch { return null; }
}

/**
 * Records per species: subspecies roll up to the species in our list.
 * @returns {Promise<{fetchedAt: number, counts: Object<string, number>}|null>} counts keyed by our species id
 */
export async function refreshLocalCounts(speciesByTaxon, { fetcher = fetch, store = globalThis.localStorage } = {}) {
  const cached = cachedLocalCounts(store);
  if (cached && Date.now() - cached.fetchedAt < 24 * 60 * 60 * 1000) return cached;
  try {
    const res = await fetcher('https://api.inaturalist.org/v1/observations/species_counts?lat=-33.869&lng=151.209&radius=50&iconic_taxa=Reptilia,Amphibia&quality_grade=research&per_page=500');
    if (!res.ok) return cached;
    const body = await res.json();
    if (!Array.isArray(body?.results)) return cached;
    const counts = {};
    for (const r of body.results) {
      const t = r.taxon || {};
      const id = speciesByTaxon.get(t.id) || (t.ancestor_ids || []).map((a) => speciesByTaxon.get(a)).find(Boolean);
      if (id) counts[id] = (counts[id] || 0) + r.count;
    }
    const out = { fetchedAt: Date.now(), counts };
    try { store?.setItem(COUNTS_KEY, JSON.stringify(out)); } catch { /* full */ }
    return out;
  } catch {
    return cached;
  }
}

/**
 * Lucas's walks from data/walk-logs.json, only on his phone. A friend's
 * phone starts with an empty log and life list instead of his.
 */
export function repoWalksFor(data, store = globalThis.localStorage) {
  return isOwner(getInatUser(store)) ? (data['walk-logs'] || []) : [];
}
