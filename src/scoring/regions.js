// Fixed regions (data/regional-profiles.json): each has a centre and radius,
// so a spot's region never changes as new spots fill the gaps between areas
// (25 Dec: chaining spots 25 km apart merged Sydney and the Blue Mountains).

import { kmBetween } from '../data.js';

/**
 * The region a place belongs to: the closest centre relative to its radius,
 * among regions whose circle holds it. Outside every circle: the reference
 * region (Sydney), where the base profiles were fitted.
 */
export function regionFor(place, regions) {
  const ref = regions.find((r) => r.reference) ?? null;
  if (!place) return ref;
  let best = null;
  let bestRatio = Infinity;
  for (const r of regions) {
    const ratio = kmBetween(place, r.centre) / r.radiusKm;
    if (ratio <= 1 && ratio < bestRatio) { best = r; bestRatio = ratio; }
  }
  return best ?? ref;
}
