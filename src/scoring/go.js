// Go or don't-go colours (Lucas, 21 Dec, layout C "relative meters").
// A chance is coloured against what is realistic for that group or species,
// so 10% for a snake can be green while frogs need far more.
//
// Reference ("a great night here"): the 90th percentile of best-night chances
// across the scored spots for a group, and the best spot's best-night chance
// for a species. Tonight's chance over that reference fills the meter, and the
// fill sets the colour. Cut points are a judgement call.
// Pure functions, no DOM.

import { anyOf } from './model.js';

export const GO_LEVELS = [
  { min: 0, word: "Don't bother" },
  { min: 0.15, word: 'Poor' },
  { min: 0.3, word: 'Fair' },
  { min: 0.5, word: 'Good' },
  { min: 0.7, word: 'Definitely go' }
];

const NIGHT = ['frogs', 'snakes', 'geckos'];
const FLOOR = 0.01;

function quantile(xs, q) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}

/**
 * References from scored rows ([{score}]): per group, per species, and for
 * any night find.
 */
export function goRefs(rows, sites = []) {
  const groups = {};
  const species = {};
  const night = [];
  for (const { score } of rows) {
    if (!score) continue;
    night.push(score.bestDay);
    for (const [id, g] of Object.entries(score.groups)) {
      (groups[id] ??= []).push(g.bestDay);
      for (const s of g.species) species[s.speciesId] = Math.max(species[s.speciesId] ?? 0, s.bestDay);
    }
  }
  const ref = (xs) => Math.max(FLOOR, quantile(xs, 0.9) ?? FLOOR);
  return {
    // Site score: tonight's part against a perfect night at a top spot (the
    // 90th percentile of each spot's perfect-night part). Trip time is left
    // out so the colour says how good the night is, not how far away.
    site: ref(sites.filter(Boolean).map((x) => x.parts.place)),
    night: ref(night),
    groups: Object.fromEntries(Object.entries(groups).map(([id, xs]) => [id, ref(xs)])),
    species: Object.fromEntries(Object.entries(species).map(([id, v]) => [id, Math.max(FLOOR, v)]))
  };
}

/** Meter fill (0 to 1), level (0 to 4) and word for chance `p` against `ref`. */
export function goLevel(p, ref) {
  const fill = ref > 0 ? Math.min(1, Math.max(0, p / ref)) : 0;
  let level = 0;
  GO_LEVELS.forEach((l, i) => { if (fill >= l.min) level = i; });
  return { fill, level, word: GO_LEVELS[level].word };
}

/**
 * A copy of a scoreSpot() result without some species (Unseen only: drop the
 * species already on the life list). Group and night totals are recomputed the
 * same way scoreSpot() makes them.
 */
export function excludeSpecies(score, drop) {
  if (!drop?.size) return score;
  const groups = {};
  for (const [id, g] of Object.entries(score.groups)) {
    const species = g.species.filter((s) => !drop.has(s.speciesId));
    if (!species.length) continue;
    groups[id] = {
      ...g,
      species,
      today: anyOf(species.map((s) => s.today)),
      bestDay: anyOf(species.map((s) => s.bestDay)),
      expected: species.reduce((a, s) => a + s.today, 0)
    };
  }
  const all = NIGHT.filter((id) => groups[id]).flatMap((id) => groups[id].species);
  return {
    ...score,
    groups,
    today: anyOf(all.map((s) => s.today)),
    bestDay: anyOf(all.map((s) => s.bestDay)),
    expected: all.reduce((a, s) => a + s.today, 0),
    excluded: drop.size
  };
}

// The app's current references, set by the scorer as spots are scored.
let current = { site: 1, night: 1, groups: {}, species: {} };
export const setGoRefs = (refs) => { current = refs; };
export const getGoRefs = () => current;

/** Level for a group's chance, or a species' when `speciesId` is given. */
export function goFor(p, { group, speciesId } = {}) {
  const ref = speciesId ? current.species[speciesId] : group ? current.groups[group] : current.night;
  return goLevel(p, ref ?? 1);
}

/** Level for a site score (out of 10): is tonight worth going out? */
export function siteGo(site) {
  return goLevel(site?.vetoed ? 0 : site?.parts?.tonight ?? 0, current.site ?? 1);
}
