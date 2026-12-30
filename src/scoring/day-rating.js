// One rating per day (Lucas, 26 Dec 2026): how good a day or a night is near
// the start point. On screen it is a word and a colour, never a number: only
// spots show scores out of 10 (Lucas, 26 Dec: a 9 for a day beside a 5 for
// its best spot made no sense). It answers WHEN to go; spot scores answer WHERE.
// Plan used to show the best single spot anywhere, and with 200 spots one is
// always decent, so every day looked alike.
//
// Rating = the mean, over spots near the start that are safe that night, of
// how the night compares with past nights for the spot's own animals (nightOf
// in go.js: 9 means better than 9 in 10 nights). A spot over a safety limit
// is left out, not counted as 0. Under half of the spots safe, the rating
// drops in step with how few are left (the half is a judgement call).
// Tests on 2023 to 2026 nights: docs/research/scoring-model.md, "Day rating".

import { goLevel } from './go.js';
import { DAY_GROUP } from './day.js';

/** For the great-night alert, which has no search distance: 30 km, or the nearest few where spots are sparse. */
export const NEAR = Object.freeze({ km: 30, minSpots: 10 });
/** Share of near spots that must be safe before the rating starts to drop. */
export const SAFE_SHARE = 0.5;

/** The spots a rating covers: all within the distance searched, or near the start when none is given. rows of { km }. */
export function nearRows(rows, searched = null) {
  if (searched !== null) return rows.filter((r) => r.km <= searched);
  const sorted = [...rows].sort((a, b) => a.km - b.km);
  const within = sorted.filter((r) => r.km <= NEAR.km);
  return within.length >= NEAR.minSpots ? within : sorted.slice(0, NEAR.minSpots);
}

/** One spot's night among past nights for what is chased: { pct, vetoed }. */
function placeOf(score, { part, group, speciesId }) {
  const n = score.night;
  if (!n) return null;
  if (speciesId) return n.species[speciesId];
  if (group) return n.groups[group];
  return part === 'day' ? n.day : { pct: n.overall, vetoed: n.overallVetoed };
}

/**
 * @param {{ km: number, score: object }[]} rows  one date, every spot with something to chase then
 * @param {{ part?: 'day'|'night', group?: string, speciesId?: string, within?: number }} what  within: km searched
 * @returns {{ part, ten: number, go: object, safe: number, total: number, vetoes: object[] } | null}
 *   null when no spot has a forecast
 */
export function dayRating(rows, { part = 'night', group, speciesId, within = null } = {}) {
  const near = nearRows(rows.map((r) => ({ km: r.km, score: r.score, at: placeOf(r.score, { part, group, speciesId }) })).filter((r) => r.at && Number.isFinite(r.at.pct)), within);
  if (!near.length) return null;
  const safe = near.filter((r) => !r.at.vetoed);
  // Every spot counts as its weather really is (Lucas, 29 Dec 2026: never 0 for a
  // safety limit); too few safe spots turns the word into a warning instead.
  const mean = near.reduce((a, r) => a + r.at.pct, 0) / near.length;
  const ten = Math.round(mean) / 10;
  const unsafe = safe.length / near.length < SAFE_SHARE;
  const vetoes = near.filter((r) => r.at.vetoed).flatMap((r) => Object.values(r.score.groups)
    .filter((g) => (speciesId ? g.species.some((s) => s.speciesId === speciesId) : group ? g.id === group : (g.id === DAY_GROUP) === (part === 'day')))
    .flatMap((g) => g.conditions?.vetoes ?? []));
  // The colour comes from the number shown, so the same number is always the same colour.
  const go = { ...goLevel(Math.round(ten * 10), unsafe, part), unit: part };
  return { part, ten, go, safe: safe.length, total: near.length, vetoes: [...new Map(vetoes.map((v) => [v.id, v])).values()] };
}

/** The better of the ratings; the first wins a tie. */
export const betterRating = (ratings) => ratings.filter(Boolean).reduce((a, b) => (a && a.ten >= b.ten ? a : b), null);

/** Why spots are out, in a few words: "23% of spots near you are too gusty". Empty when all are safe. */
export function unsafeShare(r, near = ' near you') {
  if (!r || r.safe === r.total) return '';
  const word = (v) => (/gust/i.test(v.id) ? 'too gusty' : /storm/i.test(v.id) ? 'stormy' : /flood|rain/i.test(v.id) ? 'too wet' : /heat/i.test(v.id) ? 'too hot' : 'unsafe');
  const words = [...new Set(r.vetoes.map(word))];
  const pct = Math.max(1, Math.round((1 - r.safe / r.total) * 100));
  const who = r.total === 1 ? `the only spot${near} is` : `${r.safe ? `${Math.min(99, pct)}% of` : 'all'} spots${near} are`;
  return `${who} ${words.join(' or ') || 'unsafe'}`;
}

/**
 * What the word rests on: "better than 9 in 10 nights, but 23% of spots near
 * you are too gusty". Once too few spots are safe it says not advised instead:
 * "not advised 7 to 10pm: 91% of spots near you are too gusty".
 * @param {{ hours?: string, who?: string }} [say]  hours: when it is not advised,
 *   if known; who: what the comparison is for, "the animals near you"
 */
export function ratingWhy(r, { hours = '', who = '' } = {}) {
  if (!r) return '';
  if (r.go.warn) return `not advised${hours ? ` ${hours}` : ''}: ${unsafeShare(r)}`;
  const { why } = r.go;
  const beats = `${why.charAt(0).toLowerCase()}${why.slice(1)}${who ? ` for ${who}` : ''}`;
  return [beats, unsafeShare(r, who ? '' : undefined)].filter(Boolean).join(', but ');
}
