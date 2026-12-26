// Site score: how good a trip to this spot is tonight, out of 10.
//
// The group percentages answer "what is the chance of a frog, a snake and so
// on in 2 hours". The site score answers "how exciting is tonight here".
// Lucas (20 Dec): frogs turn up on nearly every summer walk, so a high chance
// of a common species should not make a high score. What should: uncommon or
// exciting species (Giant Burrowing Frog, Bandy-bandy), many species at one
// site (diversity), several geckos, and above all snakes. One abundant species
// must never carry the score on its own.
//
// Each species has a worth from how rarely it turns up in Sydney records,
// with a bonus for snakes:
//
//   novelty = log(COMMON / share) / log(COMMON / RARE), clamped 0.1 to 1
//   worth   = novelty, snakes max(novelty, 0.6) x 5
//
// share is the species' share of all Sydney herp records (activity-profiles,
// refreshed weekly). Records are biased toward conspicuous species, so this is
// "how often people meet it", which is what Lucas means by common.
//
// Interest = sum over species of worth x chance (expected worth found in 2
// hours). Adding, not taking the best, is what rewards diversity; a species can
// add at most its worth, so a common species adds little however sure it is.
//
//   Tonight = 1 - exp(-interest tonight / SCALE)
//   Place   = 1 - exp(-interest on a perfect night / SCALE)
//   Trip    = search time left after the drive, slowed on harder tracks
//   score   = (70% Tonight + 30% Place) x (75% + 25% Trip)
//
// Day and night are two outings, each with its own score out of 10 from its
// own animals (Lucas, 26 Dec 2026). Until then day reptiles added half their
// worth to the night score.
//
// SCALE (1.5) puts the best verified spot on a perfect night (20 Dec 2026,
// interest about 2.4) at Place 0.8, leaving room above it for nights when the
// snakes are out too. With a target species filter, the app ranks on that
// species' own chance instead (see rankSpots and Tonight).
// All of this is a set of judgement calls, written down in
// docs/research/scoring-model.md, "Site score".
import { kmBetween } from '../data.js';
import { PART_GROUPS, partVetoes } from './day.js';

/** Parts of the score. */
export const PARTS = Object.freeze({ tonight: 0.7, place: 0.3, tripFloor: 0.75 });

/** Record share bounds for novelty: at or above COMMON is everyday, at or below RARE is top worth. */
export const NOVELTY = Object.freeze({ common: 0.05, rare: 0.001, min: 0.1 });

/** Snake bonus. */
export const BONUS = Object.freeze({ snakeFloor: 0.6, snake: 5 });

/** Interest that gives a part of 1 - 1/e (about 0.63). */
export const SCALE = 1.5;
/**
 * The same for a day outing, set so the best verified spot is worth as much on
 * a perfect day as the best one on a perfect night (26 Dec 2026: interest 1.11
 * by day, 1.38 by night). Otherwise All would lean to one of them everywhere.
 */
export const DAY_SCALE = 1.2;

/** Trip time assumptions (judgement calls). */
export const TRIP = Object.freeze({
  eveningHours: 3, // door to door
  maxSearchHours: 2, // matches the 2-hour chances shown everywhere
  minSearchHours: 0.5,
  roadFactor: 1.35, // road km per straight-line km (circuity; Boscoe et al. 2012 report about 1.4)
  kmPerHour: 40, // average evening drive speed, suburbs to bush edge
  difficulty: { easy: 1, moderate: 0.9, hard: 0.75 } // search pace on rougher tracks
});

/**
 * Night walk-in when a walk's parking is behind a gate that locks (audit,
 * 23 Dec): after dark the walk starts from the nearest parking outside the
 * gate. Judgement calls: 4 km/h on a road or track at night with a headlamp,
 * the same road circuity as driving, and a walk-in of 4 km or more in total
 * makes the night one difficulty level harder.
 */
export const GATE = Object.freeze({ walkKmh: 4, pathFactor: TRIP.roadFactor, harderFromKm: 4 });
const LEVELS = ['easy', 'moderate', 'hard'];

/**
 * One-way km walked in from outside a locked gate, or null when the parking is
 * not behind one. The built route's afterGate walk (real km along mapped tracks
 * and roads, the dotted line on the spot map) wins when there is one, so the
 * score and the spot page agree; otherwise straight line x road circuity.
 */
export function gateWalkInKm(spot, spots = [], route = null) {
  if (!spot?.parking?.insideGate) return null;
  const walked = route?.afterGate?.lengthKm;
  if (Number.isFinite(walked) && walked > 0) return Math.round(walked * 10) / 10;
  let best = null;
  for (const s of spots) {
    if (s.accessId !== spot.accessId || s.parking?.insideGate || s.openHoursOnly) continue;
    const km = kmBetween(s.parking, spot.parking);
    if (best === null || km < best) best = km;
  }
  return best === null ? null : Math.round(best * GATE.pathFactor * 10) / 10;
}

/** Hours of searching left after the round trip (and any walk-in), slowed by track difficulty. */
export function searchHours(km, level, walkInKm = 0) {
  const drive = km == null ? 0 : (2 * km * TRIP.roadFactor) / TRIP.kmPerHour;
  const walk = walkInKm ? (2 * walkInKm) / GATE.walkKmh : 0;
  const lvl = walkInKm && 2 * walkInKm >= GATE.harderFromKm ? LEVELS[Math.min(LEVELS.length - 1, LEVELS.indexOf(level) + 1)] ?? 'hard' : level;
  const left = Math.min(TRIP.maxSearchHours, Math.max(TRIP.minSearchHours, TRIP.eveningHours - drive - walk));
  return { drive, walk, level: lvl, hours: left * (TRIP.difficulty[lvl] ?? TRIP.difficulty.moderate) };
}

/** How much a find of this species is worth, 0.05 to 5. */
export function worthOf(sp, profile) {
  const share = profile?.share ?? 0;
  const { common, rare, min } = NOVELTY;
  const novelty = share <= rare ? 1 : Math.min(1, Math.max(min, Math.log(common / share) / Math.log(common / rare)));
  return sp?.taxon === 'snake' ? Math.max(novelty, BONUS.snakeFloor) * BONUS.snake : novelty;
}

/**
 * @param {object} score   From scoreSpot / scoreSpotLive.
 * @param {object} opts
 * @param {object} opts.spot
 * @param {Map<string, object>} opts.speciesById
 * @param {Map<string, object>} opts.profiles  activity-profiles by species id
 * @param {number|null} [opts.km]  Straight-line km from the start location.
 * @param {number|null} [opts.gateWalkKm]  One-way walk-in after the gate locks (gateWalkInKm); nights only.
 * @param {'night'|'day'} [opts.part]  Which outing.
 */
export function siteScore(score, { spot, speciesById, profiles, km = null, gateWalkKm = null, part = 'night' }) {
  let tonightI = 0;
  let placeI = 0;
  const parts = [];
  for (const id of PART_GROUPS[part]) {
    const g = score.groups[id];
    for (const s of g?.species ?? []) {
      const w = worthOf(speciesById.get(s.speciesId), profiles.get(s.speciesId));
      tonightI += w * s.today;
      placeI += w * s.bestDay;
      parts.push({ speciesId: s.speciesId, group: g.id, worth: w, today: s.today, adds: w * s.today });
    }
  }
  parts.sort((a, b) => b.adds - a.adds);
  const scale = part === 'day' ? DAY_SCALE : SCALE;
  const tonight = 1 - Math.exp(-tonightI / scale);
  const place = 1 - Math.exp(-placeI / scale);
  // By day the gate is open, so only a night out pays for a walk-in.
  const gateWalk = part === 'night' ? gateWalkKm : null;
  const { drive, walk, hours, level } = searchHours(km, spot?.difficulty?.level, gateWalk ?? 0);
  const trip = hours / TRIP.maxSearchHours;
  // A safety veto (gusts, storm, heavy rain) makes it a no-go night: 0, not
  // a score carried by the spot's potential alone.
  const vetoed = partVetoes(score, part).length > 0;
  const value = vetoed ? 0 : (PARTS.tonight * tonight + PARTS.place * place) * (PARTS.tripFloor + (1 - PARTS.tripFloor) * trip);
  return {
    part,
    ten: Math.floor(value * 100 + 1e-9) / 10,
    value,
    parts: { tonight, place, trip },
    interest: { tonight: tonightI, place: placeI },
    top: parts.slice(0, 3),
    hours: Math.round(hours * 10) / 10,
    drive: Math.round(drive * 10) / 10,
    vetoed,
    gateWalk: gateWalk ? { km: gateWalk, hours: Math.round(walk * 10) / 10, level } : null
  };
}
