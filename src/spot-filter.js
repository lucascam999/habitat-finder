// Picks the best few spots for the map: Lucas never wants hundreds of pins,
// only the top 10 or 20 for his situation. Pure functions, tested in Node.
import { kmBetween } from './data.js';
import { DAY_GROUP } from './scoring/day.js';
import { kindOf } from './animals.js';

/** Used only until someone sets a home or picks a place. */
export const START = { lat: -33.8688, lng: 151.2093, name: 'Sydney' };
/** Search distance in whole km, any value in this range (Lucas, 26 Dec 2026). */
export const RADIUS_MIN = 1;
export const RADIUS_MAX = 100;
export const snapRadius = (km) => Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, Math.round(km)));

export const DEFAULT_FILTER = Object.freeze({
  mode: 'all', // all | walk | cruise
  time: 'night', // day | night on Map and Today; Plan and an opened spot also take all, the better of the two
  late: false, // with night: only spots where no gate can shut the car in or out
  effort: 'any', // any (labelled All) | easy | hard
  top: 10, // 10 | 20
  group: 'all', // all | frogs | lizards | snakes (animals.js)
  speciesId: null, // rank by one target species
  savedOnly: false, // every saved (starred) spot, however far or low it ranks
  newOnly: false, // hide spots he has already walked
  unseen: false, // score only species not yet seen (life list)
  targetsOnly: false, // score only starred target species
  radiusKm: 30,
  origin: START
});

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

// Spot ids he has starred (saved.js).
let saved = new Set();
export function useSaved(ids = []) {
  saved = new Set(ids);
}

/** Give the filter the species list, so Lizards or Snakes works by day too. */
export function useSpecies(species = []) {
  taxa = new Map(species.map((s) => [s.id, s.taxon]));
}

/** Does this target fit the time toggle and the Animals toggle? */
export function targetFits(t, time, group = 'all') {
  const timeOk = time === 'all' || (time === 'day') === (t.group === DAY_GROUP);
  return timeOk && (group === 'all' || taxa.get(t.speciesId) === kindOf(group)?.taxon);
}
// Judgement call until the scoring engine (roadmap step 2) supplies Today scores:
// rank on habitat potential only, counting each target by its likelihood.
const LIKELIHOOD_WEIGHT = { likely: 3, possible: 2, occasional: 1 };

export function matchesMode(spot, mode) {
  if (mode === 'all') return true;
  const cruise = spot.methods.includes('road-cruise');
  return mode === 'cruise' ? cruise : spot.methods.some((m) => m !== 'road-cruise');
}

export function matchesTime(spot, time, group = 'all') {
  return spot.zones.some((z) => z.targets.some((t) => targetFits(t, time, group)));
}

/** Can the car stay all night? Only when a check says no gate locks: unknown is not enough (Lucas, 26 Dec 2026). */
export const staysOpen = (spot) => spot.parking.nightGate?.status === 'none' && !spot.parking.insideGate && !spot.openHoursOnly;

/** When, as one word: Late night is the night with staysOpen on top. */
export const whenOf = (f) => (f.late && f.time === 'night' ? 'late' : f.time);
export const whenPatch = (value) => (value === 'late' ? { time: 'night', late: true } : { time: value, late: false });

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

/** Spots that pass the toggles and lie inside the radius (saved spots: at any distance), unranked. */
export function candidates(spots, filter = DEFAULT_FILTER) {
  const f = { ...DEFAULT_FILTER, ...filter };
  // A gated road locked around dark is a day cruise only.
  return spots.filter((s) => matchesMode(s, f.mode) && !(s.openHoursOnly && f.time === 'night') && (whenOf(f) !== 'late' || staysOpen(s)) && (f.speciesId || matchesTime(s, f.time, f.group)) &&
    matchesEffort(s, f.effort) && hasTarget(s, f.speciesId) && !(f.newOnly && walked.has(s.id)) &&
    (f.savedOnly ? saved.has(s.id) : kmBetween(f.origin, s.location) <= f.radiusKm));
}

/**
 * Filter and rank. `scoreOf(spot, filter)` replaces the habitat ranking with
 * the scoring engine's value. A spot worth 0 tonight still shows, below the
 * others, when `backupOf(spot)` gives it a value to be ordered on (Lucas,
 * 24 Dec: always show the best spots, even on a terrible night). With Saved on,
 * every saved spot shows, not just the top few (Lucas, 27 Dec 2026).
 * Returns [{ spot, rank, km, score }], best first.
 */
export function pickSpots(spots, filter = DEFAULT_FILTER, scoreOf = (s, f) => habitatScore(s, f.time, f.speciesId, f.group), backupOf = () => 0) {
  const f = { ...DEFAULT_FILTER, ...filter };
  return candidates(spots, f)
    .map((s) => ({ spot: s, km: kmBetween(f.origin, s.location), score: scoreOf(s, f), backup: backupOf(s, f) }))
    .filter((x) => f.savedOnly || x.score > 0 || x.backup > 0)
    .sort((a, b) => b.score - a.score || b.backup - a.backup || a.km - b.km)
    .slice(0, f.savedOnly ? Infinity : f.top)
    .map((x, i) => ({ ...x, rank: i + 1, km: Math.round(x.km * 10) / 10 }));
}
