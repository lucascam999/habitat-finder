// Scores out of 10 against the best that really happens (Lucas, 28 Dec 2026:
// "10 should just be perfect conditions (as good as it can get)", and a
// Definitely go night should read high whatever the actual chance). Each
// region's references come from real past nights (data/score-scale.json,
// scripts/fit-score-scale.mjs): about the best 7 nights a year at its best
// spots score 10. Spots still differ on the same night, a poor spot stays
// below a good one, and a safety veto still makes 0. The percentages beside
// the scores stay real chances.
//
// The go word follows the score, so the two never disagree: 8 or more is
// Definitely go, 6 Good, 4 Fair, 2 Poor, below 2 Don't bother (judgement
// calls, the same steps as the go colours).
import { kmBetween } from '../data.js';

/** The go words, the same as BANDS in go.js (kept here so the two files do not import each other). */
const WORDS = ["Don't bother", 'Poor', 'Fair', 'Good', 'Definitely go'];

/** Score steps for each go word, lowest first (index = go level). */
export const TEN_STEPS = [0, 2, 4, 6, 8];

/** A score out of 10 (one decimal) as the whole number out of 100 the app shows. */
export const hundred = (ten) => Math.round(ten * 10);

/** A 0 to 10 score with one decimal for a value against its reference; 10 at or above it. */
export function tenOf(value, ref) {
  if (!(ref > 0) || !Number.isFinite(value)) return 0;
  return Math.min(10, Math.floor((100 * Math.max(0, value)) / ref + 1e-9) / 10);
}

/**
 * Each kind out of 10 against Australia's best nights for it, then the outing as
 * their average (Lucas, 29 Dec 2026). The curve (below 1) keeps cold places at a
 * small real number, so their nights can still be told apart, and the night lift
 * puts the best Sydney spots near 100 only on near-perfect nights while places
 * full of animals get there more often. Both are judgement calls, set on the
 * refit of every region (docs/research/scoring-model.md).
 */
export const KIND_CURVE = Object.freeze({ night: 0.7, day: 1 });
export const BALANCE_LIFT = Object.freeze({ night: 1.15, day: 1 });
/** The share of Australia's pooled nights (or days) under its reference: days are tighter, as more of them come near their best. */
export const KIND_TOP = Object.freeze({ night: 0.98, day: 0.995 });
export function kindTen(value, ref, part = 'night') {
  if (!(ref > 0) || !Number.isFinite(value)) return 0;
  return Math.min(10, Math.floor(100 * Math.pow(Math.max(0, value) / ref, KIND_CURVE[part]) + 1e-9) / 10);
}
/** The outing out of 10 from its kinds' scores out of 10. */
export const balancedTen = (tens, part = 'night') => Math.min(10, Math.floor(BALANCE_LIFT[part] * 10 * tens.reduce((a, t) => a + t, 0) / Math.max(1, tens.length) + 1e-9) / 10);

/** The go word for a score out of 10. */
export function goForTen(ten, { vetoed = false, unit = 'night' } = {}) {
  const t = ten;
  // Over a safety limit: the number, word and colour stay what the weather does to
  // the animals, never higher than Good, with a warning beside them (Lucas, 29 Dec 2026).
  const level = Math.min(vetoed ? TEN_STEPS.length - 2 : TEN_STEPS.length - 1, TEN_STEPS.filter((s) => t >= s).length - 1);
  const base = t >= 10 ? `As good as it gets here: one of the best ${unit}s of the year`
    : `${hundred(t)} out of 100, where 100 is about the best ${unit}s of the year at the best spots around here`;
  const why = vetoed ? `${base}. Over a safety limit (gusts, storm, ${unit === 'day' ? 'extreme heat ' : ''}or heavy rain): going out is not advised` : base;
  if (vetoed) return { level, word: WORDS[level], fill: t / 10, pct: t * 10, warn: true, why, unit };
  return { level, word: WORDS[level], fill: t / 10, pct: t * 10, why, unit };
}

/** Each species' best reference in any region. */
export function bestAnywhere(records) {
  const out = {};
  for (const r of records) for (const [id, v] of Object.entries(r.species ?? {})) out[id] = Math.max(out[id] ?? 0, v);
  return out;
}
/** How far away a fitted region can be and still stand in for one with too few spots, km (a judgement call). */
export const NEAR_KM = 300;

/** The fitted region each unfitted one borrows from: region id to record. */
export function standIns(records, regions) {
  const fitted = new Set(records.map((r) => r.id));
  const centres = new Map(regions.map((r) => [r.id, r.centre]));
  const nearest = new Map();
  for (const [id, at] of centres) {
    if (fitted.has(id) || !at) continue;
    let best = null;
    for (const r of records) {
      const c = centres.get(r.id);
      const km = c ? kmBetween(at, c) : Infinity;
      if (km <= NEAR_KM && (!best || km < best.km)) best = { r, km };
    }
    if (best) nearest.set(id, best.r);
  }
  return nearest;
}

/**
 * References for each region. A region not fitted (too few spots) uses the
 * nearest fitted one within NEAR_KM, whose animals and climate are the most
 * alike: against Sydney's, any wet night in the tropics read 100 out of 100.
 * With none that close, and for spots outside every region, it is the
 * reference region's. A species never seen at
 * a region's spots on its fitted nights takes its best reference in any
 * region, then its group's here (`best`: worked out before, when only some regions are loaded).
 */
export function makeScale(records = [], referenceId = 'sydney', regions = [], best = null) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const fallback = byId.get(referenceId) ?? records[0] ?? null;
  const anySpecies = new Map(Object.entries(best ?? bestAnywhere(records)));
  const nearest = standIns(records, regions);
  const of = (regionId) => byId.get(regionId) ?? nearest.get(regionId) ?? fallback;
  return {
    of,
    /** Reference site value for a night or day out. */
    site: (regionId, part = 'night') => of(regionId)?.[part === 'day' ? 'day' : 'night'] ?? null,
    /** A spot's own best (value for night or day, or chance by group table), on its own best nights; null until its region is fitted. */
    spotBest: (regionId, spotId, key = 'night') => {
      const b = byId.get(regionId)?.best?.[spotId];
      if (!b) return null;
      return key === 'night' || key === 'day' ? b[key] ?? null : b.groups?.[key] ?? null;
    },
    /** Each kind's reference for Australia ({night|day: {kind: value}}), null before the first national fit. */
    national: (regionId) => of(regionId)?.national ?? fallback?.national ?? null,
    /** A spot's own best on the balanced scale, out of 10 (night or day), or its best value for a kind. */
    spotBestTen: (regionId, spotId, part = 'night') => byId.get(regionId)?.best?.[spotId]?.ten?.[part] ?? null,
    spotBestKinds: (regionId, spotId, part = 'night') => byId.get(regionId)?.best?.[spotId]?.kinds?.[part] ?? null,
    /** How good the weather gets for a group's (or group/guild's) conditions on the region's best nights for it. */
    weatherBest: (regionId, key) => of(regionId)?.weather?.[key] ?? null,
    /** Reference chance for a group or species. */
    chance: (regionId, { group = null, speciesId = null } = {}) => {
      const r = of(regionId);
      if (speciesId) return r?.species?.[speciesId] ?? anySpecies.get(speciesId) ?? (group ? r?.groups?.[group] : null) ?? null;
      return group ? r?.groups?.[group] ?? null : null;
    }
  };
}
