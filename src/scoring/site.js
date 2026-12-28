// Site score: how good a trip to this spot is tonight, out of 100 (shown as
// a whole number; `ten` keeps it out of 10 with one decimal).
//
// The group percentages answer "what is the chance of a frog, a snake and so
// on in 2 hours". The site score answers "how exciting is tonight here".
// Lucas (20 Dec): frogs turn up on nearly every summer walk, so a high chance
// of a common species should not make a high score. What should: uncommon or
// exciting species (Giant Burrowing Frog, Bandy-bandy), many species at one
// site (diversity), several geckos, and above all snakes. One abundant species
// must never carry the score on its own.
//
// Each find is judged against how findable that species is (Lucas, 26 Dec
// 2026): 4% for a Giant Burrowing Frog can be a great chance while 40% for a
// Common Eastern Froglet is ordinary. So a species adds its chance tonight
// divided by its chance at a spot where it surely lives on a perfect night
// (its own p2 over the same search hours). The same rule for every species:
// no group counts for more than another, and a snake on a night when snakes
// are really moving scores well because that is rare for a snake, not
// because of a bonus. This replaced the 20 Dec record-rarity worth and snake
// bonus.
//
//   worth    = 1 / (1 - (1 - p2) ^ (hours / 2))
//   interest = sum over species of worth x chance (each adds 0 to 1)
//
// Adding, not taking the best, is what rewards variety.
//
//   Tonight = 1 - exp(-interest tonight / SCALE)
//   Place   = 1 - exp(-interest on a perfect night / SCALE), shown, not scored
//   Trip    = search time at the spot, slowed on harder tracks and by a
//             walk-in past a locked gate (the drive from home no longer
//             counts: Lucas, 28 Dec 2026, the score says how good the spot is)
//   value   = Tonight x (75% + 25% Trip)
//   score   = value against the best real nights in the spot's region
//             (src/scoring/scale.js): 100 at or above it
//
// Tonight's real chances lead: a spot's potential never lifts a night with
// low chances (26 Dec 2026; it was 30% of the score before).
//
// Day and night are two outings, each with its own score out of 10 from its
// own animals (Lucas, 26 Dec 2026).
//
// SCALE puts the best verified spot on a perfect night at about 0.8. With a
// target species filter, the app ranks on that species' own chance instead
// (see rankSpots and Tonight). These are judgement calls, written down in
// docs/research/scoring-model.md, "Site score".
import { kmBetween } from '../data.js';
import { DEFAULT_HOURS } from './model.js';
import { PART_GROUPS, partVetoes } from './day.js';
import { tenOf } from './scale.js';

/** Parts of the score. */
export const PARTS = Object.freeze({ tonight: 1, place: 0, tripFloor: 0.75 });

/** Record share bounds for novelty: at or above COMMON is everyday, at or below RARE is top worth. */
export const NOVELTY = Object.freeze({ common: 0.05, rare: 0.001, min: 0.1 });


/** Interest that gives a part of 1 - 1/e (about 0.63). The best verified spots on a perfect night (26 Dec 2026, interest 20 to 22) come to about 0.84. */
export const SCALE = 12;
/** The same for a day outing: the best day spots (interest 17 to 19) come to about 0.8, as by night, so All leans to neither. */
export const DAY_SCALE = 11;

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

/** How everyday a species is from its share of Sydney records: 0.1 (everyday) to 1 (rare). Used to name notable finds, not in the score. */
export function novelty(profile) {
  const share = profile?.share ?? 0;
  const { common, rare, min } = NOVELTY;
  return share <= rare ? 1 : Math.min(1, Math.max(min, Math.log(common / share) / Math.log(common / rare)));
}

/** How much a find of this species is worth: one over its chance where it surely lives on a perfect night. */
export function worthOf(sp, profile, hours = DEFAULT_HOURS) {
  const p2 = Math.min(0.999, Math.max(1e-4, profile?.p2 ?? 0.05));
  return 1 / (1 - Math.pow(1 - p2, hours / 2));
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
export function siteScore(score, { spot, speciesById, profiles, km = null, gateWalkKm = null, part = 'night', ref = null, best = null }) {
  let tonightI = 0;
  let placeI = 0;
  const parts = [];
  for (const id of PART_GROUPS[part]) {
    const g = score.groups[id];
    for (const s of g?.species ?? []) {
      const w = worthOf(speciesById.get(s.speciesId), profiles.get(s.speciesId));
      tonightI += w * s.today;
      placeI += w * s.bestDay;
      parts.push({ speciesId: s.speciesId, group: g.id, worth: w, today: s.today, adds: w * s.today, ...(s.recent ? { recent: s.recent } : {}) });
    }
  }
  parts.sort((a, b) => b.adds - a.adds);
  const scale = part === 'day' ? DAY_SCALE : SCALE;
  const tonight = 1 - Math.exp(-tonightI / scale);
  const place = 1 - Math.exp(-placeI / scale);
  // By day the gate is open, so only a night out pays for a walk-in.
  const gateWalk = part === 'night' ? gateWalkKm : null;
  const { drive } = searchHours(km, spot?.difficulty?.level, gateWalk ?? 0);
  const { walk, hours, level } = searchHours(null, spot?.difficulty?.level, gateWalk ?? 0);
  const trip = hours / TRIP.maxSearchHours;
  // A safety veto (gusts, storm, heavy rain) makes it a no-go night: 0, not
  // a score carried by the spot's potential alone.
  const vetoed = partVetoes(score, part).length > 0;
  const value = vetoed ? 0 : (PARTS.tonight * tonight + PARTS.place * place) * (PARTS.tripFloor + (1 - PARTS.tripFloor) * trip);
  return {
    part,
    ten: ref ? tenOf(value, ref) : Math.floor(value * 100 + 1e-9) / 10,
    ref,
    best,
    value,
    parts: { tonight, place, trip },
    interest: { tonight: tonightI, place: placeI },
    top: parts.slice(0, 3),
    // Species someone found beside the walk lately, which lifts their chance a little (recent.js).
    fresh: parts.filter((x) => x.recent).sort((a, b) => a.recent.daysAgo - b.recent.daysAgo),
    hours: Math.round(hours * 10) / 10,
    drive: Math.round(drive * 10) / 10,
    vetoed,
    gateWalk: gateWalk ? { km: gateWalk, hours: Math.round(walk * 10) / 10, level } : null
  };
}

/**
 * The spot's best score out of 10: what it reaches on its own best few nights
 * (or days) of the year, from real past weather (Lucas, 28 Dec 2026: a spot
 * with little going for it must never show a best of 100). Before its region
 * is fitted, perfect weather and season, capped at 10.
 */
export const bestTen = (site) => {
  // Never below today's own score: the best is a 98th percentile, so a rare night can pass it.
  if (site.best !== null && site.best !== undefined && site.ref) return Math.max(site.ten ?? 0, tenOf(site.best, site.ref));
  const v = site.parts.place * (PARTS.tripFloor + (1 - PARTS.tripFloor) * site.parts.trip);
  return site.ref ? tenOf(v, site.ref) : Math.floor(v * 100 + 1e-9) / 10;
};
