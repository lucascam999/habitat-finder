// Lucas's own iNaturalist sightings, matched to his walks by time and place
// (24 Dec 2026). Notable animals show under "Other animals seen" by
// themselves, frogs and reptiles are offered as finds, and the rest wait
// behind a drop-down. Matches are worked out fresh each time, so a sighting
// uploaded days later still lands on its walk; only his own add and remove
// choices are saved. Nothing here changes the walk or leaves the phone.
import { getInatUser } from './inat-life.js';
import { addDays, nightDate } from './sydney-time.js';
import { covered, metresToPath, minutesInto } from './walk-core.js';
import { metresBetween } from './log-core.js';

const KEY = 'hf.inatWalks.v1';
const PICKS_KEY = 'hf.inatWalkPicks.v1';
const MAX_AGE_MS = 6 * 3600000;
const PLANTS_ETC = '47126,47170,48222'; // plants, fungi, kelps
const HERPS = [26036, 20978]; // reptiles, amphibians
const VERTEBRATES = 355675;
const EARLY = 20; // minutes either side of the walk
const LATE = 40;
const NEAR_ROUTE_M = 400;
const NEAR_SPOT_M = 3000;
/** A native mammal, bird or fish with fewer research-grade records than this within 30 km counts as notable. Judgement. */
export const RARE_BELOW = 50;

const read = (store, key) => { try { return JSON.parse(store?.getItem(key) || 'null'); } catch { return null; } };
const write = (store, key, v) => { try { store?.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };

/** The parts of an iNaturalist observation this needs. */
export function slimObs(o) {
  const t = o.taxon;
  if (!t || o.captive) return null;
  const [lat, lng] = (o.location || '').split(',').map(Number);
  return {
    id: o.id, on: o.observed_on, at: o.time_observed_at || null, lat: Number.isFinite(lat) && o.location ? lat : null, lng: Number.isFinite(lng) ? lng : null,
    acc: o.positional_accuracy ?? null, hidden: Boolean(o.obscured), photo: o.photos?.[0]?.url || null, grade: o.quality_grade,
    taxon: { id: t.id, rank: t.rank, name: t.name, common: t.preferred_common_name || t.name, up: t.ancestor_ids || [], threatened: Boolean(t.threatened) || o.taxon_geoprivacy === 'obscured', introduced: Boolean(t.introduced) }
  };
}

export function cachedWalkObs(store = globalThis.localStorage) {
  const c = read(store, KEY);
  const user = getInatUser(store);
  return c && user && c.user?.toLowerCase() === user.toLowerCase() && Array.isArray(c.obs) ? c : null;
}

/**
 * Fetch this phone's user's animal sightings since the first walk, and how
 * often each kind is recorded nearby. Resolves to the cache, or what was
 * there before when offline.
 */
export async function refreshWalkObs(walks, { fetcher = fetch, store = globalThis.localStorage, home, force = false } = {}) {
  const user = getInatUser(store);
  const cached = cachedWalkObs(store);
  if (!user || !walks.length) return cached;
  const dates = walks.map((w) => w.date).sort();
  if (!force && cached && Date.now() - cached.fetchedAt < MAX_AGE_MS && cached.from <= dates[0] && cached.to >= dates.at(-1)) return cached;
  try {
    const obs = [];
    for (let page = 1; page <= 5; page++) {
      const q = new URLSearchParams({ user_login: user, d1: dates[0], d2: addDays(dates.at(-1), 1), without_taxon_id: PLANTS_ETC, per_page: '200', page: String(page), order_by: 'observed_on', order: 'asc' });
      const res = await fetcher(`https://api.inaturalist.org/v1/observations?${q}`);
      if (!res.ok) return cached;
      const got = (await res.json())?.results || [];
      obs.push(...got.map(slimObs).filter(Boolean));
      if (got.length < 200) break;
    }
    // Only native vertebrates need a count: the rest go by the notable list.
    const ids = [...new Set(obs.filter((o) => o.taxon.rank === 'species' && o.taxon.up.includes(VERTEBRATES) && !HERPS.some((h) => o.taxon.up.includes(h))).map((o) => o.taxon.id))];
    const counts = {};
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      const q = new URLSearchParams({ taxon_id: part.join(','), lat: String(home.lat), lng: String(home.lng), radius: '30', quality_grade: 'research', per_page: '200' });
      const res = await fetcher(`https://api.inaturalist.org/v1/observations/species_counts?${q}`);
      if (!res.ok) continue;
      for (const id of part) counts[id] = 0;
      for (const r of (await res.json())?.results || []) if (r.taxon?.id in counts) counts[r.taxon.id] = r.count;
    }
    if (getInatUser(store) !== user) return null; // username changed while loading
    const out = { user, fetchedAt: Date.now(), from: dates[0], to: dates.at(-1), obs, counts };
    write(store, KEY, out);
    return out;
  } catch {
    return cached;
  }
}

/**
 * Does a sighting belong to a walk? 'yes', 'maybe' (time or place unclear) or
 * null. A hidden (threatened) sighting has a scrambled public position, so
 * only its time can match.
 */
export function onWalk(o, log, loc) {
  if (!o.at) return null; // a date alone cannot say night or day
  let sure = true;
  const m = minutesInto(log.date, o.at);
  if (log.startedAt && log.endedAt) {
    if (m < minutesInto(log.date, log.startedAt) - EARLY || m > minutesInto(log.date, log.endedAt) + LATE) return null;
  } else {
    if (nightDate(o.at) !== log.date || m < 17 * 60) return null;
    sure = false;
  }
  if (o.hidden) return 'maybe';
  if (o.lat === null) return null;
  const p = [o.lat, o.lng];
  const slack = Math.min(o.acc ?? 100, 500);
  const runs = covered(log);
  if (runs.length) return Math.min(...runs.map((r) => metresToPath(p, r.path))) <= NEAR_ROUTE_M + slack ? (sure ? 'yes' : 'maybe') : null;
  if (!loc) return null;
  return metresBetween(p, [loc.lat, loc.lng]) <= NEAR_SPOT_M + slack ? (sure ? 'yes' : 'maybe') : null;
}

/** Why a sighting is notable, or null. */
export function notable(o, list, counts = {}) {
  const t = o.taxon;
  if (t.introduced) return null;
  if (t.threatened) return 'Threatened species';
  const group = list.find((n) => t.id === n.taxonId || t.up.includes(n.taxonId));
  if (group) return group.why;
  const n = counts[t.id];
  return typeof n === 'number' && n < RARE_BELOW ? (n ? `Only ${n} records within 30 km` : 'No other records within 30 km') : null;
}

/** 'add' or 'remove' for a sighting, kept for good. */
export const readPicks = (store = globalThis.localStorage) => read(store, PICKS_KEY) || {};
export function setPick(id, pick, store = globalThis.localStorage) { return write(store, PICKS_KEY, { ...readPicks(store), [id]: pick }); }

/**
 * A walk's own iNaturalist sightings, one line per kind of animal:
 * { others: shown, herps: frogs and reptiles not logged yet, more: the rest }.
 */
export function walkSightings(log, cache, { loc, list = [], picks = {}, speciesByTaxon = new Map() } = {}) {
  const out = { others: [], herps: [], more: [] };
  const seen = new Set();
  const logged = new Set((log.found || []).map((f) => f.speciesId));
  for (const o of cache?.obs || []) {
    const match = onWalk(o, log, loc);
    if (!match) continue;
    const t = o.taxon;
    const ours = speciesByTaxon.get(t.id) ?? t.up.map((a) => speciesByTaxon.get(a)).filter(Boolean).at(-1) ?? null;
    const key = ours || t.id;
    if (seen.has(key)) continue;
    const row = { id: o.id, name: t.common, at: o.at, sure: match === 'yes', hidden: o.hidden, photo: o.photo, url: `https://www.inaturalist.org/observations/${o.id}` };
    if (HERPS.some((h) => t.up.includes(h))) {
      if (!ours || logged.has(ours) || picks[o.id] === 'remove') continue;
      seen.add(key);
      out.herps.push({ ...row, speciesId: ours, pt: !o.hidden && o.lat !== null && (o.acc ?? 0) <= 50 ? [o.lat, o.lng] : null });
      continue;
    }
    seen.add(key);
    const why = notable(o, list, cache.counts);
    if (picks[o.id] === 'add' || (why && picks[o.id] !== 'remove')) out.others.push({ ...row, why });
    else out.more.push(row);
  }
  return out;
}
