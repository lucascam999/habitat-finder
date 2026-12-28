// Start points, the same for any place: the areas our own spots are in, which
// can be picked with no signal, and the last few places picked on this phone.
import { kmBetween } from './data.js';
import { START } from './spot-filter.js';

export const RECENT_KEY = 'hf.startPlaces.v1';
const KEEP = 3;
const GPS = 'My location';

const norm = (t) => t.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Every area we have spots in, placed at the middle of its spots. */
export function ownAreas(data) {
  const spotsIn = new Map();
  for (const s of data.spots) spotsIn.has(s.subareaId) ? spotsIn.get(s.subareaId).push(s.location) : spotsIn.set(s.subareaId, [s.location]);
  return (data.subareas || []).map((area) => {
    const at = spotsIn.get(area.id);
    if (!at) return null;
    const mean = (k) => Math.round((at.reduce((n, p) => n + p[k], 0) / at.length) * 1e4) / 1e4;
    return { name: area.name, lat: mean('lat'), lng: mean('lng') };
  }).filter(Boolean);
}

/** Areas with every typed word at the start of one of their words. */
export function matchAreas(areas, query, limit = 3) {
  const words = norm(query).split(' ').filter(Boolean);
  if (norm(query).length < 2) return [];
  return areas.filter((a) => { const own = norm(a.name).split(' '); return words.every((w) => own.some((x) => x.startsWith(w))); }).slice(0, limit);
}

/** Short name for a button or the top bar. */
export const shortName = (name) => name.replace(/^Home, /, '').split(/,| \(/)[0];

const good = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng) && typeof p.name === 'string';
export function recentPlaces(store = globalThis.localStorage) {
  try { return (JSON.parse(store.getItem(RECENT_KEY)) || []).filter(good).slice(0, KEEP); } catch { return []; }
}
export function rememberPlace(place, store = globalThis.localStorage) {
  if (!good(place) || place.name === GPS) return;
  const list = [{ lat: place.lat, lng: place.lng, name: place.name }, ...recentPlaces(store).filter((p) => shortName(p.name) !== shortName(place.name))];
  try { store.setItem(RECENT_KEY, JSON.stringify(list.slice(0, KEEP))); } catch { /* private mode */ }
}

/** Not a place someone picked: home, or the start point the app used before one was set. */
export const isHomeStart = (p) => !good(p) || p.name === START.name || p.name === 'Wahroonga' || p.name === 'Home' || p.name.startsWith('Home, ');

/**
 * The start point for a new day. A place you picked stays until you change it.
 * Your location does not: you may have moved.
 */
export function nextDayStart(kept, home) {
  return !isHomeStart(kept) && kept.name !== GPS && kmBetween(kept, home) > 0.1 ? kept : home;
}
