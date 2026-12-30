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
import { DAY_GROUP } from './day.js';
import { pct as shownPct } from './view.js';
import { goForTen, hundred } from './scale.js';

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
export function percentileIn(q, x, ps = null) {
  const at = (i) => (ps ? ps[i] : (i * 100) / (q.length - 1));
  if (x <= q[0]) return 0;
  for (let i = 1; i < q.length; i++) {
    if (x <= q[i]) return at(i - 1) + ((at(i) - at(i - 1)) * (x - q[i - 1])) / Math.max(1e-9, q[i] - q[i - 1]);
  }
  return 100;
}

/** Band for a percentile (null: no forecast). */
export function goLevel(pct, vetoed = false, unit = 'night') {
  if (pct === null || pct === undefined) return { level: 'na', word: 'No forecast', fill: 0, pct: null, why: 'No forecast yet' };
  const p = pct;
  // Past a safety limit (wind, storm, heavy rain) the colour and word still come
  // from the weather's real effect, never higher than Good, with a warning beside
  // them (Lucas, 29 Dec 2026: not 0, not red).
  const level = Math.min(vetoed ? BANDS.length - 2 : BANDS.length - 1, BANDS.filter((b) => p >= b.fromPercentile).length - 1);
  // Rounded down: 85 is better than 8 in 10, never 9 in 10 (that is Definitely go).
  const tens = p >= 95 ? 10 : Math.floor(p / 10 + 1e-9);
  const why = (tens >= 10 ? `Among the best ${unit}s of the year` : tens === 0 ? `Worse than 9 in 10 ${unit}s` : `Better than ${tens} in 10 ${unit}s`)
    + (vetoed ? `. Over a safety limit (gusts, storm, ${unit === 'day' ? 'extreme heat ' : ''}or heavy rain): going out is not advised` : '');
  if (vetoed) return { level, word: BANDS[level].word, fill: p / 100, pct: p, warn: true, why };
  return { level, word: BANDS[level].word, fill: p / 100, pct: p, why };
}

// Registry: bands, profiles and species, set once by the scorer.
let ctx = { bands: new Map(), profiles: new Map(), speciesById: new Map(), groupSpecies: {} };
let currentNight = { groups: {}, species: {}, overall: null, day: { pct: null, vetoed: false } };

export function configureGo({ bands = [], profiles = new Map(), species = [], profilesFor = null }) {
  const groupSpecies = {};
  for (const s of species) if (profiles.has(s.id)) (groupSpecies[s.group] ??= []).push(s.id);
  ctx = { bands: new Map(bands.map((b) => [b.id, b])), profiles, speciesById: new Map(species.map((s) => [s.id, s])), groupSpecies, profilesFor, seasons: new WeakMap() };
}

/** Profiles for a score's region (its own rarity and season), else the base ones. */
const profilesOf = (score) => (score?.region && ctx.profilesFor ? ctx.profilesFor(score.region) : ctx.profiles);

/** Group season, worked out once per region and date: every spot in it asks. */
function groupSeason(gid, date, profiles = ctx.profiles) {
  if (!ctx.seasons) return groupSeasonOf(gid, date, profiles);
  if (!ctx.seasons.has(profiles)) ctx.seasons.set(profiles, new Map());
  const done = ctx.seasons.get(profiles);
  const key = `${gid}|${date}`;
  if (!done.has(key)) done.set(key, groupSeasonOf(gid, date, profiles));
  return done.get(key);
}
/** Record-share weighted mean of its species (as the fit). */
function groupSeasonOf(gid, date, profiles) {
  let w = 0;
  let sum = 0;
  for (const id of ctx.groupSpecies[gid] ?? []) {
    const p = profiles.get(id);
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
  const out = { groups: {}, species: {}, overall: null, overallVetoed: false, date: score?.date ?? null, day: { pct: null, vetoed: false } };
  if (!score?.groups) return out;
  const profs = profilesOf(score);
  let wSum = 0;
  let pSum = 0;
  let vetoedAll = true;
  let dayW = 0;
  let dayP = 0;
  for (const [gid, g] of Object.entries(score.groups)) {
    const cond = g.conditions;
    if (!cond) continue;
    const vetoed = cond.vetoes.length > 0;
    const band = ctx.bands.get(gid);
    const x = cond.activity * cond.detection * groupSeason(gid, score.date, profs);
    out.groups[gid] = { pct: band ? percentileIn(band.q, x) : null, vetoed };
    for (const s of g.species) {
      const sb = ctx.bands.get(s.speciesId) ?? band;
      const pct = sb ? percentileIn(sb.q, s.season * s.weather) : null;
      out.species[s.speciesId] = { pct, vetoed, basis: ctx.bands.get(s.speciesId)?.basis ?? 'group' };
      if (pct === null) continue;
      const w = Math.max(1e-6, s.bestDay * worthOf(ctx.speciesById.get(s.speciesId), profs.get(s.speciesId)));
      if (gid === DAY_GROUP) {
        dayW += w;
        dayP += w * pct;
      } else if (NIGHT.includes(gid)) {
        wSum += w;
        pSum += w * pct;
        if (!vetoed) vetoedAll = false;
      }
    }
  }
  if (wSum > 0) { out.overall = pSum / wSum; out.overallVetoed = vetoedAll; }
  if (dayW > 0) out.day = { pct: dayP / dayW, vetoed: out.groups[DAY_GROUP].vetoed };
  return out;
}

const median = (xs) => { const s = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** Tonight across the scored spots (weather barely differs across Sydney). */
export function setCurrentNight(nights) { currentNight = summarise(nights); }
/** The middle of many spots' nights. */
export function summarise(nights, { safeOnly = false } = {}) {
  const groups = {};
  const species = {};
  for (const n of nights) {
    for (const [k, v] of Object.entries(n.groups)) (groups[k] ??= []).push(v);
    for (const [k, v] of Object.entries(n.species)) (species[k] ??= []).push(v);
  }
  // Spots over a safety limit say nothing about the rest (their own chance is 0).
  const pick = (vs) => ({ pct: median((safeOnly && vs.some((v) => !v.vetoed) ? vs.filter((v) => !v.vetoed) : vs).map((v) => v.pct)), vetoed: safeOnly ? vs.every((v) => v.vetoed) : vs.filter((v) => v.vetoed).length * 2 > vs.length, basis: vs[0]?.basis });
  return {
    groups: Object.fromEntries(Object.entries(groups).map(([k, vs]) => [k, pick(vs)])),
    species: Object.fromEntries(Object.entries(species).map(([k, vs]) => [k, pick(vs)])),
    overall: median(nights.map((n) => n.overall)),
    overallVetoed: nights.filter((n) => n.overallVetoed).length * 2 > nights.length,
    day: pick(nights.map((n) => n.day))
  };
}
export const getCurrentNight = () => currentNight;

// Spot tables: best-night potential of every scored spot in range, per site
// score, group and species, so a colour also says how good the spot is.
let spotTables = { site: [], siteDay: [], groups: {}, species: {} };
export function setSpotTables(t) {
  const sort = (xs) => [...xs].sort((a, b) => a - b);
  spotTables = {
    site: sort(t.site ?? []),
    siteDay: sort(t.siteDay ?? []),
    groups: Object.fromEntries(Object.entries(t.groups ?? {}).map(([k, v]) => [k, sort(v)])),
    species: Object.fromEntries(Object.entries(t.species ?? {}).map(([k, v]) => [k, sort(v)]))
  };
}

// Same number, same colour (Lucas, 26 Dec 2026: one 4.2 was green and the next
// yellow). For a date being ranked, the spot half of a colour is where the
// number on screen sits among the region's spots that day, and the day half is
// shared by all of them. The scorer supplies this; without it (a past walk) a
// colour falls back to the spot's own night and best-night tables.
let scaleOn = null;
/** @param {((date: string) => object|null)|null} fn  see goScale in scores.js */
export function setScale(fn) { scaleOn = fn; }
const scaleFor = (date) => (date && scaleOn ? scaleOn(date) : null);

/** How many of `arr` (sorted) come before the first that fails `test`. Halving, as Plan asks for every spot on every day. */
function countWhile(arr, test) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (test(arr[mid])) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Percent of `arr` (sorted) that v beats, counting half of any ties. The best on its own is 100. */
export function rankIn(arr, v) {
  if (!arr?.length) return null;
  const below = countWhile(arr, (x) => x < v - 1e-9);
  const ties = countWhile(arr, (x) => x - v <= 1e-9) - below;
  return ((below + (ties > 1 ? ties / 2 : 1)) / arr.length) * 100;
}

/** Percent of spots in range whose potential (`arr`, sorted) is at or below v (null: unknown). */
export function spotPercentile(arr, v) {
  if (!arr?.length || v === null || v === undefined) return null;
  return (countWhile(arr, (x) => x <= v + 1e-12) / arr.length) * 100;
}

/**
 * Green needs a good night AND a good spot (Lucas, 22 Dec: a spot scoring 1
 * or 2 must not show green). The band is the lower of the night's band and
 * the spot's band among spots in range for the same animals.
 */
export function combine(night, spotPct, where = 'spots in range') {
  if (spotPct === null || spotPct === undefined || night.level === 'na') return night;
  const spot = goLevel(spotPct);
  const tens = Math.floor(spotPct / 10 + 1e-9);
  const spotWhy = spotPct >= 90 ? `one of the best ${where}` : `better than ${tens} in 10 ${where}`;
  const level = Math.min(night.level, spot.level);
  return { level, word: BANDS[level].word, fill: Math.min(night.fill, spotPct / 100), pct: Math.min(night.pct, spotPct), nightPct: night.pct, spotPct, ...(night.warn ? { warn: true } : {}), why: `${night.unit === 'day' ? 'Day' : 'Night'}: ${night.why.charAt(0).toLowerCase()}${night.why.slice(1)}. Spot: ${spotWhy}` };
}

/**
 * Band for a group or species (or the whole night). The first argument is the
 * chance shown beside it; the colour comes from how good the night is for
 * those animals and, with spotBest (the spot's best-night chance), how good
 * the spot is. night defaults to tonight.
 */
export function goFor(_chance, { group, speciesId, part = 'night', table = group, spotBest = null } = {}, night = currentNight) {
  const byDay = speciesId ? ctx.speciesById.get(speciesId)?.group === DAY_GROUP : group ? group === DAY_GROUP : part === 'day';
  const scale = speciesId || group ? scaleFor(night.date) : null;
  const own = speciesId ? night.species[speciesId] : group ? night.groups[group] : byDay ? night.day : { pct: night.overall, vetoed: night.overallVetoed };
  const fromScale = own && scale ? scale.night({ group, speciesId }) : null;
  // A safety limit on the night itself always carries through (warning, never Definitely go).
  const v = fromScale ? { ...fromScale, vetoed: Boolean(fromScale.vetoed || own?.vetoed) } : own;
  const g = { ...goLevel(v?.pct ?? null, v?.vetoed, byDay ? 'day' : 'night'), unit: byDay ? 'day' : 'night' };
  // No chance at all is never worth going, whatever the night (audit, 22 Dec).
  if (_chance === 0 && own?.vetoed) return { ...goLevel(0, true, byDay ? 'day' : 'night') };
  if (_chance === 0 && g.level !== 'na') return { ...goLevel(0), why: byDay ? 'No chance here today' : 'No chance here tonight' };
  if (v?.basis === 'group-season') g.why += ' (season borrowed from its group: few records)';
  if (spotBest === null) return g;
  const arr = speciesId ? spotTables.species[speciesId] : group ? spotTables.groups[table] : byDay ? spotTables.siteDay : spotTables.site;
  const placePct = spotPercentile(arr, spotBest);
  if (!scale || _chance === null) return { ...combine(g, placePct), placePct };
  return { ...combine(g, rankIn(scale.chances({ speciesId, table }), shownPct(_chance)), `spots in the region ${byDay ? 'today' : 'tonight'}`), placePct };
}

/**
 * Band for a site score. The word follows the score out of 100 (Lucas, 28 Dec
 * 2026: a score and its go word never disagree), and the score already says
 * how tonight compares with the best real nights at the best spots around
 * here (src/scoring/scale.js). placePct: the spot's best-night potential among
 * spots in range, kept for its page.
 */
export function siteGo(site) {
  const part = site?.part ?? 'night';
  const placePct = spotPercentile(part === 'day' ? spotTables.siteDay : spotTables.site, site?.parts?.place);
  // The word and colour follow the number shown, so the same score is always the
  // same colour (PR 279). The lifted national scale (scale.js) keeps the best Sydney
  // nights high, so they did not drop when it came in (Lucas, 29 Dec 2026).
  const vetoed = Boolean(site?.vetoed);
  const go = goForTen(site?.ten ?? 0, { vetoed, unit: part });
  const ten = site?.ten ?? 0;
  const why = vetoed ? go.why : site?.set ? `${hundred(ten)} out of 100 for the species picked, where 100 is about their best ${part}s around here`
    : `${hundred(ten)} out of 100, where 100 is about the best ${part}s in Australia for every kind of animal at once`;
  return { ...go, fill: ten / 10, pct: ten * 10, why, placePct };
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
