// Picks the best few spots for the map: Lucas never wants hundreds of pins,
// only the top 10 or 20 for his situation. Pure functions, tested in Node.
import { kmBetween } from './data.js';

export const HOME = { lat: -33.7177, lng: 151.1153, name: 'Home, Wahroonga' };
/** Trip bases offered as start points, so they work with no signal. */
export const TRIPS = [{ lat: -33.5046, lng: 150.3776, name: 'Mount Wilson' }];
export const RADIUS_STEPS = [10, 30, 50, 100];

export const DEFAULT_FILTER = Object.freeze({
  mode: 'walk', // walk | cruise
  time: 'night', // night | dusk
  effort: 'any', // easy | any | hard
  top: 10, // 10 | 20
  group: 'all', // all | snakes | frogs
  speciesId: null, // rank by one target species
  newOnly: false, // hide spots he has already walked
  unseen: false, // score only species not yet seen (life list)
  targetsOnly: false, // score only starred target species
  radiusKm: 30,
  origin: HOME
});

const NIGHT_GROUPS = new Set(['frogs', 'snakes', 'geckos']);
const GROUP_TAXON = { snakes: 'snake', frogs: 'frog' };
// speciesId -> taxon (frog, snake, lizard, turtle), from species.json.
let taxa = new Map();

// Spot ids he has walked (his imported logs plus walks logged in the app).
let walked = new Set();
export function useWalked(ids = []) {
  walked = new Set(ids);
}
export function isWalked(spot) {
  return walked.has(spot.id);
}

/** Give the filter the species list, so Snakes or Frogs works at dusk too. */
export function useSpecies(species = []) {
  taxa = new Map(species.map((s) => [s.id, s.taxon]));
}

/** Does this target fit the time toggle and the Snakes / Frogs / All toggle? */
export function targetFits(t, time, group = 'all') {
  const timeOk = time === 'dusk' ? t.group === 'dusk' : NIGHT_GROUPS.has(t.group);
  return timeOk && (!GROUP_TAXON[group] || taxa.get(t.speciesId) === GROUP_TAXON[group]);
}
// Judgement call until the scoring engine (roadmap step 2) supplies Today scores:
// rank on habitat potential only, counting each target by its likelihood.
const LIKELIHOOD_WEIGHT = { likely: 3, possible: 2, occasional: 1 };

export function matchesMode(spot, mode) {
  const cruise = spot.methods.includes('road-cruise');
  return mode === 'cruise' ? cruise : spot.methods.some((m) => m !== 'road-cruise');
}

export function matchesTime(spot, time, group = 'all') {
  return spot.zones.some((z) => z.targets.some((t) => targetFits(t, time, group)));
}

export function matchesEffort(spot, effort) {
  return effort === 'any' || spot.difficulty.level === effort;
}

export function hasTarget(spot, speciesId) {
  return !speciesId || spot.zones.some((z) => z.targets.some((t) => t.speciesId === speciesId));
}

/** Habitat potential for the chosen time: sum of target likelihoods, best species once. */
export function habitatScore(spot, time, speciesId = null, group = 'all') {
  const best = new Map();
  for (const z of spot.zones) {
    for (const t of z.targets) {
      const ok = speciesId ? t.speciesId === speciesId : targetFits(t, time, group);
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
  // A gated road locked at dusk is never a night cruise.
  return spots.filter((s) => matchesMode(s, f.mode) && !(s.openHoursOnly && f.time === 'night') && (f.speciesId || matchesTime(s, f.time, f.group)) &&
    matchesEffort(s, f.effort) && hasTarget(s, f.speciesId) && !(f.newOnly && walked.has(s.id)) && kmBetween(f.origin, s.location) <= f.radiusKm);
}

/**
 * Filter and rank. `scoreOf(spot, filter)` replaces the habitat ranking with
 * the scoring engine's value. A spot worth 0 tonight still shows, below the
 * others, when `backupOf(spot)` gives it a value to be ordered on (Lucas,
 * 24 Dec: always show the best spots, even on a terrible night).
 * Returns [{ spot, rank, km, score }], best first.
 */
export function pickSpots(spots, filter = DEFAULT_FILTER, scoreOf = (s, f) => habitatScore(s, f.time, f.speciesId, f.group), backupOf = () => 0) {
  const f = { ...DEFAULT_FILTER, ...filter };
  return candidates(spots, f)
    .map((s) => ({ spot: s, km: kmBetween(f.origin, s.location), score: scoreOf(s, f), backup: backupOf(s, f) }))
    .filter((x) => x.score > 0 || x.backup > 0)
    .sort((a, b) => b.score - a.score || b.backup - a.backup || a.km - b.km)
    .slice(0, f.top)
    .map((x, i) => ({ ...x, rank: i + 1, km: Math.round(x.km * 10) / 10 }));
}
