// Which species live near a start point, so mountain species don't fill a
// Sydney list and the reverse. Squares come from data/species-ranges.json;
// a species listed at a spot in range always counts.

import { kmBetween } from './data.js';

const SQUARE = 0.2; // degrees, as in scripts/species-ranges.py
const REACH_KM = 15; // a square's centre can be this far from a point inside it

/**
 * How far off each species is.
 * @param {{id: string, squares: [number, number][]}[]} ranges
 * @param {{lat: number, lng: number}} origin
 * @param {number} limitKm  nothing further than this is looked at
 * @returns {Map<string, number>|null} species id to km, or null where the ranges don't cover the start point
 */
function nearestSquares(ranges, origin, limitKm) {
  if (!origin) return null;
  const covers = ([lat, lng]) => origin.lat >= lat && origin.lat < lat + SQUARE && origin.lng >= lng && origin.lng < lng + SQUARE;
  let covered = false;
  const out = new Map();
  for (const r of ranges || []) {
    let best = Infinity;
    for (const square of r.squares) {
      const [lat, lng] = square;
      if (Math.abs(lat + SQUARE / 2 - origin.lat) * 111 > limitKm) continue; // most of the country, told apart cheaply
      if (!covered && covers(square)) covered = true;
      best = Math.min(best, kmBetween(origin, { lat: lat + SQUARE / 2, lng: lng + SQUARE / 2 }));
    }
    if (best <= limitKm) out.set(r.id, best);
  }
  return covered ? out : null;
}
const reachOf = (radiusKm) => Math.max(radiusKm || 0, REACH_KM);

/**
 * @param {{id: string, squares: [number, number][]}[]} ranges
 * @param {{lat: number, lng: number}} origin
 * @param {number} radiusKm
 * @returns {Set<string>|null} species ids, or null where the ranges don't cover the start point
 */
export function speciesNear(ranges, origin, radiusKm) {
  const near = nearestSquares(ranges, origin, reachOf(radiusKm));
  return near && new Set(near.keys());
}

/**
 * The species that could turn up within any distance of a start point: Intel's
 * "My range" list, and the number beside the place name (Lucas, 30 Dec 2026).
 * Worked out once for a start point, so the number keeps up with a finger on
 * the distance slider.
 * @param {{species: object[], spots: object[], 'species-ranges': object[]}} data
 * @param {{lat: number, lng: number}} origin
 * @param {number} limitKm  the furthest distance that will be asked for
 * @returns {((radiusKm: number) => Set<string>)|null} null where the ranges don't reach
 */
export function speciesWithin(data, origin, limitKm) {
  const squares = nearestSquares(data['species-ranges'], origin, reachOf(limitKm));
  if (!squares) return null;
  const spots = nearestSpots(data.spots, origin);
  // Escaped or released pets have no wild population here, so Intel leaves them out too.
  const wild = data.species.filter((s) => !s.escapee).map((s) => s.id);
  return (radiusKm) => new Set(wild.filter((id) => squares.get(id) <= reachOf(radiusKm) || spots.get(id) <= radiusKm));
}

/** How far the nearest spot is that lists each species. */
function nearestSpots(spots, origin) {
  const out = new Map();
  for (const s of spots) {
    const km = kmBetween(origin, s.location);
    for (const z of s.zones) for (const t of z.targets) if (!(out.get(t.speciesId) <= km)) out.set(t.speciesId, km);
  }
  return out;
}

/**
 * How many species could turn up in an Explore region: the same count as a
 * start point's, with everything recorded there. Never fewer than are on record.
 */
export function speciesInRegion(data, region) {
  const wild = new Set(data.species.filter((s) => !s.escapee).map((s) => s.id));
  const ids = new Set(speciesWithin(data, region.centre, region.radiusKm)?.(region.radiusKm) ?? [...nearestSpots(data.spots, region.centre)].filter(([id, km]) => km <= region.radiusKm && wild.has(id)).map(([id]) => id));
  for (const id of region.speciesFound) if (wild.has(id)) ids.add(id);
  return Math.max(ids.size, region.counts.total);
}
