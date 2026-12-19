// Site score: how good a trip to this spot is tonight, out of 10.
//
// The group percentages answer "what is the chance of a frog, a snake and so
// on in 2 hours". The site score answers "where should I go tonight". Lucas
// (19 Dec) wants it to reflect the whole site, weighted toward snakes, and to
// take in past records, the chances and the walk.
//
// Three parts, each 0 to 1, so the headline never exceeds the factor total:
//
//   Tonight  tonight's chance per group, scaled to a great result
//   Place    the spot's best-night chance per group, which carries its
//            habitat and its past and recent records (presence)
//   Trip     search time left after the drive, slowed on harder tracks
//
//   score = (70% Tonight + 30% Place) x (75% + 25% Trip)
//
// Trip multiplies rather than adds, so a spot with no chance scores 0 however
// close it is, and a long drive takes a share off whatever the spot offers.
//
// Inside Tonight and Place, groups are weighted toward what Lucas is after:
// snakes most, then his starred targets, geckos, frogs, dusk lizards.
// Each group's chance is divided by a reference: the best Best-day chance of
// any verified spot (19 Dec 2026), so 1 means "as good as the best spot we
// know on a perfect night". 10/10 needs every part at its reference.
// All weights and references are judgement calls written down in
// docs/research/scoring-model.md, "Site score". They are not from field data.

/** Parts of the score. */
export const PARTS = Object.freeze({ tonight: 0.7, place: 0.3, tripFloor: 0.75 });

/** Group weights inside Tonight and Place (sum 1). */
export const GROUP_WEIGHTS = Object.freeze({ snakes: 0.4, targets: 0.25, geckos: 0.15, frogs: 0.12, dusk: 0.08 });

/**
 * Reference chance per group: the highest Best-day (2 hours, perfect night)
 * across the 23 verified spots, scored 19 Dec 2026, rounded. Targets uses
 * Lucas's default starred pair (Bandy-bandy, Golden-crowned Snake).
 */
export const REFERENCE = Object.freeze({ snakes: 0.25, targets: 0.15, geckos: 0.35, frogs: 0.95, dusk: 0.65 });

/** Trip time assumptions (judgement calls). */
export const TRIP = Object.freeze({
  eveningHours: 3, // door to door
  maxSearchHours: 2, // matches the 2-hour chances shown everywhere
  minSearchHours: 0.5,
  roadFactor: 1.35, // road km per straight-line km (circuity; Boscoe et al. 2012 report about 1.4)
  kmPerHour: 40, // average evening drive speed, suburbs to bush edge
  difficulty: { easy: 1, moderate: 0.9, hard: 0.75 } // search pace on rougher tracks
});

/** Hours of searching left after the round trip, slowed by track difficulty. */
export function searchHours(km, level) {
  const drive = km == null ? 0 : (2 * km * TRIP.roadFactor) / TRIP.kmPerHour;
  const left = Math.min(TRIP.maxSearchHours, Math.max(TRIP.minSearchHours, TRIP.eveningHours - drive));
  return { drive, hours: left * (TRIP.difficulty[level] ?? TRIP.difficulty.moderate) };
}

const anyOf = (ps) => 1 - ps.reduce((m, p) => m * (1 - p), 1);

/** Per-group chances (today and best day) for a scored spot, plus starred targets. */
export function groupChances(score, starred) {
  const star = new Set(starred);
  const out = {};
  for (const id of ['snakes', 'geckos', 'frogs', 'dusk']) {
    const g = score.groups[id];
    out[id] = { today: g?.today ?? 0, best: g?.bestDay ?? 0 };
  }
  const targets = Object.values(score.groups).flatMap((g) => g.species).filter((s) => star.has(s.speciesId));
  out.targets = { today: anyOf(targets.map((s) => s.today)), best: anyOf(targets.map((s) => s.bestDay)) };
  return out;
}

/**
 * @param {object} score   From scoreSpot / scoreSpotLive.
 * @param {object} opts
 * @param {object} opts.spot
 * @param {Iterable<string>} [opts.starred]
 * @param {number|null} [opts.km]  Straight-line km from the start location.
 */
export function siteScore(score, { spot, starred = [], km = null }) {
  const chances = groupChances(score, starred);
  let tonight = 0;
  let place = 0;
  const groups = [];
  for (const [id, w] of Object.entries(GROUP_WEIGHTS)) {
    const c = chances[id];
    const t = Math.min(1, c.today / REFERENCE[id]);
    const p = Math.min(1, c.best / REFERENCE[id]);
    tonight += w * t;
    place += w * p;
    groups.push({ id, today: c.today, best: c.best, tonight: t, place: p, weight: w });
  }
  const { drive, hours } = searchHours(km, spot?.difficulty?.level);
  const trip = hours / TRIP.maxSearchHours;
  const value = (PARTS.tonight * tonight + PARTS.place * place) * (PARTS.tripFloor + (1 - PARTS.tripFloor) * trip);
  const recent = Object.values(score.groups).flatMap((g) => g.species).filter((s) => s.presenceBasis === 'recent-record').length;
  return {
    ten: Math.floor(value * 100 + 1e-9) / 10,
    value,
    parts: { tonight, place, trip },
    groups,
    hours: Math.round(hours * 10) / 10,
    drive: Math.round(drive * 10) / 10,
    recent
  };
}
