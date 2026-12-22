// Go or don't-go colours (Lucas, 21 and 22 Dec). The number says where (the
// chance of a find); the colour says when: how tonight compares with about
// 10 years of real Sydney nights for the same animals.
//
// Night quality for a group or species = season x weather from the app's own
// model (0 on a safety veto). data/night-bands.json holds its percentiles over
// past nights (scripts/fit-night-bands.mjs). Tonight's percentile sets the
// band: "better than 9 in 10 nights" is Definitely go. Because each species
// has its own table, a rare species goes green on its own good nights even
// when its chance is low. Held-out checks: docs/research/night-bands.md.
// Pure functions plus a small registry the scorer fills; no DOM.

import { anyOf, seasonOn } from './model.js';
import { worthOf } from './site.js';

export const BANDS = [
  { fromPercentile: 0, word: "Don't bother" },
  { fromPercentile: 20, word: 'Poor' },
  { fromPercentile: 40, word: 'Fair' },
  { fromPercentile: 70, word: 'Good' },
  { fromPercentile: 90, word: 'Definitely go' }
];
export const GO_LEVELS = BANDS.map((b) => ({ min: b.fromPercentile / 100, word: b.word }));

const NIGHT = ['frogs', 'snakes', 'geckos'];

/** Percentile (0 to 100) of x in a table of values at `ps` percentiles. */
export function percentileIn(q, x, ps = q.map((_, i) => (i * 100) / (q.length - 1))) {
  if (x <= q[0]) return 0;
  for (let i = 1; i < q.length; i++) {
    if (x <= q[i]) return ps[i - 1] + ((ps[i] - ps[i - 1]) * (x - q[i - 1])) / Math.max(1e-9, q[i] - q[i - 1]);
  }
  return 100;
}

/** Band for a percentile (null: no forecast). */
export function goLevel(pct, vetoed = false) {
  if (pct === null || pct === undefined) return { level: 'na', word: 'No forecast', fill: 0, pct: null, why: 'No forecast yet' };
  const p = vetoed ? 0 : pct;
  const level = BANDS.filter((b) => p >= b.fromPercentile).length - 1;
  const tens = Math.min(10, Math.max(0, Math.round(p / 10)));
  const why = vetoed ? 'Safety veto tonight (gusts, storm or flood rain)' : tens >= 10 ? 'Among the best nights of the year' : `Better than ${tens} in 10 nights`;
  return { level, word: BANDS[level].word, fill: p / 100, pct: p, why };
}

// Registry: bands, profiles and species, set once by the scorer.
let ctx = { bands: new Map(), profiles: new Map(), speciesById: new Map(), groupSpecies: {} };
let currentNight = { groups: {}, species: {}, overall: null };

export function configureGo({ bands = [], profiles = new Map(), species = [] }) {
  const groupSpecies = {};
  for (const s of species) if (profiles.has(s.id)) (groupSpecies[s.group] ??= []).push(s.id);
  ctx = { bands: new Map(bands.map((b) => [b.id, b])), profiles, speciesById: new Map(species.map((s) => [s.id, s])), groupSpecies };
}

/** Group season: record-share weighted mean of its species (as the fit). */
function groupSeason(gid, date) {
  let w = 0;
  let sum = 0;
  for (const id of ctx.groupSpecies[gid] ?? []) {
    const p = ctx.profiles.get(id);
    const share = Math.max(p.share ?? 0, 1e-4);
    w += share;
    sum += share * seasonOn(p.season, date);
  }
  return w ? sum / w : 1;
}

/**
 * Where a scored night sits among past nights, per group and species, and
 * overall for the spot (its species weighted by worth x best-night chance,
 * so the colour follows Unseen only, Targets only and the spot's own mix).
 */
export function nightOf(score) {
  const out = { groups: {}, species: {}, overall: null, overallVetoed: false };
  if (!score?.groups) return out;
  let wSum = 0;
  let pSum = 0;
  let vetoedAll = true;
  for (const [gid, g] of Object.entries(score.groups)) {
    const cond = g.conditions;
    if (!cond) continue;
    const vetoed = cond.vetoes.length > 0;
    const band = ctx.bands.get(gid);
    const x = vetoed ? 0 : cond.activity * cond.detection * groupSeason(gid, score.date);
    out.groups[gid] = { pct: band ? percentileIn(band.q, x) : null, vetoed };
    for (const s of g.species) {
      const sb = ctx.bands.get(s.speciesId) ?? band;
      const pct = sb ? percentileIn(sb.q, vetoed ? 0 : s.season * s.weather) : null;
      out.species[s.speciesId] = { pct, vetoed, basis: ctx.bands.get(s.speciesId)?.basis ?? 'group' };
      if (NIGHT.includes(gid) && pct !== null) {
        const w = Math.max(1e-6, s.bestDay * worthOf(ctx.speciesById.get(s.speciesId), ctx.profiles.get(s.speciesId), gid));
        wSum += w;
        pSum += w * (vetoed ? 0 : pct);
        if (!vetoed) vetoedAll = false;
      }
    }
  }
  if (wSum > 0) { out.overall = pSum / wSum; out.overallVetoed = vetoedAll; }
  return out;
}

const median = (xs) => { const s = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** Tonight across the scored spots (weather barely differs across Sydney). */
export function setCurrentNight(nights) {
  const groups = {};
  const species = {};
  for (const n of nights) {
    for (const [k, v] of Object.entries(n.groups)) (groups[k] ??= []).push(v);
    for (const [k, v] of Object.entries(n.species)) (species[k] ??= []).push(v);
  }
  const pick = (vs) => ({ pct: median(vs.map((v) => v.pct)), vetoed: vs.filter((v) => v.vetoed).length * 2 > vs.length, basis: vs[0]?.basis });
  currentNight = {
    groups: Object.fromEntries(Object.entries(groups).map(([k, vs]) => [k, pick(vs)])),
    species: Object.fromEntries(Object.entries(species).map(([k, vs]) => [k, pick(vs)])),
    overall: median(nights.map((n) => n.overall)),
    overallVetoed: nights.filter((n) => n.overallVetoed).length * 2 > nights.length
  };
}
export const getCurrentNight = () => currentNight;

/**
 * Band for a group or species (or the whole night) on `night` (default:
 * tonight). The first argument is the chance shown beside it; the colour does
 * not depend on it, only on how good the night is for those animals.
 */
export function goFor(_chance, { group, speciesId } = {}, night = currentNight) {
  const v = speciesId ? night.species[speciesId] : group ? night.groups[group] : { pct: night.overall, vetoed: night.overallVetoed };
  const g = goLevel(v?.pct ?? null, v?.vetoed);
  if (v?.basis === 'group-season') g.why += ' (season borrowed from its group: few records)';
  return g;
}

/** Band for a site score: its spot's own species mix on that night. */
export function siteGo(site) {
  if (site?.vetoed) return goLevel(0, true);
  return goFor(null, {}, site?.night ?? currentNight);
}

/**
 * A copy of a scoreSpot() result without some species (Unseen only and
 * Targets only). Group and night totals are recomputed as scoreSpot() does.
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
