// Picks the best few spots for the map: Lucas never wants hundreds of pins,
// only the top 10 or 20 for his situation. Pure functions, tested in Node.
import { kmBetween } from './data.js';

export const HOME = { lat: -33.7177, lng: 151.1153, name: 'Home, Wahroonga' };
export const RADIUS_STEPS = [30, 50, 100];

export const DEFAULT_FILTER = Object.freeze({
  mode: 'walk', // walk | cruise
  time: 'night', // night | dusk
  effort: 'any', // easy | any | hard
  top: 10, // 10 | 20
  speciesId: null, // rank by one target species
  radiusKm: 30,
  origin: HOME
});

const NIGHT_GROUPS = new Set(['frogs', 'snakes', 'geckos']);
// Judgement call until the scoring engine (roadmap step 2) supplies Today scores:
// rank on habitat potential only, counting each target by its likelihood.
const LIKELIHOOD_WEIGHT = { likely: 3, possible: 2, occasional: 1 };

export function matchesMode(spot, mode) {
  const cruise = spot.methods.includes('road-cruise');
  return mode === 'cruise' ? cruise : spot.methods.some((m) => m !== 'road-cruise');
}

export function matchesTime(spot, time) {
  return spot.zones.some((z) => z.targets.some((t) => (time === 'dusk' ? t.group === 'dusk' : NIGHT_GROUPS.has(t.group))));
}

export function matchesEffort(spot, effort) {
  return effort === 'any' || spot.difficulty.level === effort;
}

export function hasTarget(spot, speciesId) {
  return !speciesId || spot.zones.some((z) => z.targets.some((t) => t.speciesId === speciesId));
}

/** Habitat potential for the chosen time: sum of target likelihoods, best species once. */
export function habitatScore(spot, time, speciesId = null) {
  const best = new Map();
  for (const z of spot.zones) {
    for (const t of z.targets) {
      const ok = speciesId ? t.speciesId === speciesId : time === 'dusk' ? t.group === 'dusk' : NIGHT_GROUPS.has(t.group);
      if (!ok) continue;
      best.set(t.speciesId, Math.max(best.get(t.speciesId) || 0, LIKELIHOOD_WEIGHT[t.likelihood] || 0));
    }
  }
  let sum = 0;
  for (const v of best.values()) sum += v;
  return sum;
}

/** Spots that pass the toggles and lie inside the radius, unranked. */
export function candidates(spots, filter = DEFAULT_FILTER) {
  const f = { ...DEFAULT_FILTER, ...filter };
  return spots.filter((s) => matchesMode(s, f.mode) && (f.speciesId || matchesTime(s, f.time)) &&
    matchesEffort(s, f.effort) && hasTarget(s, f.speciesId) && kmBetween(f.origin, s.location) <= f.radiusKm);
}

/**
 * Filter and rank. `scoreOf(spot, filter)` replaces the habitat ranking with
 * the scoring engine's value; a value of 0 drops the spot (no chance tonight).
 * Returns [{ spot, rank, km, score }], best first.
 */
export function pickSpots(spots, filter = DEFAULT_FILTER, scoreOf = (s, f) => habitatScore(s, f.time, f.speciesId)) {
  const f = { ...DEFAULT_FILTER, ...filter };
  return candidates(spots, f)
    .map((s) => ({ spot: s, km: kmBetween(f.origin, s.location), score: scoreOf(s, f) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.km - b.km)
    .slice(0, f.top)
    .map((x, i) => ({ ...x, rank: i + 1, km: Math.round(x.km * 10) / 10 }));
}
