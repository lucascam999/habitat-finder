// Which species live near a start point, so mountain species don't fill a
// Sydney list and the reverse. Squares come from data/species-ranges.json;
// a species listed at a spot in range always counts.

import { kmBetween } from './data.js';

const SQUARE = 0.2; // degrees, as in scripts/species-ranges.py
const REACH_KM = 15; // a square's centre can be this far from a point inside it

/**
 * @param {{id: string, squares: [number, number][]}[]} ranges
 * @param {{lat: number, lng: number}} origin
 * @param {number} radiusKm
 * @returns {Set<string>|null} species ids, or null where the ranges don't cover the start point
 */
export function speciesNear(ranges, origin, radiusKm) {
  const squares = (ranges || []).flatMap((r) => r.squares);
  if (!origin || !squares.length) return null;
  const covered = squares.some(([lat, lng]) => origin.lat >= lat && origin.lat < lat + SQUARE && origin.lng >= lng && origin.lng < lng + SQUARE);
  if (!covered) return null;
  const within = Math.max(radiusKm || 0, REACH_KM);
  const near = ([lat, lng]) => kmBetween(origin, { lat: lat + SQUARE / 2, lng: lng + SQUARE / 2 }) <= within;
  return new Set(ranges.filter((r) => r.squares.some(near)).map((r) => r.id));
}
