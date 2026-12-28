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
const WALK_OF_KEY = 'hf.inatWalkOf.v1';
const MAX_AGE_MS = 6 * 3600000;
const PLANTS_ETC = '47126,47170,48222'; // plants, fungi, kelps
const HERPS = [26036, 20978]; // reptiles, amphibians
const VERTEBRATES = 355675;
const EARLY = 20; // minutes either side of the walk
const LATE = 40;
const NEAR_ROUTE_M = 400;
const NEAR_SPOT_M = 3000;
const NEAR_TRAIL_M = 1000; // of the spot's mapped trails, when no route is drawn
const CLEAR_M = 150; // this much nearer to one walk than any other settles it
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
    acc: o.positional_accuracy ?? null, hidden: Boolean(o.obscured), photo: o.photos?.[0]?.url || null, grade: o.quality_grade, ...(o.sounds?.length && !o.photos?.length ? { sound: true } : {}),
    taxon: { id: t.id, rank: t.rank, name: t.name, common: t.preferred_common_name || t.name, up: t.ancestor_ids || [], threatened: Boolean(t.threatened) || o.taxon_geoprivacy === 'obscured', introduced: Boolean(t.introduced) }
  };
}

/** A sound recording nobody else on iNaturalist has agreed on yet. */
export const unagreed = (o) => Boolean(o.sound) && o.grade !== 'research';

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
    for (let page = 1; page <= 10; page++) {
      const q = new URLSearchParams({ user_login: user, d1: dates[0], d2: addDays(dates.at(-1), 1), without_taxon_id: PLANTS_ETC, per_page: '200', page: String(page), order_by: 'observed_on', order: 'desc', ...(force ? { ttl: '-1' } : {}) }); // ttl -1: iNaturalist otherwise repeats its last answer for 5 minutes
      const res = await fetcher(`https://api.inaturalist.org/v1/observations?${q}`);
      if (!res.ok) return cached;
      const got = (await res.json())?.results || [];
      obs.push(...got.map(slimObs).filter(Boolean));
      if (got.length < 200) break;
    }
    obs.sort((a, b) => Date.parse(a.at || a.on) - Date.parse(b.at || b.on)); // asked for newest first, so a very long list never loses the new ones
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

/** Metres from a sighting to where a walk went: its route, else the spot's mapped trails, else the spot. */
function metresOff(p, log, loc, trails) {
  const runs = covered(log).map((r) => r.path);
  const lines = runs.length ? runs : trails;
  if (lines.length) return { m: Math.min(...lines.map((l) => metresToPath(p, l))), near: runs.length ? NEAR_ROUTE_M : NEAR_TRAIL_M };
  return { m: loc ? metresBetween(p, [loc.lat, loc.lng]) : Infinity, near: NEAR_SPOT_M };
}

/**
 * Which walk a sighting is from (Lucas, 24 Dec 2026: sightings from one walk
 * landed on another 3 km away the same night). His own choice comes first,
 * then the position, then the times.
 * @param {object[]} walks  [{ log, loc, trails: [[lat, lng]][] }]
 * @param {string} [chosen]  A walk's id, or 'none'.
 * @returns {{ id: string, match: string } | { pending: string[] } | null}
 */
export function walkOf(o, walks, chosen = null) {
  if (chosen === 'none') return null;
  if (chosen && walks.some((w) => w.log.id === chosen)) return { id: chosen, match: 'yes' };
  const fits = walks.map((w) => ({ ...w, id: w.log.id, match: onWalk(o, w.log, w.loc) })).filter((w) => w.match);
  if (!fits.length) return null;
  if (!o.hidden) {
    const acc = Math.min(o.acc ?? 100, 500);
    for (const w of fits) Object.assign(w, metresOff([o.lat, o.lng], w.log, w.loc, w.trails || []));
    fits.sort((a, b) => a.m - b.m);
    const [a, b] = fits;
    if (a.m <= a.near + acc && (!b || b.m - a.m > Math.max(CLEAR_M, acc * 2))) return { id: a.id, match: a.match };
    // Only one walk that night, but off its trails: ask, it may be from elsewhere.
    if (!b) return { pending: [a.id] };
  } else if (fits.length === 1) return { id: fits[0].id, match: fits[0].match };
  // Position cannot say. He can only be on one walk at a time, so real times can.
  if (fits.every((w) => w.log.startedAt && w.log.endedAt)) {
    const t = Date.parse(o.at);
    const during = fits.filter((w) => t >= Date.parse(w.log.startedAt) && t <= Date.parse(w.log.endedAt));
    if (during.length === 1) return { id: during[0].id, match: during[0].match };
  }
  return { pending: fits.map((w) => w.id) };
}

/** The walk he put a sighting on by hand ('none' for neither), kept for good. */
export const readWalkOf = (store = globalThis.localStorage) => read(store, WALK_OF_KEY) || {};
export function setWalkOf(ids, walkId, store = globalThis.localStorage) { return write(store, WALK_OF_KEY, { ...readWalkOf(store), ...Object.fromEntries(ids.map((id) => [id, walkId])) }); }

/** 'add' or 'remove' for a sighting (or several), kept for good. Undefined forgets it. */
export const readPicks = (store = globalThis.localStorage) => read(store, PICKS_KEY) || {};
export function setPick(ids, pick, store = globalThis.localStorage) { return write(store, PICKS_KEY, { ...readPicks(store), ...Object.fromEntries([ids].flat().map((id) => [id, pick])) }); }

/**
 * A walk's own iNaturalist sightings, one line per kind of animal:
 * { others: animals he put on the walk, waiting: other animals he has not decided on (notable ones first),
 * herps: frogs and reptiles not logged yet, more: ones he left off,
 * toAdd: every reptile or frog sighting for addFromInat(), one row each (`wait`: a sound nobody has agreed on),
 * unnamed: reptiles and frogs with no species in our list,
 * pending: could be from another walk, each with `walks` it could be }.
 * `walks` are all of his walks, as for walkOf(). Pending ones count nowhere.
 */
export function walkSightings(log, cache, { loc, trails = [], walks = null, walkOf: chosen = {}, list = [], picks = {}, speciesByTaxon = new Map() } = {}) {
  const out = { others: [], waiting: [], herps: [], more: [], pending: [], toAdd: [], unnamed: [] };
  const night = (walks || [{ log, loc, trails }]).filter((w) => Math.abs(Date.parse(w.log.date) - Date.parse(log.date)) <= 86400000);
  const seen = new Set();
  const logged = new Map((log.found || []).map((f) => [f.speciesId, f]));
  // Ones he has put on this walk first, so they speak for their kind.
  const onIt = (o) => picks[o.id] !== 'remove' && (picks[o.id] === 'add' || chosen[o.id] === log.id);
  const obs = cache?.obs || [];
  for (const o of [...obs.filter(onIt), ...obs.filter((x) => !onIt(x))]) {
    const whose = walkOf(o, night, chosen[o.id]);
    if (!whose || (whose.id !== log.id && !whose.pending?.includes(log.id))) continue;
    const { match } = whose;
    const t = o.taxon;
    const ours = speciesByTaxon.get(t.id) ?? t.up.map((a) => speciesByTaxon.get(a)).filter(Boolean).at(-1) ?? null;
    const key = ours || t.id;
    const herp = HERPS.some((h) => t.up.includes(h));
    const pt = !o.hidden && o.lat !== null && (o.acc ?? 0) <= 50 ? [o.lat, o.lng] : null;
    if (herp && !whose.pending && picks[o.id] !== 'remove') {
      const f = logged.get(ours);
      // One he tapped himself may be this same animal, so only finds that came from iNaturalist grow.
      if (!ours) out.unnamed.push({ id: o.id, at: o.at, name: t.common, exact: ['species', 'subspecies'].includes(t.rank) });
      else if (!f || (f.inat && !f.inat.includes(o.id))) out.toAdd.push({ id: o.id, speciesId: ours, at: o.at, pt, ...(o.sound ? { sound: true, ...(unagreed(o) ? { wait: true } : {}) } : {}) });
    }
    if (!whose.pending && seen.has(key)) continue;
    const row = { id: o.id, name: t.common, at: o.at, sure: match === 'yes', hidden: o.hidden, photo: o.photo, url: `https://www.inaturalist.org/observations/${o.id}` };
    if (herp) {
      // A sound waits until someone on iNaturalist agrees, unless he put it on himself.
      if (!ours || picks[o.id] === 'remove' || (unagreed(o) && !onIt(o))) continue;
      if (whose.pending) { out.pending.push({ ...row, walks: whose.pending }); continue; }
      const f = logged.get(ours);
      if (f && !(f.inat && !f.inat.includes(o.id))) continue;
      seen.add(key);
      out.herps.push({ ...row, speciesId: ours });
      continue;
    }
    const why = notable(o, list, cache.counts);
    if (whose.pending) {
      if (picks[o.id] !== 'remove') out.pending.push({ ...row, why, walks: whose.pending });
      continue;
    }
    seen.add(key);
    out[onIt(o) ? 'others' : picks[o.id] === 'remove' ? 'more' : 'waiting'].push({ ...row, why });
  }
  out.waiting.sort((a, b) => Boolean(b.why) - Boolean(a.why));
  return out;
}

/**
 * A walk's finds with iNaturalist sightings put in: one find per species,
 * counting each sighting. `inat` on a find holds the sightings behind it, so
 * later uploads add to it, and one renamed on iNaturalist moves to its new
 * name. It stays on the walk's own record: exports and shared walks leave it out.
 * @param {object[]} found  log.found
 * @param {object[]} rows   walkSightings().toAdd
 */
export function addFromInat(found, rows) {
  let out = found.map((f) => ({ ...f }));
  for (const x of rows) {
    const at = new Date(x.at).toISOString();
    const pts = x.pt ? [[...x.pt, at, 'gps']] : [];
    let tags = null;
    const old = out.find((f) => f.speciesId !== x.speciesId && f.inat?.includes(x.id));
    if (old) {
      old.inat = old.inat.filter((id) => id !== x.id);
      if (old.count > 1) old.count -= 1;
      if (old.pts) old.pts = old.pts.filter((p) => p[2] !== at);
      if (!old.pts?.length) delete old.pts;
      if (!old.inat.length) { tags = old.tags; out = out.filter((f) => f !== old); }
    }
    const f = out.find((y) => y.speciesId === x.speciesId);
    if (!f) {
      out.push({ speciesId: x.speciesId, ...(x.sound ? { how: 'heard' } : { how: 'seen', count: 1 }), at, inat: [x.id], ...(pts.length ? { pts } : {}), ...(tags ? { tags } : {}) });
      continue;
    }
    f.inat = [...(f.inat || []), x.id];
    if (pts.length) f.pts = [...(f.pts || []), ...pts];
    delete f.guess;
    if (x.sound) continue;
    f.count = f.how === 'seen' ? (f.count || 1) + 1 : 1;
    f.how = 'seen';
  }
  return out;
}
